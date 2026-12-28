import { describe, expect, it } from 'vitest'
import { canonicalCategory, sameCategory } from './categories'
import { changePercent, shortDateYear, syncStamp } from './format'
import { axisDayLabel, spansOverYear } from './chartAxis'
import { scheduleYearLabel, yearlySchedule } from './debt'
import { defaultTaxExempt } from './taxExempt'
import { isStaleConnection, rememberRefreshCheck, resetRefreshChecks, staleQuietNote, staleSyncMessage } from './staleSync'
import { groupGoalCents, goalRow } from './accountGoals'
import { groupHoldingsByTicker } from './investments'
import type { Account } from './schema'
import type { BankConnection } from './tables'

describe('accuracy and UX helpers', () => {
  it('merges Dining and Dining Out', () => {
    expect(canonicalCategory('Dining')).toBe('Dining Out')
    expect(sameCategory('Dining', 'Dining Out')).toBe(true)
  })

  it('shows small net-worth percents instead of +0%', () => {
    expect(changePercent(15.13 / 442625.08)).toBe('+0.00%')
    expect(changePercent(-59.69 / 442625.08)).toBe('-0.01%')
    expect(changePercent(0.0004)).toBe('+0.04%')
    expect(changePercent(-0.0004)).toBe('-0.04%')
    expect(changePercent(0)).toBe('0%')
    expect(changePercent(0.12)).toBe('+12%')
  })

  it('puts the year on transaction dates and sync stamps', () => {
    expect(shortDateYear('2026-10-31')).toBe('Oct 31, 2026')
    expect(syncStamp('2026-11-01T23:38:00.000Z', new Date('2026-12-26T12:00:00Z'), 'America/Phoenix')).toMatch(/Nov 1, 2026/)
    expect(syncStamp('2026-11-01T23:38:00.000Z', new Date('2026-12-26T12:00:00Z'), 'America/Phoenix')).toMatch(/days ago/)
  })

  it('adds a year to axis labels when the range is longer than a year', () => {
    expect(spansOverYear(['2025-10-17', '2026-12-26'])).toBe(true)
    expect(spansOverYear(['2026-06-01', '2026-12-26'])).toBe(false)
    expect(axisDayLabel('2026-12-26', true)).toMatch(/26/)
  })

  it('labels amortization by the year the 12-month window ends and drops empty rows', () => {
    const rows = yearlySchedule(12000, 0, 1000)
    expect(rows.every((r) => r.principal > 0 || r.interest > 0)).toBe(true)
    const now = new Date(2026, 11, 26)
    expect(scheduleYearLabel(5, now)).toBe(2031)
  })

  it('treats VA Disability as tax-exempt by default', () => {
    expect(defaultTaxExempt('VA Disability')).toBe(true)
    expect(defaultTaxExempt('CRSC')).toBe(true)
    expect(defaultTaxExempt('TMG Partners')).toBe(false)
  })

  it('flags stale or login-required banks', () => {
    const stale: BankConnection = { id: '1', institution: 'Chase', health: 'ok', lastSynced: '2026-11-01T00:00:00Z' }
    const fresh: BankConnection = { id: '2', institution: 'SoFi', health: 'ok', lastSynced: new Date().toISOString() }
    const login: BankConnection = { id: '3', institution: 'Marcus', health: 'needs_reauth', lastSynced: new Date().toISOString() }
    expect(isStaleConnection(stale, Date.parse('2026-12-26'))).toBe(true)
    expect(isStaleConnection(fresh)).toBe(false)
    expect(staleSyncMessage([login])).toMatch(/Marcus/)
  })

  it('does not warn when a healthy bank last refreshed as stale with no error', () => {
    resetRefreshChecks()
    const varo: BankConnection = { id: 'varo', itemId: 'item-varo', institution: 'Varo Bank', health: 'ok', lastSynced: '2026-11-01T23:38:13.813Z' }
    expect(isStaleConnection(varo, Date.parse('2026-12-28'))).toBe(true)
    rememberRefreshCheck('item-varo', 'stale', '2026-12-28T03:00:00.000Z')
    expect(isStaleConnection(varo, Date.parse('2026-12-28T04:00:00.000Z'))).toBe(false)
    expect(staleSyncMessage([varo], Date.parse('2026-12-28T04:00:00.000Z'))).toBeNull()
    expect(staleQuietNote([varo], Date.parse('2026-12-28T04:00:00.000Z'))).toMatch(/Varo/)
    const login: BankConnection = { id: '3', itemId: 'item-marcus', institution: 'Marcus', health: 'needs_reauth', lastSynced: new Date().toISOString() }
    rememberRefreshCheck('item-marcus', 'stale', '2026-12-28T03:00:00.000Z')
    expect(isStaleConnection(login, Date.parse('2026-12-28T04:00:00.000Z'))).toBe(true)
    resetRefreshChecks()
  })

  it('shows a debt group goal as the target owed, not the leftover delta', () => {
    const card = { id: 'c', name: 'Card', type: 'credit', subtype: 'creditCard', balance: 5095.32, currency: 'USD', hidden: false, usage: 'personal', goalTarget: 5000, raw: {} } as Account
    expect(groupGoalCents([goalRow(card)])).toBe(500_000)
  })

  it('merges holdings that share a ticker', () => {
    const merged = groupHoldingsByTicker([
      { id: '1', name: 'Vanguard', ticker: 'VIG', quantity: 1, value: 100 },
      { id: '2', name: 'Vanguard', ticker: 'VIG', quantity: 2, value: 200 },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].value).toBe(300)
  })
})
