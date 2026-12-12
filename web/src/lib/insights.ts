// Home-screen insights (Mint / Copilot style): plain-language observations derived from
// transactions the app already loads. Pure — callers pass the current month and the
// previous months; no clock, no I/O.

import { hasSplits, merchantKey, displayName, isTransfer, type Transaction } from '@/types/domain'

export type Insight =
  | { kind: 'category-over-usual'; category: string; color?: string | null; spent: number; usual: number }
  | { kind: 'new-merchants'; count: number; total: number; top: string }
  | { kind: 'biggest-purchase'; merchant: string; amount: number; date: string }

/** Spend rows that count: money out, not transfers, not excluded/hidden, not split parents. */
function spendRows(txns: Transaction[]): Transaction[] {
  return txns.filter(
    (t) => t.amount > 0 && !t.exclude_from_totals && !t.hidden && !isTransfer(t) && !hasSplits(t),
  )
}

/**
 * @param current  this month's transactions (month to date)
 * @param previous earlier whole months (e.g. the last 3), used as "usual"
 */
export function buildInsights(current: Transaction[], previous: Transaction[][]): Insight[] {
  const out: Insight[] = []
  const now = spendRows(current)
  const before = previous.map(spendRows)
  const months = before.filter((m) => m.length > 0).length

  // 1) Categories already above their usual monthly total (top 2 by overshoot).
  if (months > 0) {
    const usual = new Map<string, number>()
    for (const m of before)
      for (const t of m) {
        const id = t.category_id
        if (id) usual.set(id, (usual.get(id) ?? 0) + t.amount / months)
      }
    const spent = new Map<string, { total: number; t: Transaction }>()
    for (const t of now) {
      const id = t.category_id
      if (!id) continue
      const e = spent.get(id) ?? { total: 0, t }
      e.total += t.amount
      spent.set(id, e)
    }
    const over = [...spent.entries()]
      .map(([id, e]) => ({ id, ...e, usual: usual.get(id) ?? 0 }))
      .filter((e) => e.usual >= 20 && e.total > e.usual * 1.1 && e.total - e.usual >= 10)
      .sort((a, b) => b.total - b.usual - (a.total - a.usual))
      .slice(0, 2)
    for (const e of over)
      out.push({
        kind: 'category-over-usual',
        category: e.t.categories?.name ?? 'A category',
        color: e.t.categories?.color,
        spent: e.total,
        usual: e.usual,
      })
  }

  // 2) Merchants seen for the first time this month (vs the previous months).
  if (months > 0) {
    const seen = new Set(before.flat().map((t) => merchantKey(t)).filter(Boolean))
    const fresh = new Map<string, { total: number; name: string }>()
    for (const t of now) {
      const k = merchantKey(t)
      if (!k || seen.has(k)) continue
      const e = fresh.get(k) ?? { total: 0, name: displayName(t) }
      e.total += t.amount
      fresh.set(k, e)
    }
    if (fresh.size > 0) {
      const list = [...fresh.values()].sort((a, b) => b.total - a.total)
      out.push({
        kind: 'new-merchants',
        count: list.length,
        total: list.reduce((s, e) => s + e.total, 0),
        top: list[0].name,
      })
    }
  }

  // 3) Biggest single purchase this month.
  const big = now.reduce<Transaction | null>((m, t) => (!m || t.amount > m.amount ? t : m), null)
  if (big) out.push({ kind: 'biggest-purchase', merchant: displayName(big), amount: big.amount, date: big.effective_date })

  return out
}
