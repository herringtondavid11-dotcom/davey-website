import { describe, expect, it } from 'vitest'
import { classifyImport, dedupeCounts, normalizePayee, type ExistingTx } from './statementDedupe'
import type { ParsedTx } from './statementParse'

const tx = (over: Partial<ParsedTx> & Pick<ParsedTx, 'description' | 'amountCents' | 'date'>): ParsedTx => over

const existing: ExistingTx[] = [
  { id: 'p1', accountId: 'acc-1', date: '2026-12-26', amountCents: -8420, payee: 'Whole Foods Market', externalID: 'plaid-wf' },
  { id: 'p6', accountId: 'acc-1', date: '2026-11-01', amountCents: -100, payee: 'Old Shop', externalID: 'stmt-only-id' },
  { id: 'p2', accountId: 'acc-1', date: '2026-12-24', amountCents: 420_000, payee: 'Payroll ACME CORP', externalID: 'plaid-pay' },
  { id: 'p3', accountId: 'ACC-1', date: '2026-12-20', amountCents: -650, payee: 'Starbucks', pending: true },
  { id: 'p4', accountId: 'acc-1', date: '2026-12-18', amountCents: -450, payee: 'Blue Bottle Coffee' },
  { id: 'p5', accountId: 'acc-1', date: '2026-12-18', amountCents: -450, payee: 'Blue Bottle Coffee' },
]

describe('statement dedupe', () => {
  it('normalizes noisy bank descriptions', () => {
    expect(normalizePayee('POS DEBIT WHOLE FOODS MARKET #1234')).toBe(normalizePayee('Whole Foods Market'))
  })

  it('matches Plaid rows by fingerprint with a pending date shift, and by bank ID', () => {
    const rows = classifyImport('acc-1', [
      tx({ date: '2026-12-26', amountCents: -8420, description: 'WHOLE FOODS MARKET #1234' }),
      tx({ date: '2026-12-22', amountCents: -650, description: 'STARBUCKS STORE 12345' }),
      tx({ date: '2026-12-01', amountCents: -100, description: 'NEW SHOP', bankId: 'stmt-only-id' }),
    ], existing)
    expect(rows[0].status).toBe('duplicate')
    expect(rows[0].matchId).toBe('p1')
    expect(rows[1].status).toBe('duplicate')
    expect(rows[2].status).toBe('duplicate')
    expect(rows[2].reason).toBe('Bank ID')
  })

  it('keeps two identical same-day purchases as two rows and re-import is a no-op', () => {
    const incoming = [
      tx({ date: '2026-12-18', amountCents: -450, description: 'Blue Bottle Coffee' }),
      tx({ date: '2026-12-18', amountCents: -450, description: 'Blue Bottle Coffee' }),
    ]
    const first = classifyImport('acc-1', incoming, existing)
    expect(first.every((r) => r.status === 'duplicate')).toBe(true)
    const again = classifyImport('acc-1', incoming, existing)
    expect(dedupeCounts(again)).toEqual({ neu: 0, duplicate: 2, possible: 0 })
  })

  it('drops a similar payee as a duplicate and leaves only a weak overlap for review', () => {
    const rows = classifyImport('acc-1', [
      tx({ date: '2026-12-27', amountCents: -8420, description: 'Foods Market Weekly' }),
      tx({ date: '2026-12-10', amountCents: -1999, description: 'Brand New Store' }),
      tx({ date: '2026-12-26', amountCents: -8420, description: 'Unrelated Cafe' }),
    ], existing)
    expect(rows[0].status).toBe('duplicate')
    expect(rows[1].status).toBe('new')
    expect(rows[2].status).toBe('new')
    const weak = classifyImport('acc-1', [
      tx({ date: '2026-12-26', amountCents: -8420, description: 'Market Deli' }),
    ], existing)
    expect(weak[0].status).toBe('possible')
  })

  it('treats a Plaid or prior-import hit as a silent duplicate', () => {
    const rows = classifyImport('acc-1', [
      tx({ date: '2026-12-26', amountCents: -8420, description: 'WHOLE FOODS MARKET #1234' }),
    ], existing)
    expect(rows[0].status).toBe('duplicate')
  })

  it('does not match a different account', () => {
    const rows = classifyImport('acc-2', [
      tx({ date: '2026-12-26', amountCents: -8420, description: 'WHOLE FOODS MARKET' }),
    ], existing)
    expect(rows[0].status).toBe('new')
  })
})
