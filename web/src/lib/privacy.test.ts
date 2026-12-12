import { afterEach, describe, expect, it } from 'vitest'
import { formatCurrency, formatCurrencyRaw } from '@/lib/money'
import { setAmountsHidden } from '@/lib/privacy'

afterEach(() => setAmountsHidden(false))

describe('hide amounts', () => {
  it('masks formatCurrency app-wide but never formatCurrencyRaw', () => {
    expect(formatCurrency(12.5)).toBe('$12.50')
    setAmountsHidden(true)
    expect(formatCurrency(12.5)).toBe('$••••')
    expect(formatCurrencyRaw(12.5)).toBe('$12.50')
  })
})
