import { describe, expect, it } from 'vitest'
import { applySync, type HouseholdRecord } from '../../../supabase-changes/functions/_shared/householdApply'

const rec = (entity: string, id: string, payload: Record<string, unknown>): HouseholdRecord => ({
  household_id: 'h', entity, id, payload, updated_at: '2026-10-20T10:00:00Z',
})

describe('applySync', () => {
  const bank = rec('bankConnection', 'bank-1', { itemID: 'item-1', cursor: 'c1', status: 'ok' })
  const checking = rec('account', 'acc-1', { name: 'Checking', type: 'checking', externalID: 'plaid-chk', startingBalance: 0 })
  const existing = rec('transaction', 'tx-1', { accountID: 'ACC-1', amount: -1000, date: '2026-10-08T00:00:00.000Z', payee: 'Cafe', externalID: 'p-1', categoryID: 'CAT', note: 'keep' })

  it('updates an existing Plaid transaction without adding a second copy, and keeps the category', () => {
    const changes = applySync({
      bank, accounts: [checking], transactions: [existing],
      added: [{ transaction_id: 'p-1', account_id: 'plaid-chk', amount_cents: -1200, date: '2026-10-08', name: 'Cafe', pending: false }],
      modified: [], removed: [],
      plaidAccounts: [{ account_id: 'plaid-chk', current_balance_cents: 50_000, available_balance_cents: 50_000 }],
      nextCursor: 'c2', categoryIdByName: new Map(), newId: () => 'new-1', now: '2026-12-27T00:00:00.000Z',
    })
    expect(changes.filter((c) => c.entity === 'transaction')).toHaveLength(1)
    expect(changes.find((c) => c.id === 'tx-1')?.payload).toMatchObject({ amount: -1200, categoryID: 'CAT', note: 'keep' })
    expect(changes.find((c) => c.id === 'bank-1')?.payload.cursor).toBe('c2')
    expect(changes.find((c) => c.id === 'acc-1')?.payload.startingBalance).toBe(50_000 - (-1200))
  })

  it('adds a new transaction once', () => {
    const changes = applySync({
      bank, accounts: [checking], transactions: [existing],
      added: [{ transaction_id: 'p-2', account_id: 'plaid-chk', amount_cents: -500, date: '2026-10-09', name: 'Shop', pending: false }],
      modified: [], removed: [], plaidAccounts: [], nextCursor: 'c2', categoryIdByName: new Map(), newId: () => 'new-1',
    })
    expect(changes.find((c) => c.id === 'new-1')?.payload).toMatchObject({ externalID: 'p-2', accountID: 'acc-1' })
    expect(changes.find((c) => c.id === 'new-1')?.payload.date).toBe('2026-10-09T12:00:00.000Z')
  })
})
