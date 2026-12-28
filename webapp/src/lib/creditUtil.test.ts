import { describe, expect, it } from 'vitest'
import { cardUtilization, creditCards, overallUtilization, payToReach, utilizationTrend } from './creditUtil'
import { normalizeAccount, normalizeTransaction } from './schema'

const cards = [
  normalizeAccount({ id: 'a', name: 'Travel', type: 'credit', current_balance: 1875.42, credit_limit: 15000, plaid_account_id: 'p-a' }),
  normalizeAccount({ id: 'b', name: 'Cash card', type: 'credit', current_balance: 3400, credit_limit: 6000 }),
  normalizeAccount({ id: 'c', name: 'Store', type: 'credit', current_balance: 400 }),
  normalizeAccount({ id: 'h', name: 'Hidden', type: 'credit', current_balance: 9000, credit_limit: 10000, is_hidden: true }),
  normalizeAccount({ id: 'chk', name: 'Checking', type: 'depository', current_balance: 1000 }),
]

describe('credit utilization', () => {
  it('excludes hidden cards and computes pay-down amounts', () => {
    expect(creditCards(cards).map((c) => c.id)).toEqual(['a', 'b', 'c'])
    expect(payToReach(3400, 6000, 30)).toBe(1600)
    expect(payToReach(3400, 6000, 10)).toBe(2800)
    expect(payToReach(1000, 15000, 30)).toBe(0)
    expect(payToReach(400, undefined, 30)).toBe(0)
  })

  it('uses a manual limit when the bank reported none', () => {
    const store = cards.find((c) => c.id === 'c')!
    expect(cardUtilization(store).limitSource).toBe('none')
    const withLimit = cardUtilization(store, 2000)
    expect(withLimit).toMatchObject({ limit: 2000, limitSource: 'manual', band: 'good' })
    expect(withLimit.pct).toBeCloseTo(20, 5)
  })

  it('computes overall utilization from cards that have a limit', () => {
    const rows = creditCards(cards).map((c) => cardUtilization(c, c.id === 'c' ? 2000 : undefined))
    const overall = overallUtilization(rows)
    expect(overall.limit).toBe(23000)
    expect(overall.pct).toBeCloseTo(((1875.42 + 3400 + 400) / 23000) * 100, 5)
    expect(overall.missingLimits).toBe(0)
    expect(overallUtilization(creditCards(cards).map((c) => cardUtilization(c))).missingLimits).toBe(1)
  })

  it('rebuilds a utilization trend from card transactions', () => {
    const card = cards[1]
    const tx = [
      normalizeTransaction({ id: '1', account_id: 'b', date: '2026-05-10', amount: 200, merchant_name: 'Shop' }),
      normalizeTransaction({ id: '2', account_id: 'b', date: '2026-04-10', amount: 150, merchant_name: 'Shop' }),
      normalizeTransaction({ id: '3', account_id: 'b', date: '2026-03-10', amount: 100, merchant_name: 'Shop' }),
    ]
    const trend = utilizationTrend(card, tx, 6000, new Date(2026, 5, 15), 4)
    expect(trend.length).toBe(4)
    expect(trend[trend.length - 1].pct).toBeCloseTo((3400 / 6000) * 100, 1)
    expect(trend[0].pct).toBeLessThan(trend[trend.length - 1].pct)
  })
})
