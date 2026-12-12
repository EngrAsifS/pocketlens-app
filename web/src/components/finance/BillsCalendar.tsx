// Bills calendar + projected cash balance for the Recurring page (Mint / Rocket Money
// style). Both are projections from detected recurring series, not scheduled payments.

import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { useAccountsWithBalance, useRecurringIncome } from '@/data/hooks'
import type { RecurringSeriesCard } from '@/data/recurring'
import { parseLocalDate, toISODate } from '@/lib/dates'
import { formatCurrency } from '@/lib/money'
import { projectOccurrences, type RecurringSeries } from '@/lib/recurring'
import { cn } from '@/lib/utils'
import { isTransfer } from '@/types/domain'

const MONTH_FMT = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
const DAY_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Spend series that count as bills: not ignored/removed, not transfers to your own accounts. */
function billSeries(series: RecurringSeriesCard[]): RecurringSeriesCard[] {
  return series.filter((s) => {
    const last = s.occurrences[s.occurrences.length - 1]
    return s.status !== 'ignored' && s.status !== 'removed' && s.avgAmount > 0 && !(last && isTransfer(last))
  })
}

function todayISO() {
  return toISODate(new Date())
}

export function BillsCalendar({ series }: { series: RecurringSeriesCard[] }) {
  const bills = useMemo(() => billSeries(series), [series])
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [selected, setSelected] = useState<string | null>(null)

  const first = toISODate(month)
  const last = toISODate(new Date(month.getFullYear(), month.getMonth() + 1, 0))
  const today = todayISO()
  // Overdue bills (expected but not seen) show on their expected day in this month.
  const occ = useMemo(() => projectOccurrences(bills, first, last, 31), [bills, first, last])
  const byDay = useMemo(() => {
    const m = new Map<string, RecurringSeries[]>()
    for (const o of occ) {
      if (!m.has(o.date)) m.set(o.date, [])
      m.get(o.date)!.push(o.series)
    }
    return m
  }, [occ])
  const monthTotal = occ.filter((o) => o.date >= today).reduce((s, o) => s + o.series.avgAmount, 0)

  const lead = month.getDay()
  const daysInMonth = parseLocalDate(last).getDate()
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]

  const list = selected
    ? (byDay.get(selected) ?? []).map((s) => ({ date: selected, series: s }))
    : occ.filter((o) => o.date >= today)

  return (
    <section className="card-surface p-4 sm:p-5" aria-label="Bills calendar">
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => {
            setSelected(null)
            setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
          }}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-primary hover:bg-surface-container-high"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </button>
        <div className="text-center">
          <p className="text-sm font-semibold text-foreground">{MONTH_FMT.format(month)}</p>
          <p className="text-xs text-muted-foreground">
            {monthTotal > 0 ? `${formatCurrency(monthTotal)} still to come` : 'Nothing left to come'}
          </p>
        </div>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => {
            setSelected(null)
            setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
          }}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-primary hover:bg-surface-container-high"
        >
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className="pb-1 text-[0.65rem] font-semibold text-muted-foreground">
            {w}
          </span>
        ))}
        {cells.map((day, i) => {
          if (day == null) return <span key={`e${i}`} />
          const iso = toISODate(new Date(month.getFullYear(), month.getMonth(), day))
          const due = byDay.get(iso)
          const total = due?.reduce((s, x) => s + x.avgAmount, 0) ?? 0
          const isSel = selected === iso
          return (
            <button
              key={iso}
              type="button"
              disabled={!due}
              onClick={() => setSelected(isSel ? null : iso)}
              aria-label={due ? `${DAY_FMT.format(parseLocalDate(iso))}: ${due.length} due` : undefined}
              className={cn(
                'flex aspect-square flex-col items-center justify-center rounded-lg text-xs sm:aspect-auto sm:h-12',
                iso === today && 'ring-1 ring-primary',
                due ? 'bg-primary/10 font-semibold text-foreground hover:bg-primary/20' : 'text-muted-foreground',
                isSel && 'bg-primary text-primary-foreground hover:bg-primary',
                iso < today && !isSel && 'opacity-50',
              )}
            >
              <span>{day}</span>
              {due && (
                <span className="hidden text-[0.6rem] font-medium leading-tight sm:block">
                  {formatCurrency(Math.round(total))}
                </span>
              )}
              {due && <span className="mt-0.5 h-1 w-1 rounded-full bg-current sm:hidden" aria-hidden />}
            </button>
          )
        })}
      </div>

      <div className="mt-4">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {selected ? DAY_FMT.format(parseLocalDate(selected)) : 'Coming up this month'}
        </p>
        {list.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No bills expected.</p>
        ) : (
          <ul className="divide-y divide-border">
            {list.map(({ date, series: s }) => (
              <li key={`${s.merchantKey}-${date}`} className="flex items-center gap-3 py-2 text-sm">
                <span className="w-14 shrink-0 text-xs text-muted-foreground">
                  {DAY_FMT.format(parseLocalDate(date)).split(', ')[1]}
                </span>
                <span className="min-w-0 flex-1 truncate text-foreground">{s.displayName}</span>
                <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(s.avgAmount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

/** Cash (chequing/savings) today, minus bills, plus recurring income over the next 30 days. */
export function ProjectedBalanceCard({ series }: { series: RecurringSeriesCard[] }) {
  const { data: accounts = [], isLoading: accLoading } = useAccountsWithBalance()
  const { data: income = [], isLoading: incLoading } = useRecurringIncome()
  const bills = useMemo(() => billSeries(series), [series])

  const p = useMemo(() => {
    const cash = accounts
      .filter((a) => a.is_active && a.type === 'depository')
      .reduce((s, a) => s + (a.currentBalance ?? 0), 0)
    const from = todayISO()
    const end = new Date()
    end.setDate(end.getDate() + 30)
    const to = toISODate(end)
    const out = projectOccurrences(bills, from, to)
    const inc = projectOccurrences(income, from, to)
    const events = [
      ...out.map((o) => ({ date: o.date, delta: -o.series.avgAmount })),
      ...inc.map((o) => ({ date: o.date, delta: o.series.avgAmount })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.delta - b.delta)
    let running = cash
    let low = { amount: cash, date: from }
    for (const e of events) {
      running += e.delta
      if (running < low.amount) low = { amount: running, date: e.date }
    }
    return {
      cash,
      billsTotal: out.reduce((s, o) => s + o.series.avgAmount, 0),
      incomeTotal: inc.reduce((s, o) => s + o.series.avgAmount, 0),
      end: running,
      low,
    }
  }, [accounts, income, bills])

  if (accLoading || incLoading) return <Skeleton className="h-32 w-full rounded-xl" />

  return (
    <section className="card-surface p-4 sm:p-5" aria-label="Projected cash balance">
      <p className="eyebrow">Projected cash in 30 days</p>
      <p className={cn('mt-1 text-3xl font-bold tabular-nums', p.end < 0 ? 'text-destructive' : 'text-foreground')}>
        {formatCurrency(p.end)}
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div>
          <p className="text-muted-foreground">Cash today</p>
          <p className="font-semibold tabular-nums text-foreground">{formatCurrency(p.cash)}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Bills</p>
          <p className="font-semibold tabular-nums text-foreground">−{formatCurrency(p.billsTotal)}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Recurring income</p>
          <p className="font-semibold tabular-nums text-money-income">+{formatCurrency(p.incomeTotal)}</p>
        </div>
      </div>
      {p.low.amount < p.cash && (
        <p className={cn('mt-3 text-xs', p.low.amount < 0 ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
          Lowest point: {formatCurrency(p.low.amount)} around {DAY_FMT.format(parseLocalDate(p.low.date))}
        </p>
      )}
      <p className="mt-2 text-[0.7rem] text-muted-foreground">
        Chequing and savings balances, minus detected bills, plus detected paycheques. Everyday
        spending isn't included.
      </p>
    </section>
  )
}
