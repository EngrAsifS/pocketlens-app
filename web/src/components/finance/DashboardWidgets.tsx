// Home-screen summary cards (Mint / Rocket Money style): budget "left to spend",
// upcoming bills from detected recurring charges, and account balances. Each card
// links to its full page. All numbers come from existing queries; nothing new is fetched
// from the server beyond what those pages already load.

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, CreditCard, Landmark, LineChart, Receipt, Sparkles, TrendingUp, Wallet, type LucideIcon } from 'lucide-react'
import { ProgressBar } from '@/components/finance/ProgressBar'
import { Skeleton } from '@/components/ui/skeleton'
import { resolveLimits } from '@/data/budgets'
import { useAccountsWithBalance, useBudgetLimits, useRecurringSeries, useSpendByCategory, useTransactionsMonths } from '@/data/hooks'
import { buildInsights, type Insight } from '@/lib/insights'
import { formatShortDate } from '@/lib/dates'
import { budgetPaceStatus } from '@/lib/budgetPace'
import { formatCurrency } from '@/lib/money'
import { cn } from '@/lib/utils'
import { isTransfer, type Account, type Transaction } from '@/types/domain'

const MASKED = '$••••'
const DAY_MS = 86_400_000
const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

function CardHeader({ title, to, label }: { title: string; to: string; label: string }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      <Link
        to={to}
        className="flex items-center gap-0.5 rounded-md text-xs font-medium text-primary hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {label}
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  )
}

/** "Left to spend" across budgeted categories for the given month. */
export function BudgetLeftCard({ month, hidden }: { month: Date; hidden: boolean }) {
  const { data: limits = [], isLoading: limitsLoading } = useBudgetLimits()
  const { data: spendRows = [], isLoading: spendLoading } = useSpendByCategory(month)

  const { limit, spent } = useMemo(() => {
    const limitByCat = resolveLimits(limits, month)
    let limit = 0
    let spent = 0
    for (const [catId, lim] of limitByCat) {
      if (lim <= 0) continue
      limit += lim
      spent += spendRows.find((r) => r.category.id === catId)?.total ?? 0
    }
    return { limit, spent }
  }, [limits, spendRows, month])

  const fmt = (n: number) => (hidden ? MASKED : formatCurrency(n))
  const loading = limitsLoading || spendLoading
  const over = spent > limit
  const pace = budgetPaceStatus(spent, limit)

  return (
    <section className="card-surface p-4">
      <CardHeader title="Budget" to="/budgets" label="Details" />
      {loading ? (
        <Skeleton className="h-14 w-full" />
      ) : limit <= 0 ? (
        <p className="text-sm text-muted-foreground">
          No budget yet.{' '}
          <Link to="/budgets" className="font-medium text-primary">
            Set monthly limits
          </Link>{' '}
          to see what's left to spend.
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{over ? 'Over budget by' : 'Left to spend'}</p>
          <p className={cn('text-2xl font-bold tabular-nums', over ? 'text-destructive' : 'text-foreground')}>
            {fmt(Math.abs(limit - spent))}
          </p>
          <ProgressBar value={(spent / limit) * 100} fillClassName={pace.barClass} />
          <p className="text-xs text-muted-foreground">
            {fmt(spent)} of {fmt(limit)} spent
          </p>
        </div>
      )}
    </section>
  )
}

/** Recurring spend charges expected in the next 14 days (or a few days overdue). */
export function UpcomingBillsCard({ hidden }: { hidden: boolean }) {
  const { data: series = [], isLoading } = useRecurringSeries()

  const upcoming = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    return series
      .filter((s) => {
        // Bills only: skip ignored/removed series, money coming in, and transfers
        // between your own accounts (moving money to savings isn't a bill).
        const last = s.occurrences[s.occurrences.length - 1]
        return s.status !== 'ignored' && s.status !== 'removed' && s.avgAmount > 0 && !(last && isTransfer(last))
      })
      .map((s) => {
        const due = new Date(`${s.nextExpected}T00:00:00`)
        return { s, due, days: Math.round((due.getTime() - today.getTime()) / DAY_MS) }
      })
      .filter((x) => x.days >= -3 && x.days <= 14)
      .sort((a, b) => a.days - b.days)
  }, [series])

  const total = upcoming.reduce((sum, x) => sum + x.s.avgAmount, 0)

  return (
    <section className="card-surface p-4">
      <CardHeader title="Upcoming bills" to="/recurring" label="Recurring" />
      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : upcoming.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing expected in the next 2 weeks.</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {upcoming.slice(0, 5).map(({ s, due, days }) => (
              <li key={s.merchantKey} className="flex items-center gap-3 py-2">
                <div className="w-11 shrink-0 text-center">
                  <p className="text-[0.65rem] font-semibold uppercase text-muted-foreground">
                    {SHORT_DATE.format(due).split(' ')[0]}
                  </p>
                  <p className="text-base font-bold leading-none text-foreground">{due.getDate()}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{s.displayName}</p>
                  <p className={cn('text-xs', days < 0 ? 'text-warning' : 'text-muted-foreground')}>
                    {days < 0 ? 'Expected, not seen yet' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`}
                  </p>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                  {hidden ? MASKED : formatCurrency(s.avgAmount)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {upcoming.length} {upcoming.length === 1 ? 'bill' : 'bills'} · about {hidden ? MASKED : formatCurrency(total)} in the next 2 weeks
          </p>
        </>
      )}
    </section>
  )
}

const TYPE_ORDER: Record<string, number> = { depository: 0, credit: 1, investment: 2, loan: 3 }
const TYPE_ICON: Record<string, LucideIcon> = {
  depository: Landmark,
  credit: CreditCard,
  investment: LineChart,
  loan: Wallet,
}

function isLiability(a: Account) {
  return a.type === 'credit' || a.type === 'loan'
}

/** Compact account list with balances, like Mint's sidebar. */
export function AccountsCard({ hidden }: { hidden: boolean }) {
  const { data: accounts = [], isLoading } = useAccountsWithBalance()
  const rows = useMemo(
    () =>
      accounts
        .filter((a) => a.is_active)
        .sort(
          (a, b) =>
            (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || a.display_order - b.display_order,
        ),
    [accounts],
  )

  return (
    <section className="card-surface p-4">
      <CardHeader title="Accounts" to="/accounts" label="Balances" />
      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No accounts linked yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.slice(0, 8).map((a) => {
            const Icon = TYPE_ICON[a.type] ?? Landmark
            const bal = a.currentBalance
            const signed = bal == null ? null : isLiability(a) ? -Math.abs(bal) : bal
            return (
              <li key={a.id}>
                <Link
                  to={`/accounts/${a.id}`}
                  className="flex items-center gap-3 py-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-container text-primary">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{a.name}</span>
                  <span
                    className={cn(
                      'shrink-0 text-sm font-semibold tabular-nums',
                      signed != null && signed < 0 ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {signed == null ? '—' : hidden ? MASKED : formatCurrency(signed)}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > 8 && <p className="mt-2 text-xs text-muted-foreground">+{rows.length - 8} more</p>}
    </section>
  )
}

function insightView(i: Insight): { icon: LucideIcon; tone: string; text: string } {
  switch (i.kind) {
    case 'category-over-usual':
      return {
        icon: TrendingUp,
        tone: 'bg-warning/15 text-warning',
        text: `${i.category} is at ${formatCurrency(i.spent)}, above your usual ${formatCurrency(i.usual)} a month.`,
      }
    case 'new-merchants':
      return {
        icon: Sparkles,
        tone: 'bg-primary/10 text-primary',
        text:
          i.count === 1
            ? `New place this month: ${i.top} (${formatCurrency(i.total)}).`
            : `${i.count} new places this month, ${formatCurrency(i.total)} in total. Biggest: ${i.top}.`,
      }
    case 'biggest-purchase':
      return {
        icon: Receipt,
        tone: 'bg-surface-container text-muted-foreground',
        text: `Biggest purchase: ${i.merchant}, ${formatCurrency(i.amount)} on ${formatShortDate(i.date)}.`,
      }
  }
}

/** Plain-language observations for the month vs the 3 months before it. */
export function InsightsCard({ month, current }: { month: Date; current: Transaction[] }) {
  const prevMonths = useMemo(
    () => [1, 2, 3].map((n) => new Date(month.getFullYear(), month.getMonth() - n, 1)),
    [month],
  )
  const prevQueries = useTransactionsMonths(prevMonths)
  const loading = prevQueries.some((q) => q.isLoading)
  const prevData = prevQueries.map((q) => q.data)
  const insights = useMemo(
    () => (loading ? [] : buildInsights(current, prevData.map((d) => d ?? []))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loading, current, ...prevData],
  )

  if (loading) return <Skeleton className="h-28 w-full rounded-xl" />
  if (insights.length === 0) return null

  return (
    <section className="card-surface p-4" aria-label="Insights">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Insights</h2>
      <ul className="space-y-3">
        {insights.map((i, idx) => {
          const v = insightView(i)
          const Icon = v.icon
          return (
            <li key={idx} className="flex items-start gap-3 text-sm">
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', v.tone)}>
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="pt-1.5 text-foreground">{v.text}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
