"""PocketLens statement extractor: runs entirely on your PC.

Reads bank / credit card / investment statement PDFs, strips personal details, asks a local
LLM (Ollama or LM Studio) to read the transactions and balances, checks every statement adds
up, and writes CSVs that PocketLens and PocketLens Ask import.

    python extract.py "C:\\Users\\you\\Downloads\\PocketLens" --model qwen3.5:9b

Nothing is sent anywhere except the local model server you point it at (localhost by default).
"""
import argparse
import csv
import datetime as dt
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

from redact import redact_text

MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()

STATEMENT_SCHEMA = {
    "type": "object",
    "properties": {
        "institution": {"type": "string"},
        "account_type": {"type": "string", "enum": ["credit_card", "chequing", "savings", "investment", "loan", "other"]},
        "account_name": {"type": "string"},
        "period_start": {"type": "string"},
        "period_end": {"type": "string"},
        "opening_balance": {"type": ["number", "null"]},
        "closing_balance": {"type": ["number", "null"]},
        "transactions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "date": {"type": "string"},
                    "description": {"type": "string"},
                    "amount": {"type": "number"},
                },
                "required": ["date", "description", "amount"],
            },
        },
    },
    "required": ["account_type", "period_end", "transactions"],
}

PAGE_SCHEMA = {
    "type": "object",
    "properties": {"transactions": STATEMENT_SCHEMA["properties"]["transactions"]},
    "required": ["transactions"],
}

RULES = """Rules:
- Dates as YYYY-MM-DD. Statements often print only month and day: take the year from the statement period (a December transaction on a January statement is from the previous year).
- amount: from the account holder's point of view. Money out (purchase, fee, interest charged, withdrawal, payment sent) is NEGATIVE. Money in (deposit, refund, payment received on a credit card, salary) is POSITIVE.
- For credit cards use the transaction date (first date column), not the posting date.
- description: the merchant or payee text exactly as printed, without the dates and amount.
- Do not include subtotals, totals, "previous balance", "new balance", minimum payment, interest rate tables, rewards summaries or headings as transactions.
- [NUM], [CARD], [ADDRESS], [REDACTED] are removed private details: keep them as they appear.
- If there are no transactions, return an empty list."""


def first_page_prompt(text):
    return f"""Read this bank statement page and return JSON.
- institution: bank name. account_type: credit_card, chequing, savings, investment, loan or other.
- account_name: the product name (e.g. "Triangle Mastercard", "Scene+ Visa", "Basic Bank Account").
- period_start / period_end: statement period as YYYY-MM-DD (period_end = statement date if only one date is shown).
- opening_balance / closing_balance: previous and new balance as positive numbers as printed (amount owed for credit cards, account value for investments). null if not shown.
- transactions: every transaction on this page.
{RULES}

STATEMENT PAGE:
{text}"""


def page_prompt(text, header):
    return f"""This is a later page of a {header['account_type']} statement from {header.get('institution') or 'a bank'} for the period {header.get('period_start') or '?'} to {header['period_end']}.
Return JSON with every transaction on this page.
{RULES}

STATEMENT PAGE:
{text}"""


# ---------------------------------------------------------------- local model client

class LocalModel:
    def __init__(self, url, model, api):
        self.url = url.rstrip("/")
        self.model = model
        self.api = api

    @staticmethod
    def detect(url, api):
        candidates = [url] if url else ["http://localhost:11434", "http://localhost:1234"]
        for u in candidates:
            for path in ("/api/tags", "/v1/models"):
                try:
                    with urllib.request.urlopen(u.rstrip("/") + path, timeout=3) as r:
                        data = json.load(r)
                    kind = api or ("ollama" if path == "/api/tags" else "openai")
                    names = [m.get("name") or m.get("id") for m in data.get("models", data.get("data", []))]
                    return u, kind, names
                except Exception:
                    continue
        return None, None, []

    def ask(self, prompt, schema):
        system = "You extract data from bank statements into JSON. Reply with JSON only."
        if self.api == "ollama":
            body = {
                "model": self.model, "stream": False, "think": False, "format": schema,
                "options": {"temperature": 0, "num_ctx": 16384},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            }
            data = self._post("/api/chat", body)
            content = data["message"]["content"]
        else:
            body = {
                "model": self.model, "temperature": 0,
                "response_format": {"type": "json_schema", "json_schema": {"name": "statement", "schema": schema}},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            }
            data = self._post("/v1/chat/completions", body)
            content = data["choices"][0]["message"]["content"]
        return parse_json(content)

    def _post(self, path, body):
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=900) as r:
            return json.load(r)


def parse_json(content):
    content = re.sub(r"<think>.*?</think>", "", content or "", flags=re.S).strip()
    m = re.search(r"\{.*\}", content, re.S)
    if not m:
        raise ValueError("model did not return JSON")
    return json.loads(m.group(0))


# ---------------------------------------------------------------- PDF text

def pdf_pages(path):
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        return [(p.extract_text(layout=True) or "") for p in pdf.pages]


def squeeze(text):
    """pdfplumber's layout mode pads with long runs of spaces; keep column gaps short."""
    lines = [re.sub(r" {3,}", "   ", l.rstrip()) for l in text.splitlines()]
    out, blank = [], 0
    for l in lines:
        blank = blank + 1 if not l.strip() else 0
        if blank <= 1:
            out.append(l)
    return "\n".join(out).strip()


LAST4 = re.compile(r"(?:ending in|ending|last 4 digits|card number|account number|acct|no\.)\D{0,20}?(?:[Xx*•\d]{2,}[ -]?){0,4}(\d{4})\b", re.I)


def last4_of(raw):
    m = LAST4.search(raw)
    return m.group(1) if m else ""


def bank_of(path, text):
    p, t = str(path).lower(), text[:4000].lower()
    if "scotia" in p or "scotiabank" in t or "bank of nova scotia" in t:
        return "Scotia"
    if "pc-financial" in p or "pc financial" in t or "president's choice" in t:
        return "PC Financial"
    if "canadian-tire" in p or "canadian tire" in t or "triangle" in t or "ctfs" in t:
        return "Canadian Tire"
    if "wealthsimple" in p or "wealthsimple" in t:
        return "Wealthsimple"
    return ""


# ---------------------------------------------------------------- checks

def to_date(s):
    s = (s or "").strip()
    try:
        return dt.date.fromisoformat(s[:10])
    except ValueError:
        return None


def fix_year(d, period_end):
    """Month/day statements: a date well after the statement end belongs to the previous year."""
    if d and period_end and d > period_end + dt.timedelta(days=45):
        try:
            return d.replace(year=d.year - 1)
        except ValueError:
            return d
    return d


def reconcile(account_type, opening, closing, total):
    """True when the statement adds up. Credit cards/loans: owed goes up when money goes out."""
    if opening is None or closing is None:
        return None
    owed = account_type in ("credit_card", "loan")
    expected = opening - total if owed else opening + total
    return abs(expected - closing) < 0.015


# ---------------------------------------------------------------- main

def process(pdf, model, words, cache_dir):
    raw_pages = pdf_pages(pdf)
    raw = "\n".join(raw_pages)
    key = hashlib.sha256(pdf.read_bytes()).hexdigest()[:20]
    cached = cache_dir / f"{key}.json"
    if cached.exists():
        return json.loads(cached.read_text(encoding="utf-8"))

    pages = [squeeze(redact_text(p, words)[0]) for p in raw_pages]
    pages = [p for p in pages if p.strip()]
    if not pages:
        raise ValueError("no text in PDF (scanned image?)")
    header = model.ask(first_page_prompt(pages[0]), STATEMENT_SCHEMA)
    txns = list(header.get("transactions") or [])
    for p in pages[1:]:
        txns += model.ask(page_prompt(p, header), PAGE_SCHEMA).get("transactions") or []

    result = {
        "file": pdf.name,
        "bank": bank_of(pdf, raw) or header.get("institution") or "",
        "last4": last4_of(raw),
        "account_type": header.get("account_type") or "other",
        "account_name": header.get("account_name") or "",
        "period_start": header.get("period_start") or "",
        "period_end": header.get("period_end") or "",
        "opening_balance": header.get("opening_balance"),
        "closing_balance": header.get("closing_balance"),
        "transactions": txns,
    }
    cached.write_text(json.dumps(result, indent=1), encoding="utf-8")
    return result


def account_label(r):
    name = r["account_name"] or r["account_type"].replace("_", " ").title()
    bank = r["bank"]
    label = name if bank and bank.lower() in name.lower() else f"{bank} {name}".strip()
    return f"{label} {r['last4']}".strip() if r["last4"] else label


def main():
    ap = argparse.ArgumentParser(description="Turn statement PDFs into PocketLens CSVs with a local model.")
    ap.add_argument("folder", help="folder with statement PDFs (searched recursively)")
    ap.add_argument("--out", help="output folder (default: <folder>/extracted)")
    ap.add_argument("--model", default="", help="model name, e.g. qwen3.5:9b (default: first one the server lists)")
    ap.add_argument("--url", default="", help="model server, default: Ollama on :11434, else LM Studio on :1234")
    ap.add_argument("--api", choices=["ollama", "openai"], help="force the API style")
    ap.add_argument("--words", default="", help="text file with words to remove (your name, street, city), one per line")
    args = ap.parse_args()

    folder = Path(args.folder).expanduser()
    out = Path(args.out).expanduser() if args.out else folder / "extracted"
    (out / "accounts").mkdir(parents=True, exist_ok=True)
    cache_dir = out / ".cache"
    cache_dir.mkdir(exist_ok=True)
    words = []
    if args.words:
        words = [w for w in Path(args.words).read_text(encoding="utf-8").splitlines() if w.strip()]

    url, api, names = LocalModel.detect(args.url, args.api)
    if not url:
        sys.exit("No local model server found. Start Ollama or LM Studio (with its server on), or pass --url.")
    model_name = args.model or (names[0] if names else "")
    if not model_name:
        sys.exit("The model server lists no models. Pass --model.")
    print(f"Using {model_name} at {url} ({api})")
    model = LocalModel(url, model_name, api)

    pdfs = sorted(p for p in folder.rglob("*.pdf") if out not in p.parents)
    print(f"{len(pdfs)} PDF(s) found")
    results, failed = [], []
    for i, pdf in enumerate(pdfs, 1):
        print(f"[{i}/{len(pdfs)}] {pdf.name}", flush=True)
        try:
            results.append(process(pdf, model, words, cache_dir))
        except Exception as e:  # keep going; list it in the review file
            failed.append((pdf.name, str(e)))
            print(f"   skipped: {e}")

    by_account, balances, review = {}, [], []
    for r in results:
        acct = account_label(r)
        pend = to_date(r["period_end"])
        total = 0.0
        rows = by_account.setdefault(acct, {})
        here = {}
        for t in r["transactions"]:
            d = fix_year(to_date(t.get("date")), pend)
            try:
                amt = round(float(t.get("amount")), 2)
            except (TypeError, ValueError):
                continue
            if not d:
                review.append(f"{r['file']}: unreadable date {t.get('date')!r} for {t.get('description')!r}")
                continue
            total += amt
            desc = " ".join(str(t.get("description") or "").split())
            here.setdefault((d.isoformat(), desc.lower(), amt), []).append((d.isoformat(), desc, f"{amt:.2f}", r["file"]))
        # Two identical purchases on one statement are both kept; the same transaction on two
        # overlapping statements is kept once (the larger count wins).
        for k, items in here.items():
            if len(items) > len(rows.get(k, [])):
                rows[k] = items
        ok = reconcile(r["account_type"], r["opening_balance"], r["closing_balance"], total)
        balances.append([acct, r["account_type"], r["period_start"], r["period_end"], r["opening_balance"], r["closing_balance"], f"{total:.2f}", {True: "yes", False: "NO", None: "n/a"}[ok], r["file"]])
        if ok is False:
            review.append(f"{r['file']}: does not add up (opening {r['opening_balance']}, closing {r['closing_balance']}, transactions {total:.2f}). Check this statement.")

    # One CSV per account for PocketLens: Import CSV (amount column: negative = money out).
    for acct, rows in by_account.items():
        safe = re.sub(r"[^\w\- ]+", "", acct).strip().replace(" ", "-") or "account"
        with open(out / "accounts" / f"{safe}.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["Date", "Description", "Amount", "Source"])
            for row in sorted(x for items in rows.values() for x in items):
                w.writerow(row)

    # Everything in the PocketLens export format, for PocketLens Ask.
    with open(out / "all-transactions.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Date", "Merchant", "Category", "Amount", "Account", "Notes"])
        for acct, rows in by_account.items():
            for d, desc, amt, src in sorted(x for items in rows.values() for x in items):
                w.writerow([d, desc, "", amt, acct, ""])

    with open(out / "balances.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Account", "Type", "Period start", "Period end", "Opening balance", "Closing balance", "Transactions total", "Adds up", "File"])
        for b in sorted(balances, key=lambda b: (b[0], b[3])):
            w.writerow(b)

    review += [f"{name}: could not read ({err})" for name, err in failed]
    (out / "review.txt").write_text("\n".join(review) or "Every statement adds up.", encoding="utf-8")

    good = sum(1 for b in balances if b[7] == "yes")
    print(f"\nDone. {len(results)} statement(s) read, {good} add up, {len(review)} item(s) to review.")
    print(f"Output: {out}")


if __name__ == "__main__":
    main()
