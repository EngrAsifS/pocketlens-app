// Cash Flow — cash in, cash out and net per period. Monthly view: any month, with a 1 / 2 /
// 3 / 4 / 5 / 6 / 12 / 24 month range ending at it. Yearly view: calendar-year totals for the
// last 2 / 3 / 5 / 10 years (current year to date). Custom view: any from / to dates.
// Every view can be narrowed to one or several accounts, and can count transfers as real
// cash movement (useful for a single account's in / out). Bar or line chart, plus a table
// per period. Opened from the dashboard's "Monthly Net Cashflow" card.
// Numbers use the dashboard's income / net-spend rules (lib/cashflow.ts).
// Tap a bar / point (or a table row) to list that month's or year's transactions below.
// In monthly view the arrows move by the whole selected range (1Y steps a year).

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronLeft, ChevronRight, Wallet, X } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CategoryPickerDialog } from '@/components/finance/CategoryPickerDialog'
import { useAccounts, useSetCategory, useTransactionsMonths } from '@/data/hooks'
import { TransactionList } from '@/features/transactions/TransactionList'
import {
  dayParam,
  filterCashflowTxns,
  groupByYear,
  monthParam,
  monthsBetween,
  monthsEnding,
  monthsForYears,
  parseDayParam,
  parseMonthParam,
  periodTotals,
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
import { isAmountsHidden } from '@/lib/privacy'
import { cn } from '@/lib/utils'
import type { Transaction, UUID } from '@/types/domain'

type View = 'monthly' | 'yearly' | 'custom'
type ChartType = 'bar' | 'line'

const MONTH_RANGES = [1, 2, 3, 4, 5, 6, 12, 24] as const
const YEAR_RANGES = [2, 3, 5, 10] as const
const VIEWS: { id: View; label: string }[] = [
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
  { id: 'custom', label: 'Custom' },
]
const DAY_LONG = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const MONTH_LONG = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })
const MONTH_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit' })

function rangeLabel(n: number): string {
  if (n === 12) return '1Y'
  if (n === 24) return '2Y'
  return `${n}M`
}

function axisMoney(v: unknown): string {
  if (isAmountsHidden()) return ''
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

  const viewParam = params.get('view')
  const view: View = viewParam === 'yearly' || viewParam === 'custom' ? viewParam : 'monthly'
  // Custom range: inclusive from / to days (default: start of the month two months back → today).
  const todayStr = dayParam(today)
  const defaultFrom = dayParam(new Date(today.getFullYear(), today.getMonth() - 2, 1))
  let fromDay = parseDayParam(params.get('from')) ?? defaultFrom
  let toDay = parseDayParam(params.get('to')) ?? todayStr
  if (toDay > todayStr) toDay = todayStr
  if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay]
  // Account filter (comma-separated ids; empty = all) and the transfers switch.
  const accountParam = params.get('accounts') ?? ''
  const accountIds = useMemo(
    () => new Set(accountParam.split(',').filter(Boolean)),
    [accountParam],
  )
  const includeTransfers = params.get('transfers') === '1'
  const endParam = parseMonthParam(params.get('month'))
  const endMonth = endParam && endParam <= thisMonth ? endParam : thisMonth
  const monthRange = MONTH_RANGES.find((n) => String(n) === params.get('range')) ?? 6
  const yearRange = YEAR_RANGES.find((n) => String(n) === params.get('years')) ?? 2
  const [chartType, setChartType] = useState<ChartType>('bar')

  function update(patch: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === '') next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  const isLatest = endMonth.getTime() === thisMonth.getTime()
  // Arrows move by the whole selected range: 1M steps a month, 6M six months, 1Y a year.
  function stepMonth(delta: number) {
    const d = new Date(endMonth.getFullYear(), endMonth.getMonth() + delta, 1)
    update({ month: monthParam(d > thisMonth ? thisMonth : d) })
  }

  const months = useMemo(
    () =>
      view === 'monthly'
        ? monthsEnding(endMonth, monthRange)
        : view === 'yearly'
          ? monthsForYears(today, yearRange)
          : monthsBetween(new Date(`${fromDay}T00:00:00`), new Date(`${toDay}T00:00:00`)),
    // endMonth is rebuilt each render; key on its timestamp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, endMonth.getTime(), monthRange, yearRange, today, fromDay, toDay],
  )
  // Excluded rows are fetched too: they're needed when transfers count, and listing them
  // (marked Transfer / Excluded) lets you re-include one from here.
  const queries = useTransactionsMonths(months, { includeExcluded: true })
  const isLoading = queries.some((q) => q.isLoading)
  const failed = queries.find((q) => q.isError)

  const filter = useMemo(
    () => ({
      accountIds,
      from: view === 'custom' ? fromDay : null,
      to: view === 'custom' ? toDay : null,
    }),
    [accountIds, view, fromDay, toDay],
  )
  const monthTxns = months.map((_, i) => filterCashflowTxns(queries[i]?.data ?? [], filter))
  const monthRows: MonthCashflow[] = months.map((month, i) => ({
    month,
    ...periodTotals(monthTxns[i], includeTransfers),
  }))

  const rows: (CashflowTotals & { key: string; label: string; full: string })[] =
    view !== 'yearly'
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
      if (k === selectedRow.key || k.slice(0, 4) === selectedRow.key) selectedTxns.push(...monthTxns[i])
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
  const selectedAccounts = accountsList.filter((a) => accountIds.has(a.id))
  const accountsLabel =
    selectedAccounts.length === 0
      ? 'All accounts'
      : selectedAccounts.length === 1
        ? selectedAccounts[0].name
        : `${selectedAccounts.length} accounts`
  function toggleAccount(id: UUID, on: boolean) {
    const next = new Set(accountIds)
    if (on) next.add(id)
    else next.delete(id)
    update({ accounts: [...next].join(',') })
  }
  const [pickTxn, setPickTxn] = useState<Transaction | null>(null)
  const setCategory = useSetCategory()

  const periodText =
    view === 'monthly'
      ? monthRange === 1
        ? MONTH_LONG.format(endMonth)
        : `${MONTH_LONG.format(months[0])} – ${MONTH_LONG.format(endMonth)}`
      : view === 'yearly'
        ? `${months[0].getFullYear()} – ${today.getFullYear()} (to date)`
        : `${DAY_LONG.format(new Date(`${fromDay}T00:00:00`))} – ${DAY_LONG.format(new Date(`${toDay}T00:00:00`))}`

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Cash flow</h1>
        <p className="text-sm text-muted-foreground">
          Cash in minus cash out, for any period and any accounts. Positive means more came in
          than went out.
        </p>
      </div>

      {/* View + range controls */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => update({ view: v.id })} className={chip(view === v.id)}>
                {v.label}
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

        {/* Accounts + transfers */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Accounts: ${accountsLabel}`}
                className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden />
                <span className="max-w-[14rem] truncate">{accountsLabel}</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
              <DropdownMenuItem onSelect={() => update({ accounts: '' })}>All accounts</DropdownMenuItem>
              <DropdownMenuSeparator />
              {accountsList.map((a) => (
                <DropdownMenuCheckboxItem
                  key={a.id}
                  checked={accountIds.has(a.id)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(v) => toggleAccount(a.id, v === true)}
                >
                  {a.name}
                  {a.mask ? <span className="ml-1 text-muted-foreground">··{a.mask}</span> : null}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch
              checked={includeTransfers}
              onCheckedChange={(on) => update({ transfers: on ? '1' : '' })}
              aria-label="Count transfers"
            />
            Count transfers
          </label>
        </div>

        {view === 'custom' ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <label className="flex items-center gap-2">
              From
              <input
                type="date"
                value={fromDay}
                max={toDay}
                onChange={(e) => e.target.value && update({ view: 'custom', from: e.target.value })}
                className="rounded-md border border-border bg-card px-2 py-1 text-foreground"
              />
            </label>
            <label className="flex items-center gap-2">
              To
              <input
                type="date"
                value={toDay}
                min={fromDay}
                max={todayStr}
                onChange={(e) => e.target.value && update({ view: 'custom', to: e.target.value })}
                className="rounded-md border border-border bg-card px-2 py-1 text-foreground"
              />
            </label>
          </div>
        ) : (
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
        )}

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
              Net cash flow · Cash in {isLoading ? '…' : formatCurrency(total.income)} · Cash out{' '}
              {isLoading ? '…' : formatCurrency(total.spend)}
            </p>
            <p className="text-xs text-muted-foreground">
              {accountsLabel} · {includeTransfers ? 'Transfers counted as cash in / out' : 'Transfers and excluded transactions left out'}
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
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="px-1.5 py-2 sm:px-2 font-medium">{view === 'yearly' ? 'Year' : 'Month'}</th>
                  <th className="px-1.5 py-2 sm:px-2 text-right font-medium">Cash in</th>
                  <th className="px-1.5 py-2 sm:px-2 text-right font-medium">Cash out</th>
                  <th className="px-1.5 py-2 sm:px-2 text-right font-medium">Net</th>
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
                    <td className="whitespace-nowrap px-1.5 py-2 text-foreground sm:px-2">{r.full}</td>
                    <td className="px-1.5 py-2 sm:px-2 text-right tabular-nums">{isLoading ? '…' : formatCurrency(r.income)}</td>
                    <td className="px-1.5 py-2 sm:px-2 text-right tabular-nums">{isLoading ? '…' : formatCurrency(r.spend)}</td>
                    <td className={cn('px-1.5 py-2 sm:px-2 text-right font-semibold tabular-nums', !isLoading && netColor(r.net))}>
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
                Tap a {view === 'yearly' ? 'year' : 'month'} on the chart or table to see its transactions.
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
