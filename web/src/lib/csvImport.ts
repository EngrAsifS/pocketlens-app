// Turns a parsed CSV statement into rows for importTransactions, given the user's column
// mapping. Pure so it can be previewed live and unit-tested. DB money convention:
// amount > 0 = money out (spend), amount < 0 = money in.

import type { ImportRow } from '@/data/transactions'
import { guessColumn, parseAmount, parseDate, type ParsedCsv } from '@/lib/csv'

export type AmountMode =
  /** One signed column where a negative number is money out (most bank exports). */
  | 'signed-negative-out'
  /** One signed column where a positive number is money out (many credit card exports). */
  | 'signed-positive-out'
  /** Separate money-out (debit) and money-in (credit) columns. */
  | 'debit-credit'

export interface ImportMapping {
  dateCol: number
  descCol: number
  amountMode: AmountMode
  amountCol: number
  debitCol: number
  creditCol: number
  dayFirst: boolean
  /** Skip rows dated on or after this yyyy-MM-dd (the account's earliest existing
   *  transaction), so an import only adds older history and can't double-count. */
  before?: string | null
}

export interface ImportPlan {
  rows: ImportRow[]
  /** Rows with no readable date or amount (e.g. footer totals, blank lines). */
  invalid: number
  /** Rows dropped because they overlap history the account already has. */
  overlapping: number
  /** Oldest and newest date among `rows`, or null when empty. */
  first: string | null
  last: string | null
}

/** Headers to use for a file with no header row: "Column 1", "Column 2", … */
export function withoutHeader(parsed: ParsedCsv): ParsedCsv {
  const width = Math.max(parsed.headers.length, ...parsed.rows.map((r) => r.length))
  const headers = Array.from({ length: width }, (_, i) => `Column ${i + 1}`)
  const pad = (r: string[]) => {
    const out = r.slice(0, width)
    while (out.length < width) out.push('')
    return out
  }
  return { headers, rows: [pad(parsed.headers), ...parsed.rows.map(pad)] }
}

/** True when the first row looks like data rather than column names (some banks, e.g. TD,
 *  export without a header): any cell in it parses as a date. */
export function looksHeaderless(parsed: ParsedCsv): boolean {
  return parsed.headers.some((h) => parseDate(h) != null)
}

function cell(row: string[], col: number): string {
  return col >= 0 && col < row.length ? row[col] : ''
}

/** Signed DB amount for one row, or NaN when the row has no amount. */
export function rowAmount(row: string[], m: ImportMapping): number {
  if (m.amountMode === 'debit-credit') {
    const out = parseAmount(cell(row, m.debitCol))
    const inn = parseAmount(cell(row, m.creditCol))
    if (Number.isNaN(out) && Number.isNaN(inn)) return NaN
    return (Number.isNaN(out) ? 0 : Math.abs(out)) - (Number.isNaN(inn) ? 0 : Math.abs(inn))
  }
  const v = parseAmount(cell(row, m.amountCol))
  if (Number.isNaN(v)) return NaN
  return m.amountMode === 'signed-negative-out' ? -v : v
}

/** Build the import plan for a parsed file + mapping. */
export function planImport(parsed: ParsedCsv, m: ImportMapping): ImportPlan {
  const rows: ImportRow[] = []
  let invalid = 0
  let overlapping = 0
  let first: string | null = null
  let last: string | null = null
  for (const r of parsed.rows) {
    if (r.every((c) => c.trim() === '')) continue
    const date = parseDate(cell(r, m.dateCol), { dayFirst: m.dayFirst })
    const amount = rowAmount(r, m)
    if (!date || Number.isNaN(amount) || amount === 0) {
      invalid += 1
      continue
    }
    if (m.before && date >= m.before) {
      overlapping += 1
      continue
    }
    const merchant = cell(r, m.descCol).trim().replace(/\s+/g, ' ')
    rows.push({ date, amount: Math.round(amount * 100) / 100, merchant })
    if (!first || date < first) first = date
    if (!last || date > last) last = date
  }
  return { rows, invalid, overlapping, first, last }
}

/** Best-guess column mapping for a file. Named headers win (Date / Description / Amount /
 *  Debit / Credit …); otherwise the columns' contents decide: the first mostly-date column
 *  is the date, the first mostly-text column the description, and two numeric columns that
 *  are never both filled on one row are money out / money in (TD, RBC style). */
export function guessMapping(
  parsed: ParsedCsv,
  named: boolean,
): Pick<ImportMapping, 'dateCol' | 'descCol' | 'amountMode' | 'amountCol' | 'debitCol' | 'creditCol'> {
  const width = parsed.headers.length
  const sample = parsed.rows.filter((r) => r.some((c) => c.trim() !== '')).slice(0, 200)
  const stats = Array.from({ length: width }, (_, i) => {
    let dates = 0
    let nums = 0
    let empty = 0
    for (const r of sample) {
      const c = (r[i] ?? '').trim()
      if (c === '') empty += 1
      else if (parseDate(c)) dates += 1
      else if (!Number.isNaN(parseAmount(c))) nums += 1
    }
    const filled = sample.length - empty
    return { dates, nums, empty, filled, text: filled - dates - nums }
  })
  const byName = (role: Parameters<typeof guessColumn>[1]) => {
    if (!named) return -1
    const h = guessColumn(parsed.headers, role)
    return h ? parsed.headers.indexOf(h) : -1
  }
  const numeric = stats
    .map((s, i) => ({ ...s, i }))
    .filter((s) => s.nums > 0 && s.text === 0 && s.dates === 0)
    .map((s) => s.i)

  const dateCol = byName('date') >= 0 ? byName('date') : Math.max(0, stats.findIndex((s) => s.filled > 0 && s.dates >= s.filled / 2))
  const descGuess = stats.findIndex((s, i) => i !== dateCol && s.text > 0 && s.text >= s.filled / 2)
  const descCol = byName('merchant') >= 0 ? byName('merchant') : descGuess >= 0 ? descGuess : Math.min(1, width - 1)

  let debitCol = byName('debit')
  let creditCol = byName('credit')
  if (debitCol >= 0 && creditCol >= 0 && debitCol !== creditCol) {
    return { dateCol, descCol, amountMode: 'debit-credit', amountCol: -1, debitCol, creditCol }
  }
  const amountByName = byName('amount')
  if (amountByName < 0) {
    // Two numeric columns never filled on the same row → money out / money in.
    for (let k = 0; k + 1 < numeric.length; k++) {
      const a = numeric[k]
      const b = numeric[k + 1]
      const overlap = sample.some((r) => (r[a] ?? '').trim() !== '' && (r[b] ?? '').trim() !== '')
      if (!overlap) {
        debitCol = a
        creditCol = b
        return { dateCol, descCol, amountMode: 'debit-credit', amountCol: -1, debitCol, creditCol }
      }
    }
  }
  const amountCol = amountByName >= 0 ? amountByName : (numeric[0] ?? Math.min(2, width - 1))
  return {
    dateCol,
    descCol,
    amountMode: 'signed-negative-out',
    amountCol,
    debitCol: numeric[0] ?? -1,
    creditCol: numeric[1] ?? -1,
  }
}
