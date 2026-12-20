"""PocketLens statement extractor: runs entirely on your PC with a local model (LM Studio or Ollama).

Point it at your statements folder. For every PDF and CSV, however it is named or filed, the
local model works out the bank, the account(s) and the layout; the program then reads the
transactions and balances, checks each statement adds up, groups everything into accounts and
writes CSVs that PocketLens and PocketLens Ask import.

    python extract.py "C:\\Users\\you\\Documents\\Statements"

Nothing is sent anywhere except the local model server (localhost).
"""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from redact import redact_text

# Talk to the local server directly, never through a system/corporate proxy.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

VERSION = 3  # bump to invalidate cached results when the prompts change

# Short keys: the model writes these for every transaction, so fewer tokens = faster.
TXN = {
    "type": "object",
    "properties": {
        "d": {"type": "string"},
        "desc": {"type": "string"},
        "amt": {"type": "number"},
        "bal": {"type": ["number", "null"]},
        "acct": {"type": "string"},
    },
    "required": ["d", "desc", "amt", "bal", "acct"],
}
ACCOUNT = {
    "type": "object",
    "properties": {
        "account_type": {"type": "string", "enum": ["credit_card", "chequing", "savings", "investment", "loan", "line_of_credit", "other"]},
        "account_name": {"type": "string"},
        "last4": {"type": "string"},
        "currency": {"type": "string"},
        "opening_balance": {"type": ["number", "null"]},
        "closing_balance": {"type": ["number", "null"]},
        "total_in": {"type": ["number", "null"]},
        "total_out": {"type": ["number", "null"]},
    },
    "required": ["account_type", "account_name", "last4", "currency", "opening_balance", "closing_balance",
                 "total_in", "total_out"],
}
PDF_FIRST = {
    "type": "object",
    "properties": {
        "is_statement": {"type": "boolean"},
        "institution": {"type": "string"},
        "period_start": {"type": "string"},
        "period_end": {"type": "string"},
        "accounts": {"type": "array", "items": ACCOUNT},
        "transactions": {"type": "array", "items": TXN},
    },
    "required": ["is_statement", "institution", "period_start", "period_end", "accounts", "transactions"],
}
PDF_PAGE = {"type": "object", "properties": {"transactions": {"type": "array", "items": TXN}}, "required": ["transactions"]}
CSV_MAP = {
    "type": "object",
    "properties": {
        "is_transactions": {"type": "boolean"},
        "institution": {"type": "string"},
        "account_type": ACCOUNT["properties"]["account_type"],
        "account_name": {"type": "string"},
        "last4": {"type": "string"},
        "header_row": {"type": "integer"},
        "date_col": {"type": "integer"},
        "description_cols": {"type": "array", "items": {"type": "integer"}},
        "amount_col": {"type": "integer"},
        "debit_col": {"type": "integer"},
        "credit_col": {"type": "integer"},
        "balance_col": {"type": "integer"},
        "account_col": {"type": "integer"},
        "money_out_is_negative": {"type": "boolean"},
        "day_first": {"type": "boolean"},
    },
    "required": ["is_transactions", "institution", "account_type", "account_name", "last4", "header_row", "date_col",
                 "description_cols", "amount_col", "debit_col", "credit_col", "balance_col", "account_col",
                 "money_out_is_negative", "day_first"],
}

RULES = """Each transaction is {"d": date, "desc": description, "amt": amount, "bal": running balance, "acct": account}.
Rules:
- Transactions are only the itemized lines that each have their own date. The account summary box (Payments received, Purchases, Total credits, Total charges, Previous balance, New balance, SUB-TOTAL lines) is NOT a transaction.
- d: date as YYYY-MM-DD. Statements often print only month and day: take the year from the statement period (a December transaction on a January statement is from the previous year).
- amt from the account holder's point of view: money out (purchase, fee, interest charged, withdrawal, transfer out, payment sent) is NEGATIVE; money in (deposit, refund, salary, interest earned, government payment) is POSITIVE.
- Credit cards: a payment to the card, a return or any other credit is POSITIVE, even when it is printed with a minus sign or CR. Every purchase, fee or interest charge is NEGATIVE.
- Bank accounts: amounts in the Withdrawals/Debits column are NEGATIVE, amounts in the Deposits/Credits column are POSITIVE.
- Foreign currency purchases: amt is the Canadian dollar amount in the amount column, never the foreign amount written in the description.
- bal: the running balance printed on the same line, or null if the line shows none.
- For credit cards use the transaction date (first date column), not the posting date.
- desc: merchant or payee text as printed, without the dates and amount.
- Product/item detail lines printed under a store purchase (e.g. "1 WIPER BLADE 22IN") are not transactions; only the purchase line with the store name is.
- Never include subtotals, totals, previous/new/opening/closing balance lines, minimum payment, interest rate tables, rewards summaries or headings.
- [ACCT ...1234] is an account or card number ending in 1234; [NUM], [ADDRESS], [PHONE], [EMAIL] are removed private details.
- acct: the last4 of the account it belongs to when the statement covers more than one account, otherwise ""."""


def pdf_first_prompt(text, hint):
    return f"""Read the first page of this document and return JSON.
- is_statement: true for a bank, credit card, line of credit, loan or investment account statement with balances or transactions; false for anything else (letters, tax slips, terms, the back of a statement).
- institution: bank or company name.
- period_start / period_end: statement period as YYYY-MM-DD (period_end = statement date if only one date is shown; period_start "" if not shown).
- accounts: every account this statement covers (some banks put chequing and savings in one statement). For each: account_type; account_name = product name as printed (e.g. "Triangle Mastercard", "Momentum PLUS Savings", "TFSA"); last4 = last 4 digits of its account or card number from [ACCT ...1234], or ""; currency (CAD unless shown); opening_balance and closing_balance exactly as printed on this page next to labels like "Previous balance", "Balance from your last statement", "Opening balance" and "New balance", "Closing balance" (amount owed for credit cards and loans, market value for investments; use 0 if printed $0.00), null if not shown; total_in = the printed total of payments/credits/deposits for the period and total_out = the printed total of purchases/charges/withdrawals (both positive, null if not shown).
- transactions: every transaction on this page.
{RULES}

The file is stored at: {hint}
(The folder and file name are only hints and may be wrong.)

PAGE 1:
{text}"""


def pdf_page_prompt(text, header, n):
    accts = "; ".join(f"{a.get('account_name')} ({a.get('account_type')}, last4 {a.get('last4') or 'none'})" for a in header["accounts"]) or "one account"
    return f"""This is page {n} of a statement from {header.get('institution') or 'a bank'} for {header.get('period_start') or '?'} to {header.get('period_end')}. Accounts: {accts}.
Return JSON with every transaction on this page.
{RULES}

PAGE {n}:
{text}"""


def csv_prompt(rows, hint):
    shown = "\n".join(f"line {i}: " + " | ".join(f"[{j}] {c}" for j, c in enumerate(r)) for i, r in enumerate(rows))
    return f"""These are the first lines of a CSV file exported from a bank or investment account. Columns are numbered [0], [1], ...
Return JSON describing it:
- is_transactions: true if it lists account transactions or activity; false otherwise (holdings snapshot, tax report, contacts...).
- institution, account_type, account_name, last4 (last 4 digits of the account or card number if shown anywhere, else "").
- header_row: the line number holding column names, or -1 if there is no header line.
- date_col: transaction date column. description_cols: column(s) that together describe the transaction (payee, description, memo, type).
- amount_col: the single signed amount column, or -1. debit_col / credit_col: separate money-out / money-in columns, or -1.
- balance_col: running balance column, or -1. account_col: a column naming the account when the file mixes several accounts, or -1.
- money_out_is_negative: in amount_col, is money out (purchases, withdrawals) negative? (Many credit card files show purchases as positive: then false.)
- day_first: true if dates are written day before month (e.g. 31/01/2024), else false.

The file is stored at: {hint}
(The folder and file name are only hints and may be wrong.)

{shown}"""


# ---------------------------------------------------------------- local model client

class LocalModel:
    def __init__(self, url, model, api):
        self.url, self.model, self.api = url.rstrip("/"), model, api
        self.tokens, self.seconds, self.warned = 0, 0.0, False

    @staticmethod
    def detect(url, api):
        if url:  # accept what LM Studio shows, e.g. http://localhost:3541/v1
            url = re.sub(r"/v1/?$", "", url.strip().rstrip("/"))
            url = url if "://" in url else "http://" + url
        candidates = [url] if url else ["http://127.0.0.1:1234", "http://localhost:1234", "http://127.0.0.1:11434"]
        errors = []
        for u in candidates:
            for path, kind in (("/v1/models", "openai"), ("/api/tags", "ollama")):
                try:
                    with OPENER.open(u.rstrip("/") + path, timeout=10) as r:
                        data = json.load(r)
                    names = [m.get("id") or m.get("name") for m in data.get("data", data.get("models", []))]
                    return u, api or kind, [n for n in names if n and "embed" not in n.lower()]
                except Exception as e:
                    errors.append(f"{u}{path}: {e}")
        print("Tried:\n  " + "\n  ".join(errors))
        return None, None, []

    def ask(self, prompt, schema):
        system = "You extract data from bank statements into JSON. Reply with JSON only."
        msgs = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
        start = time.time()
        if self.api == "ollama":
            body = {"model": self.model, "stream": False, "think": False, "format": schema,
                    "options": {"temperature": 0, "num_ctx": 16384}, "messages": msgs}
            data = self._post("/api/chat", body)
            msg, used = data["message"], data.get("eval_count") or 0
        else:
            body = {"model": self.model, "temperature": 0, "max_tokens": 8000, "messages": msgs,
                    # Thinking makes the model write pages of reasoning before the answer.
                    # LM Studio ignores chat_template_kwargs for Gemma 4; reasoning_effort "none" turns it off.
                    "chat_template_kwargs": {"enable_thinking": False}, "reasoning_effort": "none",
                    "response_format": {"type": "json_schema", "json_schema": {"name": "result", "strict": True, "schema": schema}}}
            data = self._post("/v1/chat/completions", body)
            msg, used = data["choices"][0]["message"], (data.get("usage") or {}).get("completion_tokens") or 0
        self.tokens += used
        self.seconds += time.time() - start
        content = msg.get("content") or ""
        thinking = msg.get("reasoning_content") or msg.get("reasoning") or msg.get("thinking") or ("<think>" in content)
        if thinking and not self.warned:
            self.warned = True
            print("   WARNING: the model is 'thinking' before every answer, which makes this several times slower.\n"
                  "   Turn thinking off for this model in LM Studio (see README, 'Speed'), then run again; finished files are kept.")
        return parse_json(content)

    def speed(self):
        return f"{self.tokens / self.seconds:.0f} tokens/s" if self.seconds and self.tokens else ""

    def _post(self, path, body):
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        try:
            with OPENER.open(req, timeout=1800) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"model server said {e.code}: {e.read().decode(errors='replace')[:300]}") from None


def parse_json(content):
    content = re.sub(r"<think>.*?</think>", "", content or "", flags=re.S).strip()
    m = re.search(r"\{.*\}", content, re.S)
    if not m:
        raise ValueError("model did not return JSON")
    return json.loads(m.group(0))


# ---------------------------------------------------------------- helpers

def squeeze(text):
    """pdfplumber's layout mode pads with long runs of spaces; keep column gaps short."""
    lines = [re.sub(r" {3,}", "   ", l.rstrip()) for l in text.splitlines()]
    out, blank = [], 0
    for l in lines:
        blank = blank + 1 if not l.strip() else 0
        if blank <= 1:
            out.append(l)
    return "\n".join(out).strip()


def to_date(s, day_first=False):
    s = (s or "").strip().strip('"')
    if not s:
        return None
    s = re.sub(r"[T\s]+\d{1,2}:\d{2}(:\d{2})?.*$", "", s)  # drop times
    fmts = ["%Y-%m-%d", "%Y/%m/%d", "%Y%m%d", "%b %d, %Y", "%B %d, %Y", "%d %b %Y", "%d-%b-%Y", "%b %d %Y", "%d %B %Y"]
    pairs = (["%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y", "%m/%d/%Y", "%m/%d/%y", "%m-%d-%Y"] if day_first
             else ["%m/%d/%Y", "%m/%d/%y", "%m-%d-%Y", "%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y"])
    for f in fmts + pairs:
        try:
            return dt.datetime.strptime(s[:30], f).date()
        except ValueError:
            continue
    return None


def fix_year(d, period_end):
    """Month/day statements: a date well after the statement end belongs to the previous year, and one
    more than a year before it (the model guessed the year) is moved into the statement's year."""
    if d and period_end and d < period_end - dt.timedelta(days=330):
        try:
            d = d.replace(year=period_end.year)
        except ValueError:
            return d
    if d and period_end and d > period_end + dt.timedelta(days=45):
        try:
            return d.replace(year=d.year - 1)
        except ValueError:
            return d
    return d


def money(s):
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return float(s)
    t = str(s).strip().replace("$", "").replace(",", "").replace("\u00a0", "").replace(" ", "")
    neg = (t.startswith("(") and t.endswith(")")) or t.endswith("-") or t.upper().endswith("DR")
    t = re.sub(r"[()A-Za-z]", "", t).rstrip("-")
    if t in ("", "-", "."):
        return None
    try:
        v = float(t)
    except ValueError:
        return None
    return -abs(v) if neg else v


def clean_desc(s):
    """Account and card numbers inside descriptions (transfers) are masked in the output too."""
    return " ".join(redact_text(" ".join(str(s or "").split()))[0].split())


def read_csv_rows(path):
    raw = path.read_bytes()
    text = None
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    try:
        dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    return [r for r in csv.reader(io.StringIO(text), dialect) if any(c.strip() for c in r)]


# ---------------------------------------------------------------- readers

ACCT_TOKEN = re.compile(r"\[ACCT \.\.\.(\d{4})\]")
ACCT_LABEL = re.compile(r"account|card|acct|compte|carte", re.I)


def acct_tokens(text):
    """Last-4 tokens that redaction left in the text, scored (next to an account/card label, how often)."""
    score = {}
    lines = text.splitlines()
    for i, l in enumerate(lines):
        for t in ACCT_TOKEN.findall(l):
            near = any(ACCT_LABEL.search(ACCT_TOKEN.sub("", x)) for x in lines[max(i - 1, 0):i + 1])
            lab, n = score.get(t, (0, 0))
            score[t] = (lab + near, n + 1)
    return score


def pick_last4(value, score, single):
    """The model's last4 is only kept when those 4 digits are in the text; otherwise the closest token
    (most trailing digits in common), or for a one-account statement the best labelled token."""
    v = re.sub(r"\D", "", str(value or ""))
    if not score:
        return v[-4:]
    best = max(score, key=lambda t: score[t])
    if len(v) >= 4 and v[-4:] in score:
        # A one-account statement whose pick is an unlabelled document id while a labelled number exists.
        if single and score[v[-4:]][0] == 0 and score[best][0] > 0:
            return best
        return v[-4:]
    if v:
        def common(t):
            n = 0
            while n < min(len(t), len(v)) and t[-1 - n] == v[-1 - n]:
                n += 1
            return n
        close = max(score, key=lambda t: (common(t), score[t]))
        if common(close) >= 2 or not single:
            return close if common(close) >= 2 else v[-4:]
    # Never swap the model's number for an unlabelled token (often a document id).
    return best if single and (not v or score[best][0] > 0) else v[-4:]


SUMMARY_DESC = re.compile(
    r"(total\b.*|sub-?total.*|payments?( received)?|payments?\s*/\s*credits|purchases(\s*/\s*charges)?|"
    r"returns and other credits|cash (transactions|advances)|(other )?(fees|charges|credits)|interest( charges)?|"
    r"(previous|new|opening|closing|statement) balance.*|balance (forward|from your last statement)|minimum payment.*)"
    r"\s*[-+=]?", re.I)
MONEY_RE = re.compile(r"-?\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}(?:-|\s?CR\b)?", re.I)
OPEN_LABEL = re.compile(r"previous\s*(statement\s*|account\s*)?balance|balance\s*from\s*(your\s*)?last\s*statement|opening\s*balance|balance\s*forward", re.I)
CLOSE_LABEL = re.compile(r"new\s*(account\s*)?balance|closing\s*balance", re.I)


def labelled_amounts(text, label):
    out = []
    for l in text.splitlines():
        m = label.search(l)
        if m:
            for a in MONEY_RE.findall(l[m.end():])[:2]:
                v = money(re.sub(r"\s?CR$", "-", a.strip(), flags=re.I))
                if v is not None and v not in out:
                    out.append(abs(v))
    return out


def subset(items, target, size=3):
    """Indexes of up to `size` items whose values sum to target (to the cent), smallest set first."""
    import itertools
    want = round(target, 2)
    for k in range(1, size + 1):
        for combo in itertools.combinations(range(len(items)), k):
            if abs(round(sum(items[i] for i in combo), 2) - want) < 0.005:
                return combo
    return None


def repair(a, txns, page1):
    """Makes a statement add up when a mechanical slip explains the difference. Each fix is applied only
    if the statement then reconciles (or matches its printed totals) and is listed in a['repairs']."""
    kind, notes = a.get("account_type"), []
    owed = kind in ("credit_card", "loan", "line_of_credit")
    ok = lambda: reconcile(kind, a.get("opening_balance"), a.get("closing_balance"), sum(t["amt"] for t in txns))
    # 1. Summary-box lines and zero amounts are not transactions.
    keep = [t for t in txns if t["amt"] and not SUMMARY_DESC.fullmatch(t["desc"].strip())]
    if len(keep) < len(txns):
        notes.append(f"dropped {len(txns) - len(keep)} summary/zero line(s)")
        txns[:] = keep
    # 2. Running balance: the change in balance gives each line's sign.
    prev, flips = a.get("opening_balance"), 0
    for t in txns:
        bal = t.get("bal")
        if bal is None:
            continue
        if prev is not None:
            delta = round(bal - prev, 2)
            want = -delta if owed else delta
            if abs(abs(delta) - abs(t["amt"])) < 0.011 and want and (want > 0) != (t["amt"] > 0):
                t["amt"], flips = -t["amt"], flips + 1
        prev = bal
    if flips:
        notes.append(f"{flips} sign(s) from the running balance")
    if ok() is True:
        if notes:
            a["repairs"] = notes
        return
    # 3-5. Candidate fixes, each tried with the model's balances and with the amounts printed next to the
    # balance labels on page 1. The first one that makes the statement add up is kept.
    balances = [(a.get("opening_balance"), a.get("closing_balance"))]
    balances += [(o, c) for o in labelled_amounts(page1, OPEN_LABEL) for c in labelled_amounts(page1, CLOSE_LABEL)
                 if (o, c) not in balances]
    for label, fixed in candidates(txns, a.get("total_in"), a.get("total_out")):
        total = sum(t["amt"] for t in fixed)
        for o, c in balances:
            if reconcile(kind, o, c, total):
                if (o, c) != balances[0]:
                    a["opening_balance"], a["closing_balance"] = o, c
                    notes.append("balances re-read from page 1")
                if label:
                    notes.append(label)
                txns[:] = fixed
                a["repairs"] = notes
                return
    if notes:
        a["repairs"] = notes
    return


ITEM_LINE = re.compile(r"^\d+\s+\S|^[A-Z0-9 ,.'/&-]{3,40}$")


def candidates(txns, tin, tout):
    """Ways to explain a statement that does not add up, most likely first: (label, fixed transactions)."""
    copy = lambda: [dict(t) for t in txns]
    yield "", txns
    ins = round(sum(t["amt"] for t in txns if t["amt"] > 0), 2)
    outs = round(-sum(t["amt"] for t in txns if t["amt"] < 0), 2)
    # Item-detail lines (Canadian Tire prints the products under a store purchase) look like "1 RAINX ..."
    # or a short all-caps product name with no city; they are tried first when lines must be dropped.
    def order(side):
        return sorted(range(len(side)), key=lambda i: (not ITEM_LINE.search(side[i]["desc"].strip()), i))
    if tin is not None and tout is not None:
        gin, gout = round(abs(tin) - ins, 2), round(abs(tout) - outs, 2)
        # Lines on the wrong side: money in is short by exactly what money out has too much (or the reverse).
        if abs(gin) >= 0.01 and abs(gin + gout) < 0.015:
            t2 = copy()
            side = [t for t in t2 if (t["amt"] < 0 if gin > 0 else t["amt"] > 0)]
            combo = subset([abs(t["amt"]) for t in side], abs(gin)) if len(side) <= 150 else None
            if combo:
                for i in combo:
                    side[i]["amt"] = -side[i]["amt"]
                yield f"{len(combo)} sign(s) from the printed totals", t2
        # Extra lines on one side (item details, a repeated line): drop the lines that make up the excess.
        for gap, neg in ((gout, True), (gin, False)):
            if gap <= -0.01:
                t2 = copy()
                side = [t for t in t2 if (t["amt"] < 0) == neg]
                idx = order(side)
                combo = subset([abs(side[i]["amt"]) for i in idx], -gap, 4) if len(side) <= 60 else None
                if combo:
                    drop = {id(side[idx[i]]) for i in combo}
                    yield f"dropped {len(combo)} line(s) beyond the printed total", [t for t in t2 if id(t) not in drop]
    # Last resort without printed totals: one or two wrong signs, or one extra line.
    if len(txns) <= 120:
        for i, t in enumerate(txns):
            t2 = copy(); t2[i]["amt"] = -t2[i]["amt"]
            yield "1 sign fixed to balance", t2
        for i in range(len(txns)):
            yield "1 extra line dropped to balance", [t for j, t in enumerate(copy()) if j != i]
        if len(txns) <= 60:
            import itertools
            for i, j in itertools.combinations(range(len(txns)), 2):
                t2 = copy(); t2[i]["amt"], t2[j]["amt"] = -t2[i]["amt"], -t2[j]["amt"]
                yield "2 signs fixed to balance", t2


def read_pdf(path, rel, model):
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        pages = [squeeze(redact_text(p.extract_text(layout=True) or "")[0]) for p in pdf.pages]
    # Near-empty pages (cover stubs, header-only backs) would be read as "page 1" and misjudged.
    pages = [p for p in pages if len(p.strip()) >= 200] or [p for p in pages if p.strip()]
    if not pages:
        raise ValueError("no text in PDF (scanned image?)")
    # A notice page ("changes to your agreement") can come before the statement: try the next page.
    for tries in range(3):
        head = model.ask(pdf_first_prompt(pages[0], rel), PDF_FIRST)
        has_data = head.get("transactions") or any(
            x.get("opening_balance") is not None or x.get("closing_balance") is not None for x in head.get("accounts") or [])
        if head.get("is_statement") is not False or has_data:
            break
        if tries == 2 or len(pages) == 1:
            return {"skip": "not a statement"}
        pages = pages[1:]
    head["accounts"] = head.get("accounts") or [{"account_type": "other", "account_name": "", "last4": ""}]
    score = acct_tokens(pages[0])
    single = len(head["accounts"]) == 1
    for a in head["accounts"]:
        a["model_last4"] = a.get("last4", "")
        a["last4"] = pick_last4(a.get("last4"), score, single)
    # Each transaction's amount must be printed on the page it was read from: on pages of fine print the
    # model sometimes invents plausible purchases (e.g. "NETFLIX 19.99") that are nowhere in the statement.
    def on_page(t, text):
        v = money(t.get("amt", t.get("amount")))
        return v is not None and (f"{abs(v):,.2f}" in text or f"{abs(v):.2f}" in text)
    txns, unseen = [], 0
    for n, p in enumerate(pages, 1):
        got = (head.get("transactions") or []) if n == 1 else (model.ask(pdf_page_prompt(p, head, n), PDF_PAGE).get("transactions") or [])
        keep = [t for t in got if on_page(t, p)]
        unseen += len(got) - len(keep)
        txns += keep
    pend = to_date(head.get("period_end"))
    accounts = [{**a, "institution": head.get("institution", ""), "period_start": head.get("period_start", ""),
                 "period_end": head.get("period_end", ""), "transactions": [], "balances": []} for a in head["accounts"]]
    raw = {id(a): [] for a in accounts}
    for t in txns:
        target = accounts[0]
        if len(accounts) > 1:
            acct = re.sub(r"\D", "", str(t.get("acct", t.get("account", ""))))
            target = next((a for a in accounts if a.get("last4") and acct and (a["last4"].endswith(acct[-4:]) or acct.endswith(a["last4"]))),
                          next((a for a in accounts if a.get("model_last4") and acct and acct.endswith(str(a["model_last4"])[-4:])), accounts[0]))
        d = fix_year(to_date(t.get("d", t.get("date"))), pend)
        amt = money(t.get("amt", t.get("amount")))
        if d and amt is not None:
            raw[id(target)].append({"d": d.isoformat(), "desc": clean_desc(t.get("desc", t.get("description"))),
                                    "amt": round(amt, 2), "bal": money(t.get("bal"))})
    for i, a in enumerate(accounts):
        rows = raw[id(a)]
        repair(a, rows, pages[0])
        if i == 0 and unseen:
            a["repairs"] = [f"dropped {unseen} line(s) whose amount is not on the page"] + (a.get("repairs") or [])
        a["transactions"] = [(t["d"], t["desc"], round(t["amt"], 2)) for t in rows]
    return {"accounts": accounts}


def read_csv_file(path, rel, model):
    rows = read_csv_rows(path)
    if not rows:
        raise ValueError("empty CSV")
    # Same masking as PDFs: account/card numbers keep only their last 4 digits.
    sample = [[redact_text(c.strip()[:60])[0] for c in r] for r in rows[:12]]
    m = model.ask(csv_prompt(sample, rel), CSV_MAP)
    # Same check as PDFs: a last4 must come from the file itself, not the model's guess.
    sample_text = "\n".join(" | ".join(r) for r in sample)
    l4 = pick_last4(m.get("last4"), acct_tokens(sample_text), True)
    m["last4"] = l4 if l4 and (acct_tokens(sample_text) or l4 in re.sub(r"\D", " ", sample_text).split()) else ""
    if not m.get("is_transactions", True):
        return {"skip": "not a transactions file"}
    hdr = m.get("header_row", 0)
    body = rows[hdr + 1:] if isinstance(hdr, int) and hdr >= 0 else rows

    def col(r, i):
        return r[i] if isinstance(i, int) and 0 <= i < len(r) else ""

    base = {"institution": m.get("institution", ""), "account_type": m.get("account_type", "other"),
            "account_name": m.get("account_name", ""), "last4": m.get("last4", ""), "currency": "",
            "opening_balance": None, "closing_balance": None, "period_start": "", "period_end": ""}
    accounts = {}
    for r in body:
        d = to_date(col(r, m.get("date_col")), m.get("day_first", False))
        if not d:
            continue
        if isinstance(m.get("amount_col"), int) and m["amount_col"] >= 0:
            amt = money(col(r, m["amount_col"]))
            if amt is not None and not m.get("money_out_is_negative", True):
                amt = -amt
        else:
            out_, in_ = money(col(r, m.get("debit_col"))), money(col(r, m.get("credit_col")))
            amt = ((abs(in_) if in_ else 0) - (abs(out_) if out_ else 0)) if (out_ or in_) else None
        if amt is None:
            continue
        desc = " ".join(col(r, i).strip() for i in m.get("description_cols") or [] if col(r, i).strip())
        key = col(r, m.get("account_col")).strip()
        a = accounts.setdefault(key, {**base, "account_name": key or base["account_name"], "transactions": [], "balances": []})
        a["transactions"].append((d.isoformat(), clean_desc(desc), round(amt, 2)))
        bal = money(col(r, m.get("balance_col")))
        if bal is not None:
            a["balances"].append((d.isoformat(), bal))
    if not accounts:
        raise ValueError("no rows with a date and amount (the column guess may be wrong)")
    for a in accounts.values():
        ds = sorted(t[0] for t in a["transactions"])
        a["period_start"], a["period_end"] = ds[0], ds[-1]
    return {"accounts": list(accounts.values())}


# ---------------------------------------------------------------- accounts

BANKS = (("scotia", "Scotia"), ("tangerine", "Tangerine"), ("pc fin", "PC Financial"), ("pc-fin", "PC Financial"),
         ("president", "PC Financial"), ("simplii", "Simplii"), ("canadian tire", "Canadian Tire"), ("canadian-tire", "Canadian Tire"),
         ("triangle", "Canadian Tire"), ("ctfs", "Canadian Tire"), ("wealthsimple", "Wealthsimple"), ("questrade", "Questrade"),
         ("royal bank", "RBC"), ("rbc", "RBC"), ("toronto-dominion", "TD"), ("td bank", "TD"), ("td canada", "TD"), ("bmo", "BMO"),
         ("bank of montreal", "BMO"), ("cibc", "CIBC"), ("american express", "Amex"), ("amex", "Amex"), ("eq bank", "EQ Bank"),
         ("koho", "KOHO"), ("neo financial", "Neo"))


def bank_name(inst, rel):
    """The model's institution name first, then the folder/file name."""
    for text in (inst or "", rel):
        t = text.lower()
        for key, name in BANKS:
            if key in t:
                return name
    return (inst or "").strip() or "Unknown bank"


def last4(a):
    return re.sub(r"\D", "", str(a.get("last4") or ""))[-4:]


def account_key(bank, a, rel):
    ident = last4(a) or re.sub(r"[^a-z0-9]+", "-", (a.get("account_name") or "").lower()).strip("-") or str(Path(rel).parent).lower()
    return f"{bank}|{a.get('account_type') or 'other'}|{ident}"


def default_name(bank, a):
    name = (a.get("account_name") or "").strip() or (a.get("account_type") or "account").replace("_", " ").title()
    label = name if bank.lower() in name.lower() else f"{bank} {name}"
    return f"{label} {last4(a)}".strip() if last4(a) else label


def load_map(path):
    if not path.exists():
        return {}
    with open(path, newline="", encoding="utf-8-sig") as f:
        return {r["Key"]: r for r in csv.DictReader(f)}


def reconcile(account_type, opening, closing, total):
    """True when the statement adds up. Credit cards, loans, lines of credit: owed goes up when money goes out."""
    if opening is None or closing is None:
        return None
    owed = account_type in ("credit_card", "loan", "line_of_credit")
    expected = opening - total if owed else opening + total
    return abs(expected - closing) < 0.015


# ---------------------------------------------------------------- coverage

def months_between(a, b):
    """'YYYY-MM' strings from a to b inclusive."""
    y, m = int(a[:4]), int(a[5:7])
    out = []
    while f"{y:04d}-{m:02d}" <= b:
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def ranges(months):
    """['2024-01','2024-02','2024-05'] -> ['2024-01 to 2024-02', '2024-05']"""
    out, start, prev = [], None, None
    for mo in months:
        if prev and months_between(prev, mo)[1:2] == [mo]:
            prev = mo
            continue
        if start:
            out.append(start if start == prev else f"{start} to {prev}")
        start = prev = mo
    if start:
        out.append(start if start == prev else f"{start} to {prev}")
    return out


def check_coverage(name, items, rows, review):
    """Flags gaps between statements and months with no data, per account."""
    covered, files_by_month = set(), {}
    spans = []
    for rel, a in items:
        ps, pe = to_date(a.get("period_start")), to_date(a.get("period_end"))
        if pe and rel.lower().endswith(".pdf"):
            ps = ps or pe.replace(day=1)
            spans.append((ps, pe, rel, a.get("opening_balance"), a.get("closing_balance")))
            for mo in months_between(ps.isoformat()[:7], pe.isoformat()[:7]):
                covered.add(mo)
                files_by_month.setdefault(mo, set()).add(rel)
        for d, _, _ in a["transactions"]:
            files_by_month.setdefault(d[:7], set()).add(rel)
    # Statement gaps: the next statement should start within a few days of the previous end.
    spans.sort()
    for (s1, e1, r1, _, c1), (s2, e2, r2, o2, _) in zip(spans, spans[1:]):
        if (s2 - e1).days > 5:
            if c1 == 0 and o2 == 0:
                # $0 balance on both sides: banks issue no statement for a month with no activity.
                for mo in months_between(e1.isoformat()[:7], s2.isoformat()[:7]):
                    covered.add(mo)
                continue
            review.append(f"MISSING STATEMENT: {name} has no statement between {e1} ({r1}) and {s2} ({r2})")
    counts = {}
    for d, _, _ in rows:
        counts[d[:7]] = counts.get(d[:7], 0) + 1
    months = set(counts) | covered
    if not months:
        return []
    out, empty = [], []
    for mo in months_between(min(months), max(months)):
        n = counts.get(mo, 0)
        flag = ""
        if mo not in covered and n == 0:
            flag = "MISSING: no statement and no transactions"
            empty.append(mo)
        out.append([name, mo, n, "yes" if mo in covered else "no", "; ".join(sorted(files_by_month.get(mo, []))), flag])
    if empty:
        review.append(f"MISSING MONTHS: {name} has no data for {', '.join(ranges(empty))}")
    return out


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description="Turn a folder of statements into PocketLens CSVs with a local model.")
    ap.add_argument("folder", nargs="+", help="statements folder (searched recursively); spaces are fine")
    ap.add_argument("--out", help="output folder (default: <folder>/_pocketlens)")
    ap.add_argument("--model", default="", help="model name (default: the first one the server lists)")
    ap.add_argument("--url", default="", help="model server (default: LM Studio :1234, else Ollama :11434)")
    ap.add_argument("--api", choices=["ollama", "openai"], help="force the API style")
    args = ap.parse_args()

    folder = Path(" ".join(args.folder).strip().strip('"')).expanduser().resolve()
    if not folder.is_dir():
        sys.exit(f"Not a folder: {folder}")
    out = Path(args.out).expanduser().resolve() if args.out else folder / "_pocketlens"
    (out / "accounts").mkdir(parents=True, exist_ok=True)
    for old in (out / "accounts").glob("*.csv"):  # rebuilt every run
        old.unlink()
    cache = out / ".cache"
    cache.mkdir(exist_ok=True)

    url, api, names = LocalModel.detect(args.url, args.api)
    if not url:
        sys.exit("No local model server found. In LM Studio open the Developer tab (green >_ icon on the left), switch Status to Running and load a model.\n"
                 "Check: http://127.0.0.1:1234/v1/models should open in your browser. A different port? Pass --url http://127.0.0.1:PORT")
    model_name = args.model or (names[0] if names else "")
    if not model_name:
        sys.exit("The model server lists no models. Load one in LM Studio or pass --model.")
    print(f"Using {model_name} at {url}")
    model = LocalModel(url, model_name, api)

    files = sorted(p for p in folder.rglob("*") if p.is_file() and out not in p.parents
                   and "_pocketlens" not in p.relative_to(folder).parts)  # never read our own output
    wanted = [p for p in files if p.suffix.lower() in (".pdf", ".csv")]
    review = [f"{p.relative_to(folder)}: skipped, only PDF and CSV are read" for p in files
              if p.suffix.lower() in (".xlsx", ".xls", ".ofx", ".qfx", ".qbo")]
    print(f"{len(wanted)} PDF/CSV file(s) found")

    results, seen_hash = [], {}
    for i, p in enumerate(wanted, 1):
        rel = str(p.relative_to(folder))
        digest = hashlib.sha256(p.read_bytes()).hexdigest()[:24]
        cached = cache / f"{digest}-v{VERSION}.json"
        print(f"[{i}/{len(wanted)}] {rel}", end="", flush=True)
        t0, tok0 = time.time(), model.tokens
        if digest in seen_hash:
            review.append(f"DUPLICATE FILE: {rel} is an exact copy of {seen_hash[digest]} (ignored)")
            print("  (duplicate, skipped)")
            continue
        seen_hash[digest] = rel
        try:
            if cached.exists():
                res = json.loads(cached.read_text(encoding="utf-8"))
                print("  (done before)")
            else:
                res = (read_pdf if p.suffix.lower() == ".pdf" else read_csv_file)(p, rel, model)
                cached.write_text(json.dumps(res), encoding="utf-8")
                rate = (model.tokens - tok0) / max(time.time() - t0, 0.01)
                print(f"  {time.time() - t0:.0f} s, {rate:.0f} tokens/s")
        except Exception as e:  # keep going; it is listed in review.txt
            review.append(f"{rel}: could not read ({e})")
            print(f"\n   skipped: {e}")
            continue
        if res.get("skip"):
            review.append(f"{rel}: skipped, {res['skip']}")
            continue
        results += [(rel, a) for a in res["accounts"]]

    # Group into accounts. account-map.csv lets you rename, merge (give two rows the same
    # name) or drop (Include = no) accounts; your edits are kept on the next run.
    map_path = out / "account-map.csv"
    amap = load_map(map_path)
    # A file without an account number (many CSV exports) joins the one account of the same
    # bank and type that has one, e.g. a Scotia chequing CSV + Scotia chequing statements.
    numbered = {}
    for rel, a in results:
        if last4(a):
            numbered.setdefault((bank_name(a.get("institution", ""), rel), a.get("account_type")), set()).add(last4(a))
    accounts = {}
    for rel, a in results:
        bank = bank_name(a.get("institution", ""), rel)
        sole = numbered.get((bank, a.get("account_type")), set())
        if not last4(a) and len(sole) == 1:
            a = {**a, "last4": next(iter(sole))}
        k = account_key(bank, a, rel)
        entry = amap.get(k)
        if entry is None:
            entry = amap[k] = {"Key": k, "Bank": bank, "Type": a.get("account_type", ""),
                               "Name in PocketLens": default_name(bank, a), "Include": "yes", "Example file": rel}
        if str(entry.get("Include", "yes")).strip().lower() in ("no", "n", "false", "0"):
            continue
        accounts.setdefault(entry["Name in PocketLens"].strip() or default_name(bank, a), []).append((rel, a))
    with open(map_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["Key", "Bank", "Type", "Name in PocketLens", "Include", "Example file"])
        w.writeheader()
        for k in sorted(amap):
            w.writerow({c: amap[k].get(c, "") for c in w.fieldnames})

    balances, all_rows, dup_rows, coverage = [], [], [], []
    for name, items in sorted(accounts.items()):
        # Two files that are the same statement (same account, same period), e.g. a re-download.
        periods = {}
        for rel, a in items:
            if rel.lower().endswith(".pdf") and a.get("period_end"):
                periods.setdefault((a.get("period_start", ""), a["period_end"]), []).append(rel)
        for (ps, pe), rels in sorted(periods.items()):
            if len(rels) > 1:
                review.append(f"DUPLICATE STATEMENT: {name} {ps or '?'} to {pe} is in {len(rels)} files: {', '.join(rels)} (transactions counted once)")
        merged = []  # (date, desc, amount, file)
        by_amount = {}  # amount -> indexes into merged
        # Statements before CSVs, so the statement's wording wins when both cover a period.
        for rel, a in sorted(items, key=lambda x: (not x[0].lower().endswith(".pdf"), x[0])):
            total = sum(t[2] for t in a["transactions"])
            # The same transaction in two files (a statement and a CSV export, or overlapping
            # statements) is kept once: same amount, dates within 3 days (CSV exports often use
            # the posting date). Identical purchases inside one file are all kept.
            used = set()
            for d, desc, amt in a["transactions"]:
                day = dt.date.fromisoformat(d)
                dup = next((i for i in by_amount.get(amt, []) if i not in used and merged[i][3] != rel
                            and abs((dt.date.fromisoformat(merged[i][0]) - day).days) <= 3), None)
                if dup is None:
                    by_amount.setdefault(amt, []).append(len(merged))
                    merged.append((d, desc, amt, rel))
                else:
                    used.add(dup)
                    dup_rows.append([name, d, desc, f"{amt:.2f}", rel, merged[dup][0], merged[dup][1], merged[dup][3]])
            ok = reconcile(a.get("account_type"), a.get("opening_balance"), a.get("closing_balance"), total)
            if a.get("opening_balance") is not None or a.get("closing_balance") is not None:
                balances.append([name, a.get("period_start", ""), a.get("period_end", ""), a.get("opening_balance"),
                                 a.get("closing_balance"), f"{total:.2f}", {True: "yes", False: "NO", None: "n/a"}[ok], rel])
            if a.get("repairs"):
                review.append(f"AUTO-FIXED: {rel}: {name}: {'; '.join(a['repairs'])}")
            if ok is False:
                review.append(f"{rel}: {name} does not add up (opening {a.get('opening_balance')}, closing "
                              f"{a.get('closing_balance')}, transactions {total:.2f}). Check this statement.")
            month_end = {}
            for d, bal in a.get("balances") or []:
                month_end[d[:7]] = max(month_end.get(d[:7], (d, bal)), (d, bal), key=lambda x: x[0])
            for d, bal in sorted(month_end.values()):
                balances.append([name, "", d, None, bal, "", "from the file's balance column", rel])
        rows = sorted((d, desc, amt) for d, desc, amt, _ in merged)
        coverage += check_coverage(name, items, rows, review)
        safe = re.sub(r"[^\w\- ]+", "", name).strip().replace(" ", "-") or "account"
        with open(out / "accounts" / f"{safe}.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["Date", "Description", "Amount"])
            for d, desc, amt in rows:
                w.writerow([d, desc, f"{amt:.2f}"])
        all_rows += [(d, desc, amt, name) for d, desc, amt in rows]
        print(f"  {name}: {len(rows)} transactions" + (f", {rows[0][0]} to {rows[-1][0]}" if rows else ""))

    with open(out / "duplicates-removed.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Account", "Date", "Description", "Amount", "Dropped from file", "Kept date", "Kept description", "Kept from file"])
        w.writerows(sorted(dup_rows))
    if dup_rows:
        review.append(f"DUPLICATE TRANSACTIONS: {len(dup_rows)} transaction(s) appeared in two files and were kept once; see duplicates-removed.csv")
    with open(out / "coverage.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Account", "Month", "Transactions", "Covered by statement", "Files", "Flag"])
        w.writerows(coverage)
    with open(out / "all-transactions.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Date", "Merchant", "Category", "Amount", "Account", "Notes"])
        for d, desc, amt, name in sorted(all_rows):
            w.writerow([d, desc, "", f"{amt:.2f}", name, ""])
    with open(out / "balances.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Account", "Period start", "Period end", "Opening balance", "Closing balance", "Transactions total", "Adds up", "File"])
        for b in sorted(balances, key=lambda b: (b[0], b[2])):
            w.writerow(b)
    (out / "review.txt").write_text("\n".join(review) or "Nothing to review.", encoding="utf-8")

    if model.speed():
        print(f"\nModel speed: {model.speed()}. Under about 20 tokens/s usually means the model isn't fully on the GPU (see README, 'Speed').")
    print(f"\nDone: {len(accounts)} account(s), {len(all_rows)} transactions, {len(review)} item(s) in review.txt")
    print(f"Output: {out}")
    print("To rename, merge or drop accounts: edit account-map.csv (Name in PocketLens / Include) and run again. Reruns are quick.")


if __name__ == "__main__":
    main()
