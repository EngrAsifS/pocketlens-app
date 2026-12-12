import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { BudgetLeftCard, UpcomingBillsCard } from './DashboardWidgets'
import { makeCategory, makeTxn } from '@/test/factories'

function inDays(n: number) {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const food = makeCategory({ id: 'food', name: 'Food' })

vi.mock('@/data/hooks', () => ({
  useBudgetLimits: () => ({
    data: [{ id: 'b1', category_id: 'food', effective_month: '2020-01-01', monthly_limit: 500 }],
    isLoading: false,
  }),
  useSpendByCategory: () => ({ data: [{ category: food, total: 200 }], isLoading: false }),
  useAccountsWithBalance: () => ({ data: [], isLoading: false }),
  useRecurringSeries: () => ({
    data: [
      { merchantKey: 'netflix', displayName: 'Netflix', avgAmount: 17, status: 'confirmed', nextExpected: inDays(3), occurrences: [makeTxn({ amount: 17 })] },
      { merchantKey: 'savings', displayName: 'To savings', avgAmount: 500, status: 'confirmed', nextExpected: inDays(2), occurrences: [makeTxn({ amount: 500, transfer_group_id: 'g1' })] },
      { merchantKey: 'pay', displayName: 'Payroll', avgAmount: -3000, status: 'confirmed', nextExpected: inDays(1), occurrences: [makeTxn({ amount: -3000 })] },
      { merchantKey: 'gym', displayName: 'Gym', avgAmount: 40, status: 'ignored', nextExpected: inDays(1), occurrences: [makeTxn({ amount: 40 })] },
      { merchantKey: 'far', displayName: 'Insurance', avgAmount: 90, status: 'confirmed', nextExpected: inDays(40), occurrences: [makeTxn({ amount: 90 })] },
    ],
    isLoading: false,
  }),
}))

describe('BudgetLeftCard', () => {
  it('shows money left across budgeted categories', () => {
    render(<MemoryRouter><BudgetLeftCard month={new Date()} hidden={false} /></MemoryRouter>)
    expect(screen.getByText('Left to spend')).toBeInTheDocument()
    expect(screen.getByText('$300.00')).toBeInTheDocument()
  })
})

describe('UpcomingBillsCard', () => {
  it('lists only upcoming spend bills, not transfers, income, ignored or far-off ones', () => {
    render(<MemoryRouter><UpcomingBillsCard hidden={false} /></MemoryRouter>)
    expect(screen.getByText('Netflix')).toBeInTheDocument()
    expect(screen.getByText('In 3 days')).toBeInTheDocument()
    for (const name of ['To savings', 'Payroll', 'Gym', 'Insurance']) {
      expect(screen.queryByText(name)).not.toBeInTheDocument()
    }
  })
})
