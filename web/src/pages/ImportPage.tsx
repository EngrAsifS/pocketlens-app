// Import CSV — load a bank, credit card or investment statement into any account, as far
// back as the file goes. Pick an existing account (linked or not) or create a manual one,
// choose the file, map its columns, preview, import. Parsing happens in the browser
// (lib/csv + lib/csvImport); rows are inserted straight into Supabase with deterministic ids,
// so importing the same file twice adds nothing. For accounts that already have history the
// import, by default, only adds rows older than the oldest existing transaction, so a
// statement overlapping synced data can't double-count.

import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FileUp, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  useAccounts,
  useAutoCategorizeUncategorized,
  useCreateManualAccount,
  useEarliestTransactionDate,
  useImportTransactions,
} from '@/data/hooks'
import { parseCsv, type ParsedCsv } from '@/lib/csv'
import { guessMapping, looksHeaderless, planImport, withoutHeader, type AmountMode } from '@/lib/csvImport'
import { formatCurrency } from '@/lib/money'
import type { UUID } from '@/types/domain'

const NEW = '__new__'

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
/** "Jan 15, 2018" for a yyyy-MM-dd string (with the year: imports span years). */
const fmtDay = (d: string) => DAY.format(new Date(`${d}T00:00:00`))

const ACCOUNT_KINDS = [
  { id: 'chequing', label: 'Chequing', type: 'depository', subtype: 'checking' },
  { id: 'savings', label: 'Savings', type: 'depository', subtype: 'savings' },
  { id: 'credit', label: 'Credit card', type: 'credit', subtype: 'credit card' },
  { id: 'investment', label: 'Investment', type: 'investment', subtype: 'brokerage' },
  { id: 'loan', label: 'Loan / line of credit', type: 'loan', subtype: null },
] as const

const AMOUNT_MODES: { id: AmountMode; label: string }[] = [
  { id: 'signed-negative-out', label: 'One column, negative = money out' },
  { id: 'signed-positive-out', label: 'One column, positive = money out' },
  { id: 'debit-credit', label: 'Separate money out / money in columns' },
]

const field =
  'w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

function ColumnSelect({
  label,
  headers,
  value,
  onChange,
  optional,
}: {
  label: string
  headers: string[]
  value: number
  onChange: (i: number) => void
  optional?: boolean
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <select className={field} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {optional && <option value={-1}>(none)</option>}
        {!optional && value < 0 && <option value={-1}>Choose a column…</option>}
        {headers.map((h, i) => (
          <option key={i} value={i}>
            {h || `Column ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  )
}

export default function ImportPage() {
  const [params] = useSearchParams()
  const { data: accounts = [] } = useAccounts()
  const createAccount = useCreateManualAccount()
  const importTxns = useImportTransactions()
  const autoCategorize = useAutoCategorizeUncategorized()

  // ── 1. Account ──
  const [accountId, setAccountId] = useState<string>(params.get('account') ?? '')
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<(typeof ACCOUNT_KINDS)[number]['id']>('chequing')
  const [newBalance, setNewBalance] = useState('')
  const isNew = accountId === NEW
  const existingId = accountId && !isNew ? (accountId as UUID) : null
  const { data: earliest } = useEarliestTransactionDate(existingId)
  const [onlyOlder, setOnlyOlder] = useState(true)

  // ── 2. File ──
  const [fileName, setFileName] = useState('')
  const [raw, setRaw] = useState<ParsedCsv | null>(null)
  const [hasHeader, setHasHeader] = useState(true)
  const parsed = useMemo(() => (raw ? (hasHeader ? raw : withoutHeader(raw)) : null), [raw, hasHeader])

  // ── 3. Mapping ──
  const [dateCol, setDateCol] = useState(-1)
  const [descCol, setDescCol] = useState(-1)
  const [amountMode, setAmountMode] = useState<AmountMode>('signed-negative-out')
  const [amountCol, setAmountCol] = useState(-1)
  const [debitCol, setDebitCol] = useState(-1)
  const [creditCol, setCreditCol] = useState(-1)
  const [dayFirst, setDayFirst] = useState(false)
  const [runAutoCategorize, setRunAutoCategorize] = useState(true)
  const [result, setResult] = useState<{ inserted: number; duplicates: number } | null>(null)

  /** Pick sensible default columns for a freshly parsed file. */
  function applyGuesses(p: ParsedCsv, named: boolean) {
    const g = guessMapping(p, named)
    setDateCol(g.dateCol)
    setDescCol(g.descCol)
    setAmountMode(g.amountMode)
    setAmountCol(g.amountCol)
    setDebitCol(g.debitCol)
    setCreditCol(g.creditCol)
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setResult(null)
    const text = await file.text()
    const p = parseCsv(text)
    const headerless = looksHeaderless(p)
    setFileName(file.name)
    setRaw(p)
    setHasHeader(!headerless)
    applyGuesses(headerless ? withoutHeader(p) : p, !headerless)
  }

  function toggleHeader(on: boolean) {
    setHasHeader(on)
    if (raw) applyGuesses(on ? raw : withoutHeader(raw), on)
  }

  const before = existingId && earliest && onlyOlder ? earliest : null
  const plan = useMemo(
    () =>
      parsed && dateCol >= 0
        ? planImport(parsed, { dateCol, descCol, amountMode, amountCol, debitCol, creditCol, dayFirst, before })
        : null,
    [parsed, dateCol, descCol, amountMode, amountCol, debitCol, creditCol, dayFirst, before],
  )

  const accountReady = isNew ? newName.trim().length > 0 : existingId != null
  const busy = createAccount.isPending || importTxns.isPending
  const canImport = accountReady && plan != null && plan.rows.length > 0 && !busy

  async function doImport() {
    if (!plan || !canImport) return
    try {
      let targetId = existingId
      if (isNew) {
        const kind = ACCOUNT_KINDS.find((k) => k.id === newKind)!
        const bal = newBalance.trim() === '' ? null : Number(newBalance.replace(/[$,\s]/g, ''))
        const acct = await createAccount.mutateAsync({
          name: newName.trim(),
          type: kind.type,
          subtype: kind.subtype,
          currency: 'CAD',
          balance: bal != null && Number.isFinite(bal) ? bal : null,
        })
        targetId = acct.id
        setAccountId(acct.id)
      }
      const res = await importTxns.mutateAsync({ accountId: targetId!, rows: plan.rows })
      setResult(res)
      toast.success(`Imported ${res.inserted} transaction${res.inserted === 1 ? '' : 's'}`)
      if (runAutoCategorize && res.inserted > 0) autoCategorize.mutate()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Import failed')
    }
  }

  const headers = parsed?.headers ?? []
  const previewRows = plan?.rows.slice(0, 8) ?? []

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Import CSV</h1>
        <p className="text-sm text-muted-foreground">
          Add history from a bank, credit card or investment statement, as far back as the file
          goes. Re-importing the same file never adds duplicates.
        </p>
      </div>

      {/* 1. Account */}
      <section className="card-surface space-y-3 p-5">
        <h2 className="text-base font-semibold text-foreground">1. Account</h2>
        <select
          aria-label="Account"
          className={field}
          value={accountId}
          onChange={(e) => {
            setAccountId(e.target.value)
            setResult(null)
          }}
        >
          <option value="">Choose an account…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.mask ? ` ··${a.mask}` : ''}
              {a.plaid_item_id ? '' : ' (manual)'}
            </option>
          ))}
          <option value={NEW}>+ New account (not linked to a bank)</option>
        </select>

        {isNew && (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1 text-sm sm:col-span-1">
              <span className="text-muted-foreground">Name</span>
              <input
                className={field}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Old TD Visa"
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">Type</span>
              <select className={field} value={newKind} onChange={(e) => setNewKind(e.target.value as typeof newKind)}>
                {ACCOUNT_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">Current balance (optional)</span>
              <input
                className={field}
                inputMode="decimal"
                value={newBalance}
                onChange={(e) => setNewBalance(e.target.value)}
                placeholder="0.00"
              />
            </label>
          </div>
        )}

        {existingId && earliest && (
          <label className="flex items-start gap-3 rounded-lg bg-surface-container-low px-3 py-2.5">
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-medium text-foreground">
                Only add rows before {fmtDay(earliest)}
              </span>
              <span className="block text-xs text-muted-foreground">
                This account already has transactions from {fmtDay(earliest)} on. Keeps
                the import from duplicating them.
              </span>
            </span>
            <Switch checked={onlyOlder} onCheckedChange={setOnlyOlder} aria-label="Only add older rows" />
          </label>
        )}
      </section>

      {/* 2. File */}
      <section className="card-surface space-y-3 p-5">
        <h2 className="text-base font-semibold text-foreground">2. File</h2>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-outline-variant px-4 py-6 text-sm text-muted-foreground transition-colors hover:bg-surface-container">
          <FileUp className="h-5 w-5" aria-hidden />
          {fileName || 'Choose a .csv file'}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </label>
        {raw && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={hasHeader} onCheckedChange={toggleHeader} aria-label="First row is column names" />
            First row is column names
          </label>
        )}
      </section>

      {/* 3. Columns */}
      {parsed && (
        <section className="card-surface space-y-3 p-5">
          <h2 className="text-base font-semibold text-foreground">3. Columns</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <ColumnSelect label="Date" headers={headers} value={dateCol} onChange={setDateCol} />
            <ColumnSelect label="Description" headers={headers} value={descCol} onChange={setDescCol} />
          </div>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Amounts</span>
            <select className={field} value={amountMode} onChange={(e) => setAmountMode(e.target.value as AmountMode)}>
              {AMOUNT_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {amountMode === 'debit-credit' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <ColumnSelect label="Money out (debit)" headers={headers} value={debitCol} onChange={setDebitCol} optional />
              <ColumnSelect label="Money in (credit)" headers={headers} value={creditCol} onChange={setCreditCol} optional />
            </div>
          ) : (
            <ColumnSelect label="Amount" headers={headers} value={amountCol} onChange={setAmountCol} />
          )}
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={dayFirst} onCheckedChange={setDayFirst} aria-label="Dates are day first" />
            Dates are day first (DD/MM/YYYY)
          </label>
        </section>
      )}

      {/* 4. Preview + import */}
      {plan && (
        <section className="card-surface space-y-3 p-5">
          <h2 className="text-base font-semibold text-foreground">4. Preview</h2>
          <p className="text-sm text-muted-foreground">
            {plan.rows.length} transaction{plan.rows.length === 1 ? '' : 's'} to import
            {plan.first && plan.last ? ` · ${fmtDay(plan.first)} – ${fmtDay(plan.last)}` : ''}
            {plan.overlapping > 0 ? ` · ${plan.overlapping} skipped (already covered)` : ''}
            {plan.invalid > 0 ? ` · ${plan.invalid} unreadable row${plan.invalid === 1 ? '' : 's'} skipped` : ''}
          </p>
          {previewRows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="px-2 py-1.5 font-medium">Date</th>
                    <th className="px-2 py-1.5 font-medium">Description</th>
                    <th className="px-2 py-1.5 text-right font-medium">In / out</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="whitespace-nowrap px-2 py-1.5">{r.date}</td>
                      <td className="max-w-[16rem] truncate px-2 py-1.5">{r.merchant || '—'}</td>
                      <td
                        className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${r.amount < 0 ? 'text-money-income' : 'text-foreground'}`}
                      >
                        {r.amount < 0 ? '+' : '−'}
                        {formatCurrency(Math.abs(r.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {plan.rows.length > previewRows.length && (
                <p className="px-2 pt-1 text-xs text-muted-foreground">
                  …and {plan.rows.length - previewRows.length} more
                </p>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Check the signs: money in shows with +, money out with −. If they're flipped, change
            &ldquo;Amounts&rdquo; above.
          </p>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={runAutoCategorize} onCheckedChange={setRunAutoCategorize} aria-label="Auto-categorize after import" />
            Auto-categorize after import
          </label>
          <Button onClick={() => void doImport()} disabled={!canImport} className="gap-2 rounded-full">
            <Upload className="h-4 w-4" aria-hidden />
            {busy ? 'Importing…' : `Import ${plan.rows.length} transaction${plan.rows.length === 1 ? '' : 's'}`}
          </Button>
          {!accountReady && <p className="text-xs text-muted-foreground">Choose or name an account first.</p>}
          {result && (
            <p className="text-sm text-foreground">
              Added {result.inserted}
              {result.duplicates > 0 ? `, ${result.duplicates} already imported` : ''}.{' '}
              {existingId || accountId ? (
                <Link className="font-medium text-primary hover:underline" to={`/accounts/${accountId}`}>
                  View account
                </Link>
              ) : null}
            </p>
          )}
        </section>
      )}
    </div>
  )
}
