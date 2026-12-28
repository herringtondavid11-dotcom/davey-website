import { describe, expect, it } from 'vitest'
import { planImport, shouldAdjustStartingBalance } from './statementImport'
import { parseStatementFile } from './statementParse'
import type { DaveyData, HouseholdRecord } from './serverData'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const checking = readFileSync(join(dir, '__fixtures__', 'chase-checking.csv'), 'utf8')

const rec = (entity: string, id: string, payload: Record<string, unknown>): HouseholdRecord => ({
  household_id: 'h', entity, id, payload, updated_at: 'x',
})

function data(): DaveyData {
  const records = new Map<string, HouseholdRecord>()
  const list = [
    rec('account', 'acc-1', { name: 'Chase Checking', mask: '0000', type: 'checking', bankConnectionID: 'bank-1' }),
    rec('bankConnection', 'bank-1', { institutionName: 'Chase' }),
    rec('transaction', 'tx-wf', { accountID: 'acc-1', amount: -8420, date: '2026-12-26T12:00:00.000Z', payee: 'Whole Foods Market', externalID: 'plaid-wf' }),
    rec('transaction', 'tx-pay', { accountID: 'acc-1', amount: 420000, date: '2026-12-24T12:00:00.000Z', payee: 'Payroll ACME CORP', externalID: 'plaid-pay' }),
  ]
  for (const r of list) records.set(`${r.entity}:${r.id}`, r)
  return { accounts: [], transactions: [], budgets: [], connections: [], records, accountCategories: [] }
}

describe('import plan', () => {
  it('throws confirmed duplicates out of review and only counts them', () => {
    const parsed = parseStatementFile({ filename: 'Chase-checking-0000.csv', text: checking })
    const plan = planImport(data(), [{ filename: 'Chase-checking-0000.csv', parsed }])
    expect(plan.files[0].confident).toBe(true)
    expect(plan.files[0].rows.filter((r) => r.status === 'duplicate').length).toBeGreaterThanOrEqual(2)
    expect(plan.review.every((r) => r.kind !== 'duplicate' || r.tx?.status === 'possible')).toBe(true)
    expect(plan.review.some((r) => /Whole Foods|PAYROLL/i.test(r.label))).toBe(false)
  })

  it('does not move a manual account starting balance when a review row is imported', () => {
    expect(shouldAdjustStartingBalance({ source: 'manual', startingBalance: 50_000 })).toBe(false)
    expect(shouldAdjustStartingBalance({ source: 'plaid', bankConnectionID: 'bank-1', startingBalance: 50_000 })).toBe(true)
  })
})
