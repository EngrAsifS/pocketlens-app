import { describe, expect, it } from 'vitest'
import { parseCsv } from './csv'
import { guessMapping, looksHeaderless, planImport, withoutHeader, type ImportMapping } from './csvImport'

const base: ImportMapping = {
  dateCol: 0,
  descCol: 1,
  amountMode: 'signed-negative-out',
  amountCol: 2,
  debitCol: -1,
  creditCol: -1,
  dayFirst: false,
}

describe('planImport', () => {
  it('flips a bank-style signed column to the DB convention (positive = money out)', () => {
    const p = parseCsv('Date,Description,Amount\n2019-03-01,Coffee,-4.50\n2019-03-02,Payroll,2000\n')
    const plan = planImport(p, base)
    expect(plan.rows).toEqual([
      { date: '2019-03-01', merchant: 'Coffee', amount: 4.5 },
      { date: '2019-03-02', merchant: 'Payroll', amount: -2000 },
    ])
    expect(plan.first).toBe('2019-03-01')
    expect(plan.last).toBe('2019-03-02')
  })

  it('keeps a card-style column where positive is a purchase', () => {
    const p = parseCsv('Date,Description,Amount\n2019-03-01,Coffee,4.50\n2019-03-03,Payment,-100\n')
    const plan = planImport(p, { ...base, amountMode: 'signed-positive-out' })
    expect(plan.rows.map((r) => r.amount)).toEqual([4.5, -100])
  })

  it('reads separate debit / credit columns from a headerless TD-style export', () => {
    const raw = parseCsv('01/15/2018,GROCERY,52.10,,1000.00\n01/16/2018,DEPOSIT,,300.00,1300.00\n')
    expect(looksHeaderless(raw)).toBe(true)
    const p = withoutHeader(raw)
    expect(p.headers[0]).toBe('Column 1')
    const plan = planImport(p, { ...base, amountMode: 'debit-credit', debitCol: 2, creditCol: 3 })
    expect(plan.rows).toEqual([
      { date: '2018-01-15', merchant: 'GROCERY', amount: 52.1 },
      { date: '2018-01-16', merchant: 'DEPOSIT', amount: -300 },
    ])
  })

  it('skips unreadable rows and rows overlapping existing history', () => {
    const p = parseCsv('Date,Description,Amount\n2020-01-01,Old,-1\n2024-06-01,New,-1\nTotal,,-2\n')
    const plan = planImport(p, { ...base, before: '2024-01-01' })
    expect(plan.rows.map((r) => r.merchant)).toEqual(['Old'])
    expect(plan.overlapping).toBe(1)
    expect(plan.invalid).toBe(1)
  })

  it('honours day-first dates', () => {
    const p = parseCsv('Date,Description,Amount\n03/04/2021,X,-1\n')
    expect(planImport(p, { ...base, dayFirst: true }).rows[0].date).toBe('2021-04-03')
    expect(planImport(p, base).rows[0].date).toBe('2021-03-04')
  })
})

describe('guessMapping', () => {
  it('finds debit / credit columns in a headerless export by their contents', () => {
    const p = withoutHeader(parseCsv('01/15/2018,GROCERY,52.10,,1000.00\n01/16/2018,DEPOSIT,,300.00,1300.00\n'))
    expect(guessMapping(p, false)).toMatchObject({ dateCol: 0, descCol: 1, amountMode: 'debit-credit', debitCol: 2, creditCol: 3 })
  })
  it('uses named headers when present', () => {
    const p = parseCsv('Description,Transaction Date,Amount\nCoffee,2020-01-01,-3\n')
    expect(guessMapping(p, true)).toMatchObject({ dateCol: 1, descCol: 0, amountMode: 'signed-negative-out', amountCol: 2 })
  })
})
