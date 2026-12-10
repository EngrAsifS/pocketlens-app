// Cash Flow page: tapping a period lists its transactions, and the arrows step by the
// whole selected range (1Y moves a full year).

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import CashflowPage from './CashflowPage'
import { makeTxn } from '@/test/factories'

vi.mock('@/data/hooks', () => ({
  // One spend per month, named after the month so the list can be checked.
  useTransactionsMonths: (months: Date[]) =>
    months.map((m) => {
      const ym = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`
      return {
        data: [makeTxn({ id: ym, amount: 10, merchant_name: `Shop ${ym}`, effective_date: `${ym}-15` })],
        isLoading: false,
        isError: false,
      }
    }),
  useSetCategory: () => ({ mutate: vi.fn() }),
  useAccounts: () => ({ data: [] }),
  useCategories: () => ({ data: [] }),
  useSetHidden: () => ({ mutate: vi.fn() }),
  useSetReimbursement: () => ({ mutate: vi.fn() }),
  useUpsertCategory: () => ({ mutate: vi.fn() }),
  useAccountsWithBalance: () => ({ data: [] }),
  useTransferGroupLegs: () => ({ data: null }),
  useTags: () => ({ data: [] }),
  useToggleTransactionTag: () => ({ mutate: vi.fn() }),
  useUpsertTag: () => ({ mutateAsync: vi.fn() }),
}))

function renderPage(search: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/cashflow${search}`]}>
        <CashflowPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const endInput = () => screen.getByLabelText('Ending') as HTMLInputElement

describe('CashflowPage', () => {
  it('back arrow steps by the whole range (1Y → 12 months)', () => {
    renderPage('?month=2025-06&range=12')
    expect(endInput().value).toBe('2025-06')
    fireEvent.click(screen.getByRole('button', { name: 'Back 1Y' }))
    expect(endInput().value).toBe('2024-06')
    fireEvent.click(screen.getByRole('button', { name: 'Forward 1Y' }))
    expect(endInput().value).toBe('2025-06')
  })

  it('1M range still steps one month', () => {
    renderPage('?month=2025-06&range=1')
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(endInput().value).toBe('2025-05')
  })

  it('tapping a month lists only that month’s transactions', () => {
    renderPage('?month=2025-06&range=3')
    fireEvent.click(screen.getByRole('cell', { name: 'Apr 2025' }))
    const list = screen.getByRole('heading', { name: 'Transactions · Apr 2025' }).closest('section')!
    expect(within(list).getByText('Shop 2025-04')).toBeInTheDocument()
    expect(within(list).queryByText('Shop 2025-05')).toBeNull()
    // Tapping again closes it.
    fireEvent.click(screen.getByRole('cell', { name: 'Apr 2025' }))
    expect(screen.queryByRole('heading', { name: /Transactions ·/ })).toBeNull()
  })

  it('tapping a year lists every month of that year', () => {
    renderPage('?view=yearly&years=2')
    const lastYear = String(new Date().getFullYear() - 1)
    fireEvent.click(screen.getByRole('cell', { name: lastYear }))
    expect(screen.getByText('12 transactions', { exact: false })).toBeInTheDocument()
  })
})
