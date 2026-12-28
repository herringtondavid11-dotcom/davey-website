import { describe, expect, it } from 'vitest'
import { localDay, toRows, transactionDay, webAccountType, type HouseholdRecord } from './serverData'
import { netWorth } from './finance'
import { normalizeAccount, normalizeTransaction } from './schema'

const H = 'house-1'
const rec = (entity: string, id: string, payload: Record<string, unknown>): HouseholdRecord => ({
  household_id: H, entity, id, payload, updated_at: '2026-10-20T10:00:00Z',
})

// Payloads in the app's HouseholdSyncCodec format (minor units, negative = money out).
const input = {
  accounts: [
    rec('account', 'a-check', { name: 'Everyday Checking', type: 'checking', startingBalance: 100_000, mask: '1234',
      bankConnectionID: 'c-1', isBusiness: false, isArchived: false, nickname: 'Bills' }),
    rec('account', 'a-card', { name: 'Northstar Card', type: 'creditCard', startingBalance: -20_000, creditLimit: 500_000,
      aprBasisPoints: 2399, isBusiness: true }),
    rec('account', 'a-old', { name: 'Old Savings', type: 'savings', startingBalance: 5_000, isArchived: true }),
  ],
  transactions: [
    rec('transaction', 't-1', { accountID: 'a-check', amount: -4_250, payee: 'Grocer', date: '2026-10-19T07:00:00Z',
      categoryID: 'cat-food', note: 'weekly', isPending: false }),
    rec('transaction', 't-2', { accountID: 'a-check', amount: 250_000, payee: 'Payroll', date: '2026-10-15T07:00:00Z' }),
    rec('transaction', 't-3', { accountID: 'a-card', amount: -10_000, payee: 'Office Supply', date: '2026-10-18T07:00:00Z' }),
  ],
  categories: [rec('category', 'cat-food', { name: 'Groceries', kind: 'expense' })],
  connections: [rec('bankConnection', 'c-1', { institutionName: 'Summit Bank', itemID: 'item-1', status: 'needsReauth',
    lastSyncedAt: '2026-10-20T09:00:00Z' })],
  budgets: [rec('budget', 'b-1', { categoryID: 'cat-food', limit: 60_000, monthKey: 202610 })],
}

describe('household records → web rows', () => {
  const data = toRows(input)
  const accounts = data.accounts.map(normalizeAccount)
  const tx = data.transactions.map(normalizeTransaction)

  it('computes balances like the app: starting balance plus transactions, in dollars', () => {
    const check = accounts.find((a) => a.id === 'a-check')!
    expect(check.balance).toBe(1000 - 42.5 + 2500)
    expect(check.nickname).toBe('Bills')
    expect(check.institution).toBe('Summit Bank')
    expect(check.itemId).toBe('item-1')
    expect(check.type).toBe('depository')
  })

  it('maps cards as liabilities with limit and APR, and archived accounts as hidden', () => {
    const card = accounts.find((a) => a.id === 'a-card')!
    expect(card.type).toBe('credit')
    expect(card.balance).toBe(300)
    expect(card.creditLimit).toBe(5000)
    expect(card.apr).toBe(23.99)
    expect(card.usage).toBe('business')
    expect(accounts.find((a) => a.id === 'a-old')!.hidden).toBe(true)
    expect(netWorth(accounts)).toEqual({ assets: 3457.5, liabilities: 300, net: 3157.5 })
  })

  it('keeps the money-out sign, names categories, inherits Business from the account, newest first', () => {
    expect(tx.map((t) => t.id)).toEqual(['t-1', 't-3', 't-2'])
    const grocer = tx[0]
    expect(grocer.amount).toBe(-42.5)
    expect(grocer.category).toBe('Groceries')
    expect(grocer.notes).toBe('weekly')
    expect(tx.find((t) => t.id === 't-2')!.amount).toBe(2500)
    expect(tx.find((t) => t.id === 't-3')!.usage).toBe('business')
  })

  it('budgets and bank connections', () => {
    expect(data.budgets).toEqual([{ id: 'b-1', category: 'Groceries', amount: 600, month_key: 202610, household_id: H }])
    expect(data.connections[0]).toMatchObject({ institution_name: 'Summit Bank', status: 'login_required' })
    expect(data.records.get('transaction:t-1')?.payload.payee).toBe('Grocer')
  })

  it('matches iPhone uppercase account and category IDs, and hides transactions on hidden accounts', () => {
    const mixed = toRows({
      ...input,
      accounts: [
        ...input.accounts,
        rec('account', 'a-copy', { name: 'Everyday Checking', type: 'checking', startingBalance: 0, mask: '1234',
          bankConnectionID: 'c-1', source: 'plaid', isArchived: true, createdAt: '2026-10-26T00:00:00Z' }),
      ],
      transactions: [
        rec('transaction', 't-upper', { accountID: 'A-CHECK', amount: -1_000, payee: 'Cafe', date: '2026-10-19T07:00:00Z',
          categoryID: 'CAT-FOOD' }),
        rec('transaction', 't-hidden', { accountID: 'a-copy', amount: -1_000, payee: 'Cafe', date: '2026-10-19T07:00:00Z' }),
        rec('transaction', 't-old', { accountID: 'A-OLD', amount: -500, payee: 'Hidden shop', date: '2026-10-18T07:00:00Z' }),
      ],
    })
    const rows = mixed.transactions.map(normalizeTransaction)
    expect(rows.map((t) => t.id)).toEqual(['t-upper'])
    expect(rows[0].category).toBe('Groceries')
    expect(mixed.accounts.map(normalizeAccount).find((a) => a.id === 'a-check')!.balance).toBe(1000 - 10)
  })

  it('hides the older of two live accounts that share a bank, mask and type', () => {
    const data = toRows({
      accounts: [
        rec('account', 'sofi-new', { name: 'SoFi Savings', type: 'savings', mask: '8633', source: 'plaid',
          bankConnectionID: 'c-new', startingBalance: 100, isArchived: false, createdAt: '2026-10-25T00:00:00Z' }),
        rec('account', 'sofi-old', { name: 'SoFi Savings', type: 'savings', mask: '8633', source: 'plaid',
          bankConnectionID: 'c-old', startingBalance: 100, isArchived: false, createdAt: '2026-10-18T00:00:00Z' }),
      ],
      transactions: [
        rec('transaction', 't-new', { accountID: 'sofi-new', amount: 20, payee: 'Interest earned', date: '2026-11-30T07:00:00Z' }),
        rec('transaction', 't-old', { accountID: 'SOFI-OLD', amount: 20, payee: 'Interest earned', date: '2026-11-30T07:00:00Z' }),
      ],
      categories: [],
      connections: [
        rec('bankConnection', 'c-new', { institutionName: 'SoFi', institutionID: 'ins_sofi', itemID: 'item-new' }),
        rec('bankConnection', 'c-old', { institutionName: 'SoFi', institutionID: 'ins_sofi', itemID: 'item-old' }),
      ],
      budgets: [],
    })
    const accounts = data.accounts.map(normalizeAccount)
    expect(accounts.find((a) => a.id === 'sofi-new')!.hidden).toBe(false)
    expect(accounts.find((a) => a.id === 'sofi-old')!.hidden).toBe(true)
    expect(data.transactions.map((t) => t.id)).toEqual(['t-new'])
    expect(netWorth(accounts).assets).toBe(1.2)
  })

  it('account types and local days', () => {
    expect(['checking', 'savings', 'cash', 'creditCard', 'loan', 'otherLiability', 'investment', 'crypto', 'property']
      .map(webAccountType)).toEqual(['depository', 'depository', 'depository', 'credit', 'loan', 'loan', 'investment', 'investment', 'other'])
    expect(localDay('2026-10-19T07:00:00Z')).toBe('2026-10-19')
    expect(localDay('2026-10-19T06:30:00Z')).toBe('2026-10-18')
    expect(localDay(undefined)).toBeUndefined()
  })

  it('keeps stored midnight-ish transaction stamps on their UTC calendar day', () => {
    const stamps = [
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T06:00:00.000Z',
      '2026-12-01T07:00:00.000Z',
      '2026-12-01T08:00:00.000Z',
      '2026-12-01T12:00:00.000Z',
    ]
    for (const date of stamps) expect(transactionDay(date)).toBe('2026-12-01')
    const rows = toRows({
      ...input,
      transactions: stamps.map((date, i) => rec('transaction', `t-day-${i}`, {
        accountID: 'a-check', amount: -100 - i, payee: `Cafe ${i}`, date,
      })),
    })
    expect(rows.transactions.map((t) => t.date)).toEqual(stamps.map(() => '2026-12-01'))
  })

  it('infers a display category for uncategorized rent deposits and matching history', () => {
    const rows = toRows({
      ...input,
      categories: [
        ...input.categories,
        rec('category', 'cat-shop', { name: 'Shopping', kind: 'expense' }),
      ],
      transactions: [
        rec('transaction', 't-rent', { accountID: 'a-check', amount: 280_000, payee: 'MOVE SALES INC Rent-cr', date: '2026-12-01T06:00:00Z' }),
        rec('transaction', 't-amz-old', { accountID: 'a-check', amount: -5841, payee: 'Amazon', date: '2026-11-02T07:00:00Z', categoryID: 'cat-shop' }),
        rec('transaction', 't-amz-new', { accountID: 'a-check', amount: -5841, payee: 'Amazon', date: '2026-12-02T08:00:00Z' }),
        rec('transaction', 't-kept', { accountID: 'a-check', amount: -4250, payee: 'Grocer', date: '2026-10-19T07:00:00Z', categoryID: 'cat-food' }),
      ],
    })
    const byId = new Map(rows.transactions.map((t) => [t.id, t]))
    expect(byId.get('t-rent')?.category).toBe('Rental Income')
    expect(byId.get('t-amz-new')?.category).toBe('Shopping')
    expect(byId.get('t-kept')?.category).toBe('Groceries')
    expect(byId.get('t-rent')?.date).toBe('2026-12-01')
  })
})

