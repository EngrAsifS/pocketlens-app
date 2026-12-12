import { describe, expect, it } from 'vitest'
import { buildInsights } from './insights'
import { makeCategory, makeTxn } from '@/test/factories'

const dining = makeCategory({ id: 'dining', name: 'Dining' })
const t = (p: Parameters<typeof makeTxn>[0]) => makeTxn({ category_id: 'dining', categories: dining, ...p })

describe('buildInsights', () => {
  it('flags a category above its usual monthly spend, new merchants and the biggest purchase', () => {
    const prev = [1, 2, 3].map((m) => [t({ id: `p${m}`, amount: 100, merchant_name: 'Old Diner' })])
    const cur = [
      t({ id: 'c1', amount: 120, merchant_name: 'Old Diner', effective_date: '2026-12-02' }),
      t({ id: 'c2', amount: 80, merchant_name: 'New Bistro', effective_date: '2026-12-05' }),
    ]
    const out = buildInsights(cur, prev)
    expect(out).toContainEqual(expect.objectContaining({ kind: 'category-over-usual', category: 'Dining', spent: 200, usual: 100 }))
    expect(out).toContainEqual(expect.objectContaining({ kind: 'new-merchants', count: 1, top: 'New Bistro' }))
    expect(out).toContainEqual(expect.objectContaining({ kind: 'biggest-purchase', amount: 120 }))
  })

  it('ignores transfers and income', () => {
    const out = buildInsights(
      [makeTxn({ amount: 900, transfer_group_id: 'g' }), makeTxn({ amount: -3000 })],
      [[]],
    )
    expect(out).toEqual([])
  })
})
