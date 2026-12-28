// Apply a Plaid /transactions/sync page onto household records. Matching is by Plaid transaction ID, so a second
// pass with the same page writes nothing new. Account and category IDs compare case-insensitively; stored IDs are
// left as they are. Hidden accounts still receive their bank updates; the web hides those rows when it reads them.

export type Row = Record<string, unknown>

export interface HouseholdRecord {
  household_id: string
  entity: string
  id: string
  payload: Row
  updated_at: string
  deleted?: boolean
}

export interface SyncTx {
  transaction_id: string
  account_id: string
  amount_cents: number
  date: string
  name: string
  pending: boolean
  category_primary?: string | null
  category_detailed?: string | null
}

export interface SyncAccount {
  account_id: string
  current_balance_cents: number | null
  available_balance_cents: number | null
  limit_cents?: number | null
  type?: string
}

export interface RecordChange {
  entity: 'bankConnection' | 'account' | 'transaction'
  id: string
  payload: Row
  deleted?: boolean
}

const idKey = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : '')
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)
const cents = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const liability = (type: unknown) => type === 'creditCard' || type === 'loan' || type === 'otherLiability'

/** Plaid's calendar day stored at noon UTC so every writer agrees on the date. */
export function plaidDay(day: string): string {
  return `${day.slice(0, 10)}T12:00:00.000Z`
}

const BY_DETAILED: Record<string, string> = {
  FOOD_AND_DRINK_GROCERIES: 'Groceries',
  TRANSPORTATION_GAS: 'Gas',
}
const BY_PRIMARY: Record<string, string> = {
  INCOME: 'Other Income',
  TRANSFER_IN: 'Transfer',
  TRANSFER_OUT: 'Transfer',
  FOOD_AND_DRINK: 'Dining Out',
  GENERAL_MERCHANDISE: 'Shopping',
}

function defaultCategory(primary?: string | null, detailed?: string | null): string | undefined {
  return (detailed ? BY_DETAILED[detailed] : undefined) ?? (primary ? BY_PRIMARY[primary] : undefined)
}

export function applySync(opts: {
  bank: HouseholdRecord
  accounts: HouseholdRecord[]
  transactions: HouseholdRecord[]
  added: SyncTx[]
  modified: SyncTx[]
  removed: string[]
  plaidAccounts: SyncAccount[]
  nextCursor: string | null
  categoryIdByName: Map<string, string>
  now?: string
  newId?: () => string
}): RecordChange[] {
  const now = opts.now ?? new Date().toISOString()
  const newId = opts.newId ?? (() => crypto.randomUUID())
  const changes: RecordChange[] = []
  const removed = new Set(opts.removed)
  const incoming = new Map<string, SyncTx>()
  for (const t of [...opts.added, ...opts.modified]) incoming.set(t.transaction_id, t)
  for (const id of removed) incoming.delete(id)

  const accountFor = new Map<string, HouseholdRecord>()
  const plaidIds = new Set([...opts.plaidAccounts.map((a) => a.account_id), ...[...incoming.values()].map((t) => t.account_id)])
  for (const plaidId of plaidIds) {
    const match = opts.accounts
      .filter((r) => r.payload.externalID === plaidId)
      .sort((x, y) => Number(x.payload.isArchived === true) - Number(y.payload.isArchived === true) ||
        String(x.payload.createdAt ?? '').localeCompare(String(y.payload.createdAt ?? '')))[0]
    if (match) accountFor.set(plaidId, match)
  }

  const byExternal = new Map(opts.transactions.filter((t) => text(t.payload.externalID)).map((t) => [String(t.payload.externalID), t]))
  const amounts = new Map<string, number>()
  for (const t of opts.transactions) amounts.set(t.id, cents(t.payload.amount))

  for (const t of incoming.values()) {
    const account = accountFor.get(t.account_id)
    if (!account) continue
    const existing = byExternal.get(t.transaction_id)
    if (existing) {
      const payload: Row = { ...existing.payload, amount: t.amount_cents, date: plaidDay(t.date), payee: t.name, isPending: t.pending, externalID: t.transaction_id }
      const changed = ['amount', 'date', 'payee', 'isPending', 'externalID'].some((k) => payload[k] !== existing.payload[k])
      if (changed) changes.push({ entity: 'transaction', id: existing.id, payload })
      amounts.set(existing.id, t.amount_cents)
    } else {
      const category = defaultCategory(t.category_primary, t.category_detailed)
      const id = newId()
      changes.push({
        entity: 'transaction',
        id,
        payload: {
          amount: t.amount_cents, date: plaidDay(t.date), payee: t.name, note: '', source: 'plaid', externalID: t.transaction_id,
          isPending: t.pending, isExcludedFromBudget: false, createdAt: now, accountID: account.id,
          categoryID: category ? opts.categoryIdByName.get(category) ?? null : null, recurringID: null,
        },
      })
      amounts.set(id, t.amount_cents)
    }
  }
  for (const id of removed) {
    const existing = byExternal.get(id)
    if (!existing) continue
    changes.push({ entity: 'transaction', id: existing.id, payload: existing.payload, deleted: true })
    amounts.delete(existing.id)
  }

  const accountOfTx = new Map<string, string>()
  for (const t of opts.transactions) accountOfTx.set(t.id, idKey(t.payload.accountID))
  for (const c of changes) if (c.entity === 'transaction' && !c.deleted) accountOfTx.set(c.id, idKey(c.payload.accountID))
  const totals = new Map<string, number>()
  for (const [txId, amount] of amounts) {
    const acc = accountOfTx.get(txId)
    if (acc) totals.set(acc, (totals.get(acc) ?? 0) + amount)
  }

  const accountPayload = new Map(opts.accounts.map((a) => [a.id, { ...a.payload }]))
  for (const a of opts.plaidAccounts) {
    const record = accountFor.get(a.account_id)
    if (!record || a.current_balance_cents === null) continue
    const payload = accountPayload.get(record.id)!
    const bankBalance = liability(payload.type) ? -a.current_balance_cents : a.current_balance_cents
    payload.startingBalance = bankBalance - (totals.get(idKey(record.id)) ?? 0)
    payload.availableBalance = a.available_balance_cents
    if (payload.type === 'creditCard' && a.limit_cents != null) payload.creditLimit = a.limit_cents
    changes.push({ entity: 'account', id: record.id, payload })
  }

  const cursor = opts.nextCursor || text(opts.bank.payload.cursor) || null
  changes.unshift({
    entity: 'bankConnection',
    id: opts.bank.id,
    payload: { ...opts.bank.payload, status: 'ok', lastSyncedAt: now, cursor },
  })
  return changes
}
