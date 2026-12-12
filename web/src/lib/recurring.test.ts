import { describe, expect, it } from 'vitest'
import { detectRecurringIncome, detectRecurringSeries, priceChange, projectOccurrences, type RecurringSeries } from './recurring'
import { makeTxn } from '@/test/factories'

// Build a series of `n` charges for `merchant`, `amount`, starting `startISO`, every `gap` days.
function seriesOf(merchant: string, amount: number, startISO: string, gap: number, n: number) {
  const out = []
  const start = new Date(startISO + 'T00:00:00')
  for (let i = 0; i < n; i++) {
    const d = new Date(start)
    d.setDate(d.getDate() + i * gap)
    const iso = d.toISOString().slice(0, 10)
    out.push(makeTxn({ id: `${merchant}-${i}`, merchant_name: merchant, amount, effective_date: iso }))
  }
  return out
}

describe('detectRecurringSeries', () => {
  it('detects a monthly subscription', () => {
    const s = detectRecurringSeries(seriesOf('Netflix', 15.99, '2026-01-05', 30, 4))
    expect(s).toHaveLength(1)
    expect(s[0].cadence).toBe('monthly')
    expect(s[0].count).toBe(4)
    expect(s[0].displayName).toBe('Netflix')
    // next expected = last date + 30 days
    expect(s[0].nextExpected > s[0].lastDate).toBe(true)
  })

  it('detects weekly and yearly cadences', () => {
    expect(detectRecurringSeries(seriesOf('Gym', 20, '2026-01-01', 7, 5))[0].cadence).toBe('weekly')
    expect(detectRecurringSeries(seriesOf('Domain', 12, '2020-01-01', 365, 3))[0].cadence).toBe('yearly')
  })

  it('ignores fewer than 3 occurrences', () => {
    expect(detectRecurringSeries(seriesOf('Once', 9.99, '2026-01-01', 30, 2))).toHaveLength(0)
  })

  it('ignores irregular cadence', () => {
    const t = [
      makeTxn({ id: 'a', merchant_name: 'Random', amount: 10, effective_date: '2026-01-01' }),
      makeTxn({ id: 'b', merchant_name: 'Random', amount: 10, effective_date: '2026-01-04' }),
      makeTxn({ id: 'c', merchant_name: 'Random', amount: 10, effective_date: '2026-03-20' }),
    ]
    expect(detectRecurringSeries(t)).toHaveLength(0)
  })

  it('ignores inconsistent amounts (variable spend, not a subscription)', () => {
    const t = [
      makeTxn({ id: 'a', merchant_name: 'Grocer', amount: 20, effective_date: '2026-01-01' }),
      makeTxn({ id: 'b', merchant_name: 'Grocer', amount: 85, effective_date: '2026-01-31' }),
      makeTxn({ id: 'c', merchant_name: 'Grocer', amount: 140, effective_date: '2026-03-02' }),
    ]
    expect(detectRecurringSeries(t)).toHaveLength(0)
  })

  it('ignores income/inflows (amount < 0)', () => {
    expect(detectRecurringSeries(seriesOf('Payroll', -2000, '2026-01-01', 14, 4))).toHaveLength(0)
  })

  it('sorts multiple series by soonest next-expected', () => {
    const a = seriesOf('App', 5, '2026-01-01', 30, 3) // last ~2026-03-02
    const b = seriesOf('Bpp', 5, '2026-02-01', 7, 4) // last ~2026-02-22, next sooner
    const s = detectRecurringSeries([...a, ...b])
    expect(s.map((x) => x.displayName)).toEqual(['Bpp', 'App'])
  })
})

describe('projections', () => {
  const base = (over: Partial<RecurringSeries>): RecurringSeries => ({
    merchantKey: 'k',
    displayName: 'K',
    cadence: 'monthly',
    cadenceDays: 30,
    avgAmount: 10,
    count: 3,
    lastDate: '2026-11-16',
    nextExpected: '2026-12-16',
    occurrences: [],
    ...over,
  })

  it('projects monthly bills on the same day of each month', () => {
    const occ = projectOccurrences([base({})], '2026-12-01', '2027-02-28')
    expect(occ.map((o) => o.date)).toEqual(['2026-12-16', '2027-01-16', '2027-02-16'])
  })

  it('keeps an overdue bill once within the grace window, then steps forward', () => {
    const occ = projectOccurrences([base({ cadence: 'weekly', cadenceDays: 7, nextExpected: '2026-12-08' })], '2026-12-10', '2026-12-20', 5)
    expect(occ.map((o) => o.date)).toEqual(['2026-12-08', '2026-12-15'])
  })

  it('flags a price increase on the latest charge', () => {
    const s = base({ occurrences: [makeTxn({ amount: 15 }), makeTxn({ amount: 15 }), makeTxn({ amount: 17 })] })
    expect(priceChange(s)).toEqual({ from: 15, to: 17 })
    const flat = base({ occurrences: [makeTxn({ amount: 15 }), makeTxn({ amount: 15.2 })] })
    expect(priceChange(flat)).toBeNull()
  })

  it('detects recurring income from credits, ignoring transfers', () => {
    const pay = ['2026-10-03', '2026-10-17', '2026-10-31', '2026-11-14'].map((d, i) =>
      makeTxn({ id: `p${i}`, amount: -2000, merchant_name: 'Payroll', effective_date: d }),
    )
    const xfer = ['2026-10-01', '2026-11-01', '2026-12-01'].map((d, i) =>
      makeTxn({ id: `x${i}`, amount: -500, merchant_name: 'From savings', effective_date: d, transfer_group_id: 'g' }),
    )
    const inc = detectRecurringIncome([...pay, ...xfer])
    expect(inc).toHaveLength(1)
    expect(inc[0].cadence).toBe('biweekly')
    expect(inc[0].avgAmount).toBe(2000)
  })
})
