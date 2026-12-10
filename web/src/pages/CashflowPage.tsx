// Cash Flow — net cash flow history. Monthly view: any month, with a 1 / 2 / 3 / 4 / 5 /
// 6 / 12 / 24 month range ending at it. Yearly view: calendar-year totals for the last
// 2 / 3 / 5 years (current year to date). Bar or line chart, plus a table of income,
// spending and net per period. Opened from the dashboard's "Monthly Net Cashflow" card.
// Numbers use the dashboard's income / net-spend rules (lib/cashflow.ts).
// Tap a bar / point (or a table row) to list that month's or year's transactions below.
// In monthly view the arrows move by the whole selected range (1Y steps a year).

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ErrorState } from '@/components/ErrorState'
import { Skeleton } from '@/components/ui/skeleton'
import { CategoryPickerDialog } from '@/components/finance/CategoryPickerDialog'
import { useAccounts, useSetCategory, useTransactionsMonths } from '@/data/hooks'
import { TransactionList } from '@/features/transactions/TransactionList'
import {
  groupByYear,
  monthParam,
  monthTotals,
  monthsEnding,
  monthsForYears,
  parseMonthParam,
  sumTotals,
  type CashflowTotals,
  type MonthCashflow,
} from '@/lib/cashflow'
import {
  chartTooltipItemStyle,
  chartTooltipLabelStyle,
  chartTooltipStyle,
} from '@/lib/chartTooltip'
import { formatCurrency } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { Transaction, UUID } from '@/types/domain'

type View = 'monthly' | 'yearly'
type ChartType = 'bar' | 'line'

const MONTH_RANGES = [1, 2, 3, 4, 5, 6, 12, 24] as const
const YEAR_RANGES = [2, 3, 5] as const

const MONTH_LONG = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })
const MONTH_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit' })

function rangeLabel(n: number): string {
  if (n === 12) return '1Y'
  if (n === 24) return '2Y'
  return `${n}M`
}

function axisMoney(v: unknown): string {
  const n = Number(v)
  const s = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })
  return n < 0 ? `−$${s}` : `$${s}`
}

const netColor = (n: number) => (n >= 0 ? 'text-money-income' : 'text-destructive')

function chip(active: boolean) {
  return cn(
    'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
    active
      ? 'border-transparent bg-primary text-primary-foreground'
      : 'border-border bg-card text-muted-foreground hover:bg-surface-container',
  )
}

export default function CashflowPage() {
  const [params, setParams] = useSearchParams()
  const today = useMemo(() => new Date(), [])
  const thisMonth = useMemo(() => new Date(today.getFullYear(), today.getMonth(), 1), [today])

  const view: View = params.get('view') === 'yearly' ? 'yearly' : 'monthly'
  const endParam = parseMonthParam(params.get('month'))
  const endMonth = endParam && endParam <= thisMonth ? endParam : thisMonth
  const monthRange = MONTH_RANGES.find((n) => String(n) === params.get('range')) ?? 6
  const yearRange = YEAR_RANGES.find((n) => String(n) === params.get('years')) ?? 2
  const [chartType, setChartType] = useState<ChartType>('bar')

  function update(patch: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) next.set(k, v)
    setParams(next, { replace: true })
  }

  const isLatest = endMonth.getTime() === thisMonth.getTime()
  // Arrows move by the whole selected range: 1M steps a month, 6M six months, 1Y a year.
  function stepMonth(delta: number) {
    const d = new Date(endMonth.getFullYear(), endMonth.getMonth() + delta, 1)
    update({ month: monthParam(d > thisMonth ? thisMonth : d) })
  }

  const months = useMemo(
    () => (view === 'monthly' ? monthsEnding(endMonth, monthRange) : monthsForYears(today, yearRange)),
    // endMonth is rebuilt each render; key on its timestamp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, endMonth.getTime(), monthRange, yearRange, today],
  )
  const queries = useTransactionsMonths(months)
  const isLoading = queries.some((q) => q.isLoading)
  const failed = queries.find((q) => q.isError)

  const monthRows: MonthCashflow[] = months.map((month, i) => ({
    month,
    ...monthTotals(queries[i]?.data ?? []),
  }))

  const rows: (CashflowTotals & { key: string; label: string; full: string })[] =
    view === 'monthly'
      ? monthRows.map((r) => ({
          ...r,
          key: monthParam(r.month),
          label: MONTH_SHORT.format(r.month),
          full: MONTH_LONG.format(r.month),
        }))
      : groupByYear(monthRows).map((y) => ({
          ...y,
          key: String(y.year),
          label: String(y.year),
          full: y.months < 12 ? `${y.year} (to date)` : String(y.year),
        }))
  const total = sumTotals(rows)

  // Tapped period (a "yyyy-MM" month or "yyyy" year key). Cleared when it leaves the chart.
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const selectedRow = rows.find((r) => r.key === selectedKey) ?? null
  // Each month arrives newest-first; walk months newest-first so the list stays in order.
  const selectedTxns: Transaction[] = []
  if (selectedRow) {
    for (let i = months.length - 1; i >= 0; i--) {
      const k = monthParam(months[i])
      if (k === selectedRow.key || k.slice(0, 4) === selectedRow.key) selectedTxns.push(...(queries[i]?.data ?? []))
    }
  }
  const listRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (selectedKey) listRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [selectedKey])
  function selectPeriod(key: string | undefined) {
    if (key) setSelectedKey((cur) => (cur === key ? null : key))
  }

  const { data: accountsList = [] } = useAccounts()
  const accountsById = useMemo(() => new Map(accountsList.map((a) => [a.id, a])), [accountsList])
  const [pickTxn, setPickTxn] = useState<Transaction | null>(null)
  const setCategory = useSetCategory()

  const periodText =
    view === 'monthly'
      ? monthRange === 1
        ? MONTH_LONG.format(endMonth)
        : `${MONTH_LONG.format(months[0])} – ${MONTH_LONG.format(endMonth)}`
      : `${months[0].getFullYear()} – ${today.getFullYear()} (to date)`

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Cash flow</h1>
        <p className="text-sm text-muted-foreground">
          Net cash flow is income minus spending. Positive means you earned more than you spent.
        </p>
      </div>

      {/* View + range controls */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2" role="group" aria-label="View">
            {(['monthly', 'yearly'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => update({ view: v })} className={chip(view === v)}>
                {v === 'monthly' ? 'Monthly' : 'Yearly'}
              </button>
            ))}
          </div>
          <div className="flex gap-2" role="group" aria-label="Chart type">
            {(['bar', 'line'] as const).map((t) => (
              <button key={t} type="button" aria-pressed={chartType === t} onClick={() => setChartType(t)} className={chip(chartType === t)}>
                {t === 'bar' ? 'Bar' : 'Line'}
              </button>
            ))}
          </div>
        </div>

        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Range">
          {view === 'monthly'
            ? MONTH_RANGES.map((n) => (
                <button key={n} type="button" aria-pressed={monthRange === n} onClick={() => update({ range: String(n) })} className={chip(monthRange === n)}>
                  {rangeLabel(n)}
                </button>
              ))
            : YEAR_RANGES.map((n) => (
                <button key={n} type="button" aria-pressed={yearRange === n} onClick={() => update({ years: String(n) })} className={chip(yearRange === n)}>
                  {n} years
                </button>
              ))}
        </div>

        {view === 'monthly' && (
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => stepMonth(-monthRange)}
              aria-label={monthRange === 1 ? 'Previous month' : `Back ${rangeLabel(monthRange)}`}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-primary transition-colors hover:bg-surface-container-high"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Ending
              <input
                type="month"
                value={monthParam(endMonth)}
                max={monthParam(thisMonth)}
                onChange={(e) => {
                  const d = parseMonthParam(e.target.value)
                  if (d) update({ month: monthParam(d > thisMonth ? thisMonth : d) })
                }}
                className="rounded-md border border-border bg-card px-2 py-1 text-foreground"
              />
            </label>
            <button
              type="button"
              onClick={() => stepMonth(monthRange)}
              disabled={isLatest}
              aria-label={monthRange === 1 ? 'Next month' : `Forward ${rangeLabel(monthRange)}`}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full bg-surface-container transition-colors',
                isLatest ? 'cursor-not-allowed text-muted-foreground opacity-40' : 'text-primary hover:bg-surface-container-high',
              )}
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}
      </div>

      {failed ? (
        <ErrorState onRetry={() => queries.forEach((q) => q.isError && void q.refetch())} error={failed.error} />
      ) : (
        <>
          {/* Range summary */}
          <section className="card-surface space-y-1 p-5">
            <p className="eyebrow">{periodText}</p>
            {isLoading ? (
              <Skeleton className="h-10 w-40" />
            ) : (
              <p className={cn('text-3xl font-bold tabular-nums', netColor(total.net))}>{formatCurrency(total.net)}</p>
            )}
            <p className="text-sm text-muted-foreground">
              Net cash flow · Income {isLoading ? '…' : formatCurrency(total.income)} · Spending{' '}
              {isLoading ? '…' : formatCurrency(total.spend)}
            </p>
          </section>

          {/* Chart */}
          <section className="card-surface p-4">
            {isLoading ? (
              <Skeleton className="h-[260px] w-full" />
            ) : (
              <div className="h-[min(40vh,320px)] min-h-[240px] w-full" aria-label="Net cash flow chart" role="img">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    key={`${view}-${chartType}`}
                    data={rows}
                    margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
                    onClick={(state) => {
                      const i = state?.activeTooltipIndex
                      if (typeof i === 'number') selectPeriod(rows[i]?.key)
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tickFormatter={axisMoney}
                    />
                    <Tooltip
                      cursor={{ fill: 'hsl(var(--muted) / 0.4)' }}
                      contentStyle={chartTooltipStyle}
                      itemStyle={chartTooltipItemStyle}
                      labelStyle={chartTooltipLabelStyle}
                      labelFormatter={(_l, payload) => payload?.[0]?.payload?.full ?? ''}
                      formatter={(v) => formatCurrency(Number(v))}
                    />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" />
                    {chartType === 'bar' ? (
                      <Bar dataKey="net" name="Net cash flow" isAnimationActive={false} maxBarSize={48} radius={[4, 4, 4, 4]}>
                        {rows.map((r) => (
                          <Cell
                            key={r.key}
                            fill={r.net >= 0 ? 'hsl(var(--income))' : 'hsl(var(--destructive))'}
                            fillOpacity={selectedKey && selectedKey !== r.key ? 0.45 : 1}
                          />
                        ))}
                      </Bar>
                    ) : (
                      <Line
                        dataKey="net"
                        name="Net cash flow"
                        isAnimationActive={false}
                        type="monotone"
                        stroke="hsl(var(--brand))"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: 'hsl(var(--brand))' }}
                        activeDot={{ r: 5 }}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Table */}
          <section className="card-surface overflow-x-auto p-2 sm:p-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">{view === 'monthly' ? 'Month' : 'Year'}</th>
                  <th className="px-2 py-2 text-right font-medium">Income</th>
                  <th className="px-2 py-2 text-right font-medium">Spending</th>
                  <th className="px-2 py-2 text-right font-medium">Net</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr
                    key={r.key}
                    onClick={() => selectPeriod(r.key)}
                    aria-selected={selectedKey === r.key}
                    className={cn(
                      'cursor-pointer border-t border-border transition-colors hover:bg-surface-container',
                      selectedKey === r.key && 'bg-surface-container',
                    )}
                  >
                    <td className="px-2 py-2 text-foreground">{r.full}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{isLoading ? '…' : formatCurrency(r.income)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{isLoading ? '…' : formatCurrency(r.spend)}</td>
                    <td className={cn('px-2 py-2 text-right font-semibold tabular-nums', !isLoading && netColor(r.net))}>
                      {isLoading ? '…' : formatCurrency(r.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Transactions for the tapped period */}
          {selectedRow ? (
            <section ref={listRef} className="scroll-mt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">Transactions · {selectedRow.full}</h2>
                  <p className="text-sm text-muted-foreground">
                    {selectedTxns.length} transaction{selectedTxns.length === 1 ? '' : 's'} · Net{' '}
                    <span className={netColor(selectedRow.net)}>{formatCurrency(selectedRow.net)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedKey(null)}
                  aria-label="Close transactions"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-primary transition-colors hover:bg-surface-container-high"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              {selectedTxns.length === 0 ? (
                <p className="card-surface p-5 text-sm text-muted-foreground">No transactions in this period.</p>
              ) : (
                <TransactionList transactions={selectedTxns} accounts={accountsById} onSelect={setPickTxn} />
              )}
            </section>
          ) : (
            !isLoading && (
              <p className="text-center text-sm text-muted-foreground">
                Tap a {view === 'monthly' ? 'month' : 'year'} on the chart or table to see its transactions.
              </p>
            )
          )}
        </>
      )}

      <CategoryPickerDialog
        txn={pickTxn}
        open={pickTxn != null}
        onOpenChange={(o) => !o && setPickTxn(null)}
        onPick={(cid: UUID | null) => {
          if (pickTxn) setCategory.mutate({ txn: pickTxn, categoryId: cid })
          setPickTxn(null)
        }}
      />
    </div>
  )
}
