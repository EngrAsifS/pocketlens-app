// Net cash flow history — month-by-month and year-by-year totals for the Cash Flow
// page. Built from the same per-month transactions (and the same income / net-spend
// rules) as the dashboard's "Monthly Net Cashflow" card, so the numbers always match.

import { incomeMTD, netSpendMTD } from '@/lib/dashboard'
import type { Transaction, UUID } from '@/types/domain'

export interface CashflowTotals {
  income: number
  spend: number
  net: number // income − net spend; positive = earned more than spent
}

export interface MonthCashflow extends CashflowTotals {
  month: Date // first of the month, local time
}

export interface YearCashflow extends CashflowTotals {
  year: number
  months: number // months of data included (12, or fewer for the current year)
}

/** Income, net spend and net cash flow for one month's transactions. */
export function monthTotals(txns: Transaction[]): CashflowTotals {
  const income = incomeMTD(txns)
  const spend = netSpendMTD(txns)
  return { income, spend, net: income - spend }
}

/** The `count` months ending at (and including) `end`, oldest first. */
export function monthsEnding(end: Date, count: number): Date[] {
  return Array.from(
    { length: count },
    (_, i) => new Date(end.getFullYear(), end.getMonth() - (count - 1 - i), 1),
  )
}

/** Every month of the last `years` calendar years, oldest first, stopping at `today`'s
 *  month (the current year is year-to-date). */
export function monthsForYears(today: Date, years: number): Date[] {
  const first = new Date(today.getFullYear() - (years - 1), 0, 1)
  const count = (today.getFullYear() - first.getFullYear()) * 12 + today.getMonth() + 1
  return monthsEnding(new Date(today.getFullYear(), today.getMonth(), 1), count)
}

/** Roll monthly rows up into calendar years, oldest first. */
export function groupByYear(rows: MonthCashflow[]): YearCashflow[] {
  const byYear = new Map<number, YearCashflow>()
  for (const r of rows) {
    const y = r.month.getFullYear()
    const acc = byYear.get(y) ?? { year: y, income: 0, spend: 0, net: 0, months: 0 }
    acc.income += r.income
    acc.spend += r.spend
    acc.net += r.net
    acc.months += 1
    byYear.set(y, acc)
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year)
}

/** Sum of a set of rows (the range summary above the chart). */
export function sumTotals(rows: CashflowTotals[]): CashflowTotals {
  return rows.reduce(
    (s, r) => ({ income: s.income + r.income, spend: s.spend + r.spend, net: s.net + r.net }),
    { income: 0, spend: 0, net: 0 },
  )
}

/** Parse a "yyyy-MM" query param to the first of that month, or null. */
export function parseMonthParam(s: string | null): Date | null {
  const m = s ? /^(\d{4})-(\d{2})$/.exec(s) : null
  if (!m) return null
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  return new Date(Number(m[1]), mo - 1, 1)
}

/** Format a month as the "yyyy-MM" query param. */
export function monthParam(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// ── Filters for the Cash Flow page (accounts, custom dates, transfers) ──────────────

export interface CashflowFilter {
  /** Only these accounts; null or empty = every account. */
  accountIds?: ReadonlySet<UUID> | null
  /** Inclusive yyyy-MM-dd bounds on effective_date; null = open. */
  from?: string | null
  to?: string | null
}

/** Rows inside the account set and date bounds. */
export function filterCashflowTxns(txns: Transaction[], f: CashflowFilter): Transaction[] {
  const ids = f.accountIds && f.accountIds.size > 0 ? f.accountIds : null
  return txns.filter(
    (t) =>
      (!ids || ids.has(t.account_id)) &&
      (!f.from || t.effective_date >= f.from) &&
      (!f.to || t.effective_date <= f.to),
  )
}

/** Raw money in / out of the selected accounts, transfers included: every credit is cash in
 *  and every debit is cash out. Only rows the user excluded by hand (`hidden`) are left out.
 *  Use for a single account's statement view, where a transfer really is money moving. */
export function rawTotals(txns: Transaction[]): CashflowTotals {
  let income = 0
  let spend = 0
  for (const t of txns) {
    if (t.hidden) continue
    if (t.amount < 0) income += -t.amount
    else spend += t.amount
  }
  return { income, spend, net: income - spend }
}

/** Totals for one period: budgeting rules by default, raw cash movement with transfers. */
export function periodTotals(txns: Transaction[], includeTransfers: boolean): CashflowTotals {
  return includeTransfers ? rawTotals(txns) : monthTotals(txns)
}

/** First-of-month dates from `from`'s month through `to`'s month, oldest first. */
export function monthsBetween(from: Date, to: Date): Date[] {
  const count = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()) + 1
  return count > 0 ? monthsEnding(new Date(to.getFullYear(), to.getMonth(), 1), count) : []
}

/** Parse a "yyyy-MM-dd" query param, or null. */
export function parseDayParam(s: string | null): string | null {
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00`).getTime()) ? s : null
}

/** Local date as yyyy-MM-dd. */
export function dayParam(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
