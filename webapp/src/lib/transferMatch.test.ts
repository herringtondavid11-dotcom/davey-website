import { describe, expect, it } from 'vitest'
import { matchTransfers, type TransferAccount, type TransferTx } from './transferMatch'

const accounts: TransferAccount[] = [
  { id: 'chk', name: 'Chase Checking', mask: '1234', type: 'checking' },
  { id: 'sav', name: 'Chase Savings', mask: '1111', type: 'savings' },
  { id: 'card', name: 'Sapphire', mask: '3333', type: 'creditCard' },
  { id: 'wf', name: 'Wells Checking', mask: '6666', type: 'checking' },
]

const tx = (over: TransferTx): TransferTx => over

describe('transfer matching', () => {
  it('pairs a checking-to-savings transfer by opposite amount, date and mask', () => {
    const { pairs, review } = matchTransfers([
      tx({ id: 'a', accountId: 'chk', date: '2026-12-23', amountCents: -50_000, payee: 'Online Transfer to SAV ••••1111' }),
      tx({ id: 'b', accountId: 'sav', date: '2026-12-23', amountCents: 50_000, payee: 'Online Transfer from CHK ••••1234' }),
      tx({ id: 'c', accountId: 'chk', date: '2026-12-20', amountCents: -650, payee: 'Starbucks' }),
    ], accounts)
    expect(pairs).toEqual([expect.objectContaining({ outId: 'a', inId: 'b', amountCents: 50_000 })])
    expect(review).toEqual([])
  })

  it('pairs a card payment across a day of posting delay', () => {
    const { pairs } = matchTransfers([
      tx({ id: 'pay', accountId: 'chk', date: '2026-12-22', amountCents: -25_000, payee: 'Payment to Chase card ending in 3333' }),
      tx({ id: 'crd', accountId: 'card', date: '2026-12-24', amountCents: 25_000, payee: 'Payment Thank You - Web' }),
    ], accounts)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].inId).toBe('crd')
  })

  it('flags an unmatched transfer instead of guessing', () => {
    const { pairs, review } = matchTransfers([
      tx({ id: 'solo', accountId: 'chk', date: '2026-12-23', amountCents: -50_000, payee: 'TRANSFER TO SAVINGS' }),
      tx({ id: 'zelle', accountId: 'chk', date: '2026-12-15', amountCents: -4000, payee: 'ZELLE PAYMENT TO ALEX R' }),
    ], accounts)
    expect(pairs).toEqual([])
    expect(review.map((r) => r.id)).toEqual(['solo'])
  })

  it('leaves an ambiguous pair unmatched when two savings deposits fit', () => {
    const { pairs, review } = matchTransfers([
      tx({ id: 'out', accountId: 'chk', date: '2026-12-23', amountCents: -10_000, payee: 'Online Transfer' }),
      tx({ id: 's1', accountId: 'sav', date: '2026-12-23', amountCents: 10_000, payee: 'Online Transfer' }),
      tx({ id: 's2', accountId: 'wf', date: '2026-12-23', amountCents: 10_000, payee: 'Online Transfer' }),
    ], accounts)
    expect(pairs).toEqual([])
    expect(review.length).toBeGreaterThan(0)
  })

  it('works for Plaid-style payees already in history', () => {
    const { pairs } = matchTransfers([
      tx({ id: 'p-out', accountId: 'chk', date: '2026-12-10', amountCents: -100_000, payee: 'Online Transfer to SAV 1111', category: 'Transfer' }),
      tx({ id: 'p-in', accountId: 'sav', date: '2026-12-10', amountCents: 100_000, payee: 'Online Transfer from CHK 1234' }),
    ], accounts)
    expect(pairs).toHaveLength(1)
  })
})
