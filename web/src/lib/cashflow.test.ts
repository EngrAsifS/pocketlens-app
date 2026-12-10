import { describe, expect, it } from 'vitest'
import {
  filterCashflowTxns,
  groupByYear,
  monthsBetween,
  periodTotals,
  monthParam,
  monthTotals,
  monthsEnding,
  monthsForYears,
  parseMonthParam,
  sumTotals,
} from './cashflow'
import { netCashflowMTD } from './dashboard'
import { makeTxn } from '@/test/factories'

describe('cashflow history', () => {
  it('month totals match the dashboard net cash flow figure', () => {
    const txns = [
      makeTxn({ id: 'pay', amount: -3000 }),
      makeTxn({ id: 'rent', amount: 1800 }),
      makeTxn({ id: 'back', amount: -200, is_reimbursement: true }),
    ]
    const t = monthTotals(txns)
    expect(t).toEqual({ income: 3000, spend: 1600, net: 1400 })
    expect(t.net).toBe(netCashflowMTD(txns))
  })

  it('lists the N months ending at a month, oldest first, across a year boundary', () => {
    const months = monthsEnding(new Date(2026, 1, 1), 4).map(monthParam)
    expect(months).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })

  it('covers whole past years and the current year to date', () => {
    const months = monthsForYears(new Date(2026, 2, 15), 2)
    expect(months).toHaveLength(15)
    expect(monthParam(months[0])).toBe('2025-01')
    expect(monthParam(months[14])).toBe('2026-03')
  })

  it('rolls months up into years', () => {
    const rows = [
      { month: new Date(2025, 11, 1), income: 100, spend: 50, net: 50 },
      { month: new Date(2026, 0, 1), income: 200, spend: 300, net: -100 },
      { month: new Date(2026, 1, 1), income: 400, spend: 100, net: 300 },
    ]
    expect(groupByYear(rows)).toEqual([
      { year: 2025, income: 100, spend: 50, net: 50, months: 1 },
      { year: 2026, income: 600, spend: 400, net: 200, months: 2 },
    ])
    expect(sumTotals(rows)).toEqual({ income: 700, spend: 450, net: 250 })
  })

  it('parses only valid yyyy-MM month params', () => {
    expect(monthParam(parseMonthParam('2026-07')!)).toBe('2026-07')
    expect(parseMonthParam('2026-13')).toBeNull()
    expect(parseMonthParam('nope')).toBeNull()
    expect(parseMonthParam(null)).toBeNull()
  })
})

describe('cash flow filters', () => {
  it('filters by account set and inclusive date bounds', () => {
    const txns = [
      makeTxn({ id: 'a', account_id: 'acc1', effective_date: '2026-01-01' }),
      makeTxn({ id: 'b', account_id: 'acc2', effective_date: '2026-01-15' }),
      makeTxn({ id: 'c', account_id: 'acc1', effective_date: '2026-02-01' }),
    ]
    expect(filterCashflowTxns(txns, { accountIds: new Set(['acc1']) }).map((t) => t.id)).toEqual(['a', 'c'])
    expect(filterCashflowTxns(txns, { from: '2026-01-01', to: '2026-01-31' }).map((t) => t.id)).toEqual(['a', 'b'])
    expect(filterCashflowTxns(txns, { accountIds: new Set() }).length).toBe(3)
  })

  it('counts transfers as raw cash in / out but still drops excluded rows', () => {
    const txns = [
      makeTxn({ amount: 100 }),
      makeTxn({ amount: -500, exclude_from_totals: true, transfer_group_id: 'g' }),
      makeTxn({ amount: 40, hidden: true, exclude_from_totals: true }),
    ]
    expect(periodTotals(txns, true)).toEqual({ income: 500, spend: 100, net: 400 })
    expect(periodTotals(txns, false)).toEqual({ income: 0, spend: 100, net: -100 })
  })

  it('lists the months between two dates', () => {
    const ms = monthsBetween(new Date(2025, 10, 20), new Date(2026, 1, 3))
    expect(ms.map((d) => `${d.getFullYear()}-${d.getMonth() + 1}`)).toEqual(['2025-11', '2025-12', '2026-1', '2026-2'])
  })
})
