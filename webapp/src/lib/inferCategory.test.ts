import { describe, expect, it } from 'vitest'
import { inferDisplayCategory, type CategoryHistoryTx } from './inferCategory'

const names = new Set(['Groceries', 'Shopping', 'Subscriptions', 'Other Income', 'Miscellaneous', 'Debt Payment', 'Transfer'])

describe('display-time category inference', () => {
  it('copies the household category for the same payee and amount', () => {
    const history: CategoryHistoryTx[] = [
      { payee: 'Amazon', amountCents: -5841, category: 'Shopping' },
      { payee: 'AMAZON.COM', amountCents: -5841, category: 'Shopping' },
      { payee: 'Amazon', amountCents: -1495, category: 'Entertainment' },
    ]
    expect(inferDisplayCategory('Amazon', -5841, history, names)).toBe('Shopping')
    expect(inferDisplayCategory('Amazon', -1495, history, names)).toBe('Entertainment')
  })

  it('falls back to the payee when the amount is new', () => {
    const history: CategoryHistoryTx[] = [
      { payee: 'Interest Paid', amountCents: 1546, category: 'Other Income' },
    ]
    expect(inferDisplayCategory('Interest Paid', 20, history, names)).toBe('Other Income')
  })

  it('labels recurring rent deposits as Rental Income without writing a stored category', () => {
    expect(inferDisplayCategory('MOVE SALES INC Rent-cr', 280_000, [], names)).toBe('Rental Income')
  })

  it('uses household rules for repeating fees, subscriptions, and loan payments', () => {
    expect(inferDisplayCategory('PAPER STATEMENT FEE', -200, [], names)).toBe('Miscellaneous')
    expect(inferDisplayCategory('LegalZoom', -999, [], names)).toBe('Subscriptions')
    expect(inferDisplayCategory('The Home Depot', -5436, [], names)).toBe('Shopping')
    expect(inferDisplayCategory('Goodleap 125 AGNT PYMNT XXXXX4007 David Herrington', -52598, [], names)).toBe('Debt Payment')
    expect(inferDisplayCategory('Avail.co Services Avail.co', -900, [], names)).toBe('Miscellaneous')
  })

  it('leaves a one-off merchant uncategorized when history and rules have no match', () => {
    expect(inferDisplayCategory('Canyonleaf', -9397, [], names)).toBeUndefined()
  })
})
