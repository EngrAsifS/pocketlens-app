// Removes personal details from statement text, keeping dates, amounts, merchants and balances.
// Pure functions: no network, no storage. Used by redact.js and the tests.

const POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/i;
const STREET = /^\s*(?:(?:unit|apt|suite|#)\s*[\w-]+[\s,-]+)?\d{1,6}[A-Z]?(?:-\d{1,6})?\s+[\w .'-]{2,40}?\b(street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|crescent|cres|court|crt|ct|way|lane|ln|place|pl|trail|trl|terrace|terr|circle|cir|parkway|pkwy|highway|hwy|gate|grove|heights|hts|square|sq|row|close|line|sideroad|concession|rue|chemin|ch|boul)\b\.?/i;
const POBOX = /\b(p\.?\s?o\.?\s?box|c\.?p\.?\s?\d|rr\s?#?\s?\d)/i;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g;
const SIN = /\b\d{3}[ -]\d{3}[ -]\d{3}\b/g;
const MONEY = /\$?\s?-?\d{1,3}(?:[, ]\d{3})*\.\d{2}\b|\$\s?\d+/;
const DATEISH = /\b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b|\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](19|20)?\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i;
// Card numbers shown as 4520 12** **** 1234, XXXX-XXXX-XXXX-1234, ••••1234 etc.
const MASKED_CARD = /(?:[\dXx*•]{4}[ -]?){3}[\dXx*•]{1,4}\b|[Xx*•]{2,}[ -]?\d{2,4}\b/g;
// Three or more 4-digit groups in a row (a full card number with spaces).
const GROUPED = /\b\d{4}(?:[ -]\d{4}){2,3}\b/g;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Any token with 5+ digits that is not an amount or a date: account, transit, card, reference numbers.
function maskLongNumbers(line, counts) {
  return line.replace(/(?<![\w.,])[\dXx*•][\dXx*•-]{3,}[\dXx*•](?![\w])/g, (tok, offset, whole) => {
    const digits = (tok.match(/\d/g) || []).length;
    const masks = (tok.match(/[Xx*•]/g) || []).length;
    if (digits + masks < 5) return tok;
    if (masks === 0 && /^\d+$/.test(tok) && whole[offset + tok.length] === '.' && /^\.\d{2}\b/.test(whole.slice(offset + tok.length))) return tok; // 12345.67 amount
    if (DATEISH.test(tok) && /[-/.]/.test(tok)) return tok;
    if (/^(19|20)\d{2}$/.test(tok) || /^(19|20)\d{2}[-/.](0?[1-9]|1[0-2])$/.test(tok)) return tok;
    if (/^[A-Za-z]+$/.test(tok.replace(/[-]/g, ''))) return tok; // plain words like "Xx-xxx"
    counts.number++;
    return '[NUM]';
  });
}

// Only the words list, for file names the extension created itself.
export function redactWords(text, words = []) {
  let s = text;
  for (const w of words.map((x) => x.trim()).filter((x) => x.length >= 2)) s = s.replace(new RegExp(escapeRe(w), 'gi'), '[REDACTED]');
  return s;
}

export function redactText(text, { words = [] } = {}) {
  const counts = { address: 0, number: 0, card: 0, email: 0, phone: 0, sin: 0, word: 0 };
  const userWords = words.map((w) => w.trim()).filter((w) => w.length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((w) => new RegExp(`(?<![\\w])${escapeRe(w).replace(/\s+/g, '\\s+')}(?![\\w])`, 'gi'));

  const lines = text.split(/\r?\n/);
  const isAddressish = (l) => l.trim().length > 0 && l.trim().length < 60 && !MONEY.test(l) && !DATEISH.test(l);
  // Address blocks: the line with a postal code, plus up to 2 short lines above it
  // (street and name) when they hold no amounts or dates.
  const drop = new Set();
  lines.forEach((l, i) => {
    if (POSTAL.test(l) || STREET.test(l) || POBOX.test(l)) {
      drop.add(i);
      if (POSTAL.test(l)) for (let k = 1; k <= 2 && i - k >= 0; k++) { if (isAddressish(lines[i - k])) drop.add(i - k); else break; }
    }
  });

  const out = lines.map((l, i) => {
    if (drop.has(i)) { counts.address++; return '[ADDRESS]'; }
    let s = l;
    s = s.replace(EMAIL, () => { counts.email++; return '[EMAIL]'; });
    for (const re of userWords) s = s.replace(re, () => { counts.word++; return '[REDACTED]'; });
    s = s.replace(SIN, () => { counts.sin++; return '[NUM]'; });
    s = s.replace(PHONE, () => { counts.phone++; return '[PHONE]'; });
    s = s.replace(GROUPED, () => { counts.card++; return '[CARD]'; });
    s = s.replace(MASKED_CARD, (m) => (/[Xx*•]/.test(m) || (m.match(/\d/g) || []).length >= 12 ? (counts.card++, '[CARD]') : m));
    s = maskLongNumbers(s, counts);
    return s;
  });
  return { text: out.join('\n'), counts };
}

export function guessBank(path, text) {
  const p = (path || '').toLowerCase();
  const t = (text || '').slice(0, 4000).toLowerCase();
  if (/scotia/.test(p) || /scotiabank|bank of nova scotia/.test(t)) return 'scotia';
  if (/pc-financial|pcfinancial|pc financial/.test(p) || /pc financial|president's choice|pc mastercard/.test(t)) return 'pc-financial';
  if (/canadian-tire|ctfs|triangle/.test(p) || /canadian tire|triangle|ctfs/.test(t)) return 'canadian-tire';
  if (/wealthsimple/.test(p) || /wealthsimple/.test(t)) return 'wealthsimple';
  return 'other';
}

// Rebuild text lines from pdf.js text items, keeping column gaps so tables stay readable.
export function itemsToLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) < 2.5);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x, w: it.width || 0, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let line = '', end = null;
    for (const p of r.parts) {
      if (end !== null) {
        const gap = p.x - end;
        line += gap > 12 ? '   ' : gap > 1.5 ? ' ' : '';
      }
      line += p.s;
      end = p.x + p.w;
    }
    return line.replace(/\s+$/, '');
  }).join('\n');
}
