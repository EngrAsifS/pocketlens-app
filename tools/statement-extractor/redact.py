"""Removes personal details from statement text, keeping dates, amounts, merchants and balances.
Python port of tools/bank-grabber/redact-core.mjs. One difference: card and account numbers keep
their last 4 digits ([ACCT ...1234]) so the model can tell several accounts apart. Addresses are
found by their shape (postal code, street, PO box), so old and new addresses are both removed."""
import re

POSTAL = re.compile(r"\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b", re.I)
STREET = re.compile(
    r"^\s*(?:(?:unit|apt|suite|#)\s*[\w-]+[\s,-]+)?\d{1,6}[A-Z]?(?:-\d{1,6})?\s+[\w .'-]{2,40}?\b"
    r"(street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|crescent|cres|court|crt|ct|way|lane|ln|place|pl|"
    r"trail|trl|terrace|terr|circle|cir|parkway|pkwy|highway|hwy|gate|grove|heights|hts|square|sq|row|close|"
    r"line|sideroad|concession|rue|chemin|ch|boul)\b\.?", re.I)
POBOX = re.compile(r"\b(p\.?\s?o\.?\s?box|c\.?p\.?\s?\d|rr\s?#?\s?\d)", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
PHONE = re.compile(r"(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b")
SIN = re.compile(r"\b\d{3}[ -]\d{3}[ -]\d{3}\b")
MONEY = re.compile(r"\$?\s?-?\d{1,3}(?:[, ]\d{3})*\.\d{2}\b|\$\s?\d+")
DATEISH = re.compile(
    r"\b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b|"
    r"\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](19|20)?\d{2}\b|"
    r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b", re.I)
MASKED_CARD = re.compile(r"(?:[\dXx*•]{4}[ -]?){3}[\dXx*•]{1,4}\b|[Xx*•]{2,}[ -]?\d{2,4}\b")
GROUPED = re.compile(r"\b\d{4}(?:[ -]\d{4}){2,3}\b")
LONG = re.compile(r"(?<![\w.,])[\dXx*•][\dXx*•-]{3,}[\dXx*•](?!\w)")
YEAR_MONTH = re.compile(r"^(19|20)\d{2}([-/.](0?[1-9]|1[0-2]))?$")


def _tail(tok):
    """[ACCT ...1234]: the last 4 digits of a card/account number, when it ends in 4 digits."""
    m = re.search(r"(\d{4})\D*$", tok)
    return f"[ACCT ...{m.group(1)}]" if m else "[CARD]"


def _mask_long(line, counts):
    def sub(m):
        tok = m.group(0)
        digits = sum(c.isdigit() for c in tok)
        masks = sum(c in "Xx*•" for c in tok)
        if digits + masks < 5:
            return tok
        rest = m.string[m.end():]
        if masks == 0 and tok.isdigit() and re.match(r"^\.\d{2}\b", rest):
            return tok  # 12345.67 is an amount
        if DATEISH.search(tok) and re.search(r"[-/.]", tok):
            return tok
        if YEAR_MONTH.match(tok):
            return tok
        if tok.replace("-", "").isalpha():
            return tok
        counts["number"] += 1
        return _tail(tok) if digits >= 7 else "[NUM]"
    return LONG.sub(sub, line)


def redact_text(text, words=()):
    counts = dict(address=0, number=0, card=0, email=0, phone=0, sin=0, word=0)
    word_res = [re.compile(r"(?<!\w)" + r"\s+".join(map(re.escape, w.split())) + r"(?!\w)", re.I)
                for w in sorted({w.strip() for w in words if len(w.strip()) >= 2}, key=len, reverse=True)]
    lines = text.splitlines()

    def addressish(l):
        s = l.strip()
        return 0 < len(s) < 60 and not MONEY.search(l) and not DATEISH.search(l)

    drop = set()
    for i, l in enumerate(lines):
        if POSTAL.search(l) or STREET.search(l) or POBOX.search(l):
            drop.add(i)
            if POSTAL.search(l):
                for k in (1, 2):
                    if i - k >= 0 and addressish(lines[i - k]):
                        drop.add(i - k)
                    else:
                        break

    out = []
    for i, l in enumerate(lines):
        if i in drop:
            counts["address"] += 1
            out.append("[ADDRESS]")
            continue
        s = l

        def count(key, repl):
            def f(_m):
                counts[key] += 1
                return repl
            return f
        s = EMAIL.sub(count("email", "[EMAIL]"), s)
        for r in word_res:
            s = r.sub(count("word", "[REDACTED]"), s)
        s = SIN.sub(count("sin", "[NUM]"), s)
        s = PHONE.sub(count("phone", "[PHONE]"), s)
        s = GROUPED.sub(lambda m: (counts.__setitem__("card", counts["card"] + 1), _tail(m.group(0)))[1], s)

        def card(m):
            t = m.group(0)
            if re.search(r"[Xx*•]", t) or sum(c.isdigit() for c in t) >= 12:
                counts["card"] += 1
                return _tail(t)
            return t
        s = MASKED_CARD.sub(card, s)
        s = _mask_long(s, counts)
        out.append(s)
    return "\n".join(out), counts
