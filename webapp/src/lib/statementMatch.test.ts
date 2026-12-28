import { describe, expect, it } from 'vitest'
import { matchAccount } from './statementMatch'
import { parseStatementFile, parseStatementText } from './statementParse'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFileSync(join(dir, '__fixtures__', name), 'utf8')

const accounts = [
  { id: 'acc-1', name: 'Plaid Checking', mask: '0000', type: 'checking', institution: 'Chase' },
  { id: 'acc-2', name: 'Plaid Saving', mask: '1111', type: 'savings', institution: 'Chase' },
  { id: 'acc-3', name: 'Sapphire Preferred', mask: '3333', type: 'creditCard', institution: 'Chase' },
  { id: 'acc-5', name: 'Home Mortgage', mask: '5555', type: 'loan', subtype: 'mortgage', institution: 'Rocket Mortgage' },
]

describe('account matching', () => {
  it('matches OFX last four to a Plaid-linked account', () => {
    const parsed = parseStatementFile({ filename: 'x.qfx', text: fixture('chase-checking.qfx') })
    const match = matchAccount({ ...parsed, accountMask: '0000' }, accounts, 'x.qfx')
    expect(match.accountId).toBe('acc-1')
  })

  it('matches a card OFX to the Sapphire mask', () => {
    const parsed = parseStatementFile({ filename: 'card.ofx', text: fixture('chase-credit.ofx') })
    expect(matchAccount(parsed, accounts).accountId).toBe('acc-3')
  })

  it('matches a 1098 to the mortgage', () => {
    const parsed = parseStatementText(fixture('form-1098.txt'))
    expect(matchAccount(parsed, accounts).accountId).toBe('acc-5')
  })

  it('does not guess when the file has no mask', () => {
    const parsed = parseStatementFile({ filename: 'activity.csv', text: fixture('chase-checking.csv') })
    expect(matchAccount(parsed, accounts, 'activity.csv').accountId).toBeUndefined()
  })
})
