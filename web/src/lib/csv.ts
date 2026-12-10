// Client-side CSV parsing for the transaction importer (WEB-12). No FastAPI — the file is
// parsed in the browser and rows are inserted straight into Supabase (see
// data/transactions.ts importTransactions). Small hand-rolled RFC-4180-ish parser so we
// don't pull in a dependency for one page.

export interface ParsedCsv {
  headers: string[]
  /** Data rows (header row excluded), each aligned to `headers` by index. */
  rows: string[][]
}

/** Parse CSV text into headers + rows. Handles quoted fields, embedded commas/newlines,
 *  "" escapes, CRLF or LF, a UTF-8 BOM, and a trailing newline. Ragged rows are padded /
 *  truncated to the header width so `rows[i][col]` is always safe. */
export function parseCsv(text: string): ParsedCsv {
  const stripped = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const records: string[][] = []
  let field = ''
  let record: string[] = []
  let inQuotes = false
  let i = 0
  const n = stripped.length

  const endField = () => {
    record.push(field)
    field = ''
  }
  const endRecord = () => {
    endField()
    records.push(record)
    record = []
  }

  while (i < n) {
    const c = stripped[i]
    if (inQuotes) {
      if (c === '"') {
        if (stripped[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += c
      i += 1
      continue
    }
    if (c === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (c === ',') {
      endField()
      i += 1
      continue
    }
    if (c === '\r') {
      // swallow CR; the following LF (if any) closes the record
      if (stripped[i + 1] === '\n') i += 1
      endRecord()
      i += 1
      continue
    }
    if (c === '\n') {
      endRecord()
      i += 1
      continue
    }
    field += c
    i += 1
  }
  // flush trailing field/record if the file didn't end with a newline
  if (field !== '' || record.length > 0) endRecord()

  // Drop a fully-empty trailing record (from a final newline).
  while (records.length > 0) {
    const last = records[records.length - 1]
    if (last.length === 1 && last[0] === '') records.pop()
    else break
  }

  if (records.length === 0) return { headers: [], rows: [] }
  const headers = records[0].map((h) => h.trim())
  const width = headers.length
  const rows = records.slice(1).map((r) => {
    const out = r.slice(0, width)
    while (out.length < width) out.push('')
    return out
  })
  return { headers, rows }
}

/** Parse a money string to a number. Strips currency symbols, thousands separators and
 *  whitespace; treats parentheses as negative (accounting format). Returns NaN if there's
 *  no numeric value. Sign here is the FILE's sign — the importer normalizes to the DB
 *  convention (positive = spend) separately. */
export function parseAmount(raw: string): number {
  let s = raw.trim()
  if (s === '') return NaN
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  s = s.replace(/\b(CAD|USD|EUR|GBP)\b/gi, '').replace(/[$£€,\s]/g, '')
  if (s.startsWith('-')) {
    negative = !negative
    s = s.slice(1)
  } else if (s.startsWith('+')) {
    s = s.slice(1)
  }
  if (s === '' || !/^\d*\.?\d+$/.test(s)) return NaN
  const value = Number(s)
  if (Number.isNaN(value)) return NaN
  return negative ? -value : value
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

/** Parse a date cell to `yyyy-MM-dd`, or null if unrecognized. Accepts ISO (yyyy-MM-dd,
 *  with an optional time part), yyyy/MM/dd, yyyyMMdd, numeric M/d/yyyy or d/M/yyyy (two-digit
 *  years map to 2000-2099), and month names ("Jan 15, 2024", "15 Jan 2024", "15-Jan-24").
 *  Ambiguous numeric dates are read month-first unless `dayFirst` is set; either way a first
 *  part > 12 forces day-first. */
export function parseDate(raw: string, opts: { dayFirst?: boolean } = {}): string | null {
  const s = raw.trim()
  if (s === '') return null

  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/)
  if (iso) {
    const [, y, m, d] = iso
    return buildDate(Number(y), Number(m), Number(d))
  }

  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (compact) return buildDate(Number(compact[1]), Number(compact[2]), Number(compact[3]))

  const slash = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s.*)?$/)
  if (slash) {
    const [, a, b, y] = slash
    const year = fullYear(Number(y))
    let month = Number(a)
    let day = Number(b)
    if (opts.dayFirst) [month, day] = [day, month]
    // If the month slot can't be a month but the day slot can, swap.
    if (month > 12 && day <= 12) [month, day] = [day, month]
    return buildDate(year, month, day)
  }

  // "Jan 15, 2024" / "January 15 2024"
  const mdy = s.match(/^([A-Za-z]{3,9})\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{2,4})$/)
  if (mdy) {
    const month = MONTHS[mdy[1].slice(0, 4).toLowerCase()] ?? MONTHS[mdy[1].slice(0, 3).toLowerCase()]
    if (month) return buildDate(fullYear(Number(mdy[3])), month, Number(mdy[2]))
  }
  // "15 Jan 2024" / "15-Jan-24"
  const dmy = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{2,4})$/)
  if (dmy) {
    const month = MONTHS[dmy[2].slice(0, 4).toLowerCase()] ?? MONTHS[dmy[2].slice(0, 3).toLowerCase()]
    if (month) return buildDate(fullYear(Number(dmy[3])), month, Number(dmy[1]))
  }

  return null
}

function fullYear(y: number): number {
  return y < 100 ? y + 2000 : y
}

function buildDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

/** Best-guess a header name to a role, so the mapping selects sensible defaults. Returns
 *  the matched header or '' if none looks right. */
export function guessColumn(
  headers: string[],
  role: 'date' | 'amount' | 'merchant' | 'debit' | 'credit',
): string {
  const patterns: Record<typeof role, RegExp[]> = {
    date: [/^(transaction\s*)?date$/i, /posted/i, /date/i],
    amount: [/^amount$/i, /^amt$/i, /net\s*amount/i, /value/i, /amount/i],
    merchant: [/^(description|merchant|name|payee|memo)$/i, /description/i, /merchant/i, /payee/i, /name/i, /details/i],
    debit: [/^debit$/i, /withdraw/i, /debit/i, /money\s*out/i, /paid\s*out/i],
    credit: [/^credit$/i, /deposit/i, /credit/i, /money\s*in/i, /paid\s*in/i],
  }
  for (const pat of patterns[role]) {
    const hit = headers.find((h) => pat.test(h))
    if (hit) return hit
  }
  return ''
}
