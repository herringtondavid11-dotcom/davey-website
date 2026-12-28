// Davey's real server data: the iPhone/Mac app keeps accounts and transactions on the device and in iCloud; the only
// copy on Supabase is `household_records` (Household Sharing: one row per record, `entity` + `payload` jsonb, RLS:
// household members only; writes through `push_household_records`, last-write-wins on `updated_at`). There are no
// `accounts` / `transactions` tables. This adapter turns those records into the row shapes `schema.ts` normalizes,
// so the screens don't change. Payload format: the app's `HouseholdSyncCodec.swift` (amounts in minor units, Davey's
// sign: negative = money out; dates ISO 8601 UTC).
import { idKey } from './ids'
import { inferDisplayCategory, type CategoryHistoryTx } from './inferCategory'
import { supabase } from './supabase'
import { calendarDay, dayInZone } from './timezone'

type Row = Record<string, unknown>

export interface HouseholdRecord {
  household_id: string
  entity: string
  id: string
  payload: Row
  updated_at: string
}

const PAGE = 1000
const LIABILITY_TYPES = new Set(['creditCard', 'loan', 'otherLiability'])

/** Every live (not deleted) record of an entity the signed-in user can read. */
export async function fetchRecords(entity: string): Promise<HouseholdRecord[]> {
  const all: HouseholdRecord[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('household_records')
      .select('household_id,entity,id,payload,updated_at')
      .eq('entity', entity)
      .eq('deleted', false)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw error
    all.push(...((data ?? []) as HouseholdRecord[]))
    if (!data || data.length < PAGE) return all
  }
}

/**
 * The current copy of particular records (id in …), for laying a change onto the newest version without reloading
 * the whole household. Deleted ones are left out.
 */
export async function fetchRecordsById(entity: string, ids: string[]): Promise<HouseholdRecord[]> {
  const all: HouseholdRecord[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from('household_records')
      .select('household_id,entity,id,payload,updated_at')
      .eq('entity', entity)
      .eq('deleted', false)
      .in('id', ids.slice(i, i + 100))
    if (error) throw error
    all.push(...((data ?? []) as HouseholdRecord[]))
  }
  return all
}

const minor = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v / 100 : 0)
const optMinor = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v / 100 : undefined)
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

/** An ISO timestamp as the household calendar day (yyyy-mm-dd) in the display time zone. */
export function localDay(iso: unknown): string | undefined {
  if (typeof iso !== 'string' || !iso) return undefined
  return dayInZone(iso) ?? iso.slice(0, 10)
}

/** A stored transaction timestamp as its intended calendar day, without zone conversion. */
export function transactionDay(iso: unknown): string | undefined {
  return calendarDay(iso)
}

/** Davey's account type → the Plaid-style type the web screens group by. */
export function webAccountType(daveyType: unknown): string {
  switch (daveyType) {
    case 'checking':
    case 'savings':
    case 'cash':
      return 'depository'
    case 'creditCard':
      return 'credit'
    case 'loan':
    case 'otherLiability':
      return 'loan'
    case 'investment':
    case 'crypto':
      return 'investment'
    default:
      return 'other'
  }
}

export interface DaveyData {
  accounts: Row[]
  transactions: Row[]
  budgets: Row[]
  connections: Row[]
  records: Map<string, HouseholdRecord>
  /** Account categories the household changed or added (entity "accountCategory"); built-ins need no record. */
  accountCategories: HouseholdRecord[]
}

/**
 * Rows in the column names `schema.ts` and `tables.ts` read. Balances follow the app: starting balance plus every
 * transaction (a linked account's starting balance is set so the sum equals the bank's balance).
 */
export function toRows(input: {
  accounts: HouseholdRecord[]
  transactions: HouseholdRecord[]
  categories: HouseholdRecord[]
  connections: HouseholdRecord[]
  budgets: HouseholdRecord[]
  accountCategories?: HouseholdRecord[]
  /** Holdings value in cents per account id (Davey's id or Plaid's), from `holdingValues`. */
  holdingValues?: Map<string, number>
}): DaveyData {
  const records = new Map<string, HouseholdRecord>()
  for (const list of [input.accounts, input.transactions, input.categories, input.connections, input.budgets, input.accountCategories ?? []]) {
    for (const r of list) records.set(`${r.entity}:${r.id}`, r)
  }
  const categoryName = new Map(input.categories.map((c) => [idKey(c.id), text(c.payload.name) ?? 'Uncategorized']))
  const categoryNames = new Set([...categoryName.values()].filter((n) => n && n !== 'Uncategorized'))
  const categoryHistory: CategoryHistoryTx[] = input.transactions.flatMap((t) => {
    const category = categoryName.get(idKey(t.payload.categoryID))
    if (!category || category === 'Uncategorized') return []
    return [{
      payee: text(t.payload.payee) ?? '',
      amountCents: typeof t.payload.amount === 'number' ? t.payload.amount : 0,
      category,
    }]
  })
  const connection = new Map(input.connections.map((c) => [idKey(c.id), c.payload]))
  const accountPayload = new Map(input.accounts.map((a) => [idKey(a.id), a.payload]))
  const accountById = new Map(input.accounts.map((a) => [idKey(a.id), a]))
  const sums = new Map<string, number>()
  for (const t of input.transactions) {
    const id = idKey(t.payload.accountID)
    if (id) sums.set(id, (sums.get(id) ?? 0) + (typeof t.payload.amount === 'number' ? t.payload.amount : 0))
  }
  const balanceOf = (id: string) => {
    const p = accountPayload.get(idKey(id))
    return p ? ((typeof p.startingBalance === 'number' ? p.startingBalance : 0) + (sums.get(idKey(id)) ?? 0)) / 100 : undefined
  }
  const propertyValue = (id: string | undefined) => (id ? balanceOf(id) : undefined)
  const duplicateAccount = duplicateAccountIds(input.accounts, input.connections)
  const accounts = input.accounts.map((a) => {
    const p = a.payload
    const bank = connection.get(idKey(p.bankConnectionID))
    // Like the app: an investment account with holdings is worth its holdings (linked ones from the server, manual ones
    // from the household's records), not starting balance plus transactions.
    const held = p.type === 'investment'
      ? (input.holdingValues?.get(a.id) ?? input.holdingValues?.get(idKey(a.id)) ?? 0) + (text(p.externalID) ? (input.holdingValues?.get(String(p.externalID)) ?? 0) : 0)
      : 0
    const hasHoldings = p.type === 'investment' &&
      (input.holdingValues?.has(a.id) === true || input.holdingValues?.has(idKey(a.id)) === true || (text(p.externalID) !== undefined && input.holdingValues?.has(String(p.externalID)) === true))
    const daveyBalance = hasHoldings ? held : (typeof p.startingBalance === 'number' ? p.startingBalance : 0) + (sums.get(idKey(a.id)) ?? 0)
    // Davey keeps debts negative; the web screens use Plaid's convention (a card or loan's balance = amount owed).
    const balanceMinor = LIABILITY_TYPES.has(String(p.type)) ? -daveyBalance : daveyBalance
    return {
      id: a.id,
      plaid_account_id: text(p.externalID),
      item_id: text(bank?.itemID),
      name: text(p.name) ?? 'Account',
      official_name: text(p.officialName),
      nickname: text(p.nickname),
      mask: text(p.mask),
      type: webAccountType(p.type),
      subtype: text(p.type),
      current_balance: balanceMinor / 100,
      available_balance: optMinor(p.availableBalance),
      iso_currency_code: 'USD',
      institution_name: text(bank?.institutionName),
      connection_status: text(bank?.status),
      is_hidden: p.isArchived === true || duplicateAccount.has(idKey(a.id)),
      created_at: text(p.createdAt),
      is_business: p.isBusiness === true,
      credit_limit: optMinor(p.creditLimit),
      apr: typeof p.aprBasisPoints === 'number' ? p.aprBasisPoints / 100 : undefined,
      original_principal: optMinor(p.originalPrincipal),
      loan_start_date: localDay(p.loanStartDate),
      loan_term_months: typeof p.loanTermMonths === 'number' ? p.loanTermMonths : undefined,
      monthly_payment: optMinor(p.monthlyPayment),
      // Cards: the bank's next payment; loans: the monthly payment.
      minimum_payment: optMinor(p.monthlyPayment) ?? optMinor(p.nextPaymentAmount),
      // A mortgage's home is its own account in Davey (linkedPropertyID); its value feeds equity and LTV.
      property_value: propertyValue(text(p.linkedPropertyID)),
      next_payment_due_date: localDay(p.nextPaymentDueDate),
      last_synced_at: text(bank?.lastSyncedAt),
      goal_target: optMinor(p.goalTarget),
      goal_start: optMinor(p.goalStart),
      goal_target_date: localDay(p.goalTargetDate),
      rollup_category: text(p.rollupCategory),
      account_category_id: text(p.accountCategoryID),
      loan_kind: text(p.loanKind),
      bank_color: text(bank?.brandColorHex),
      bank_logo: text(bank?.logo),
      household_id: a.household_id,
    } as Row
  })
  const hiddenAccount = new Set(
    input.accounts.filter((a) => a.payload.isArchived === true).map((a) => idKey(a.id)),
  )
  const transactions = suppressDuplicateTransactions(
    input.transactions
      .filter((t) => {
        const accountId = idKey(t.payload.accountID)
        return accountId !== '' && !hiddenAccount.has(accountId) && !duplicateAccount.has(accountId)
      })
      .map((t) => {
        const p = t.payload
        const account = accountPayload.get(idKey(p.accountID))
        const record = accountById.get(idKey(p.accountID))
        return {
          id: t.id,
          // The screens join transactions to accounts by the account's Plaid ID when it has one, else its own ID.
          account_id: text(account?.externalID) ?? record?.id ?? text(p.accountID),
          date: transactionDay(p.date) ?? '',
          merchant_name: text(p.payee) ?? 'Transaction',
          // Plaid sign for schema.ts (AMOUNT_POSITIVE_IS_OUTFLOW): Davey stores money out as negative.
          amount: -minor(p.amount),
          category: categoryName.get(idKey(p.categoryID))
            ?? inferDisplayCategory(text(p.payee) ?? '', typeof p.amount === 'number' ? p.amount : 0, categoryHistory, categoryNames),
          notes: text(p.note),
          is_business: account?.isBusiness === true,
          pending: p.isPending === true,
          excluded_from_budget: p.isExcludedFromBudget === true,
          household_id: t.household_id,
        } as Row
      }),
  ).sort((x, y) => String(y.date).localeCompare(String(x.date)))
  const budgets = input.budgets.map((b) => ({
    id: b.id,
    category: categoryName.get(idKey(b.payload.categoryID)) ?? 'Uncategorized',
    amount: minor(b.payload.limit),
    month_key: b.payload.monthKey,
    household_id: b.household_id,
  }))
  const connections = input.connections.map((c) => ({
    id: c.id,
    item_id: text(c.payload.itemID),
    institution_name: text(c.payload.institutionName) ?? 'Bank',
    status: c.payload.status === 'needsReauth' ? 'login_required' : c.payload.status === 'error' ? 'error' : 'ok',
    last_synced_at: text(c.payload.lastSyncedAt),
  }))
  return { accounts, transactions, budgets, connections, records, accountCategories: input.accountCategories ?? [] }
}

/**
 * Two live Plaid accounts with the same institution, mask and type (SoFi linked twice). Keep the newer one;
 * the older copy is treated as hidden in the web views only. Stored rows are not changed.
 */
export function duplicateAccountIds(accounts: HouseholdRecord[], connections: HouseholdRecord[]): Set<string> {
  const bank = new Map(connections.map((c) => [idKey(c.id), c.payload]))
  const groups = new Map<string, HouseholdRecord[]>()
  for (const a of accounts) {
    if (a.payload.isArchived === true || a.payload.source !== 'plaid') continue
    const mask = text(a.payload.mask)
    if (!mask) continue
    const conn = bank.get(idKey(a.payload.bankConnectionID))
    const institution = text(conn?.institutionID) ?? text(conn?.institutionName) ?? ''
    const key = `${institution}|${mask}|${String(a.payload.type ?? '')}`
    groups.set(key, [...(groups.get(key) ?? []), a])
  }
  const hidden = new Set<string>()
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const ranked = [...list].sort((x, y) => String(y.payload.createdAt ?? '').localeCompare(String(x.payload.createdAt ?? '')))
    for (const extra of ranked.slice(1)) hidden.add(idKey(extra.id))
  }
  return hidden
}

/** Same payee, amount and day on two accounts that share a mask: keep the first (already filtered to visible accounts). */
export function suppressDuplicateTransactions(rows: Row[]): Row[] {
  const seen = new Set<string>()
  const out: Row[] = []
  for (const row of rows) {
    const key = `${String(row.date)}|${String(row.amount)}|${String(row.merchant_name).toLowerCase()}|${String(row.account_id)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(row)
  }
  return out
}

const WEB_SECURITY_TYPE: Record<string, string> = {
  stock: 'equity', etf: 'etf', mutualFund: 'mutual fund', bond: 'fixed income', cash: 'cash', crypto: 'cryptocurrency', other: 'other',
}

/** The app's shared manual holdings (entity "holding") in the columns `normalizeHoldings` reads. */
export function holdingRows(records: HouseholdRecord[]): Row[] {
  return records.filter((r) => text(r.payload.accountID)).map((r) => {
    const p = r.payload
    const quantity = typeof p.quantity === 'number' ? p.quantity : 0
    const value = minor(p.value)
    return {
      id: r.id,
      account_id: text(p.accountID),
      name: text(p.name) ?? text(p.ticker) ?? 'Holding',
      ticker: text(p.ticker),
      quantity,
      institution_price: quantity > 0 ? value / quantity : undefined,
      institution_value: value,
      cost_basis: optMinor(p.costBasis),
      type: WEB_SECURITY_TYPE[String(p.assetClass)] ?? 'other',
    }
  })
}

/** The app's shared daily values of manual accounts (entity "investmentSnapshot") as investment_snapshots rows. */
export function snapshotRows(records: HouseholdRecord[]): Row[] {
  return records.filter((r) => text(r.payload.accountID) && localDay(r.payload.date)).map((r) => ({
    account_id: text(r.payload.accountID),
    date: localDay(r.payload.date),
    value: minor(r.payload.value),
    net_flow: minor(r.payload.netFlow),
    estimated: r.payload.isEstimated === true,
  }))
}

/** Holdings value in cents per account: server rows (Plaid account ids, dollars) plus shared manual holdings (Davey ids). */
export function holdingValues(serverRows: Row[], holdingRecords: HouseholdRecord[]): Map<string, number> {
  const out = new Map<string, number>()
  const add = (id: string | undefined, cents: number) => { if (id) out.set(id, (out.get(id) ?? 0) + cents) }
  for (const h of serverRows) {
    const value = typeof h.institution_value === 'number' ? h.institution_value
      : Number(h.institution_value ?? (Number(h.quantity ?? 0) * Number(h.institution_price ?? 0))) || 0
    add(text(h.account_id), Math.round(value * 100))
  }
  for (const r of holdingRecords) add(idKey(r.payload.accountID) || text(r.payload.accountID), typeof r.payload.value === 'number' ? r.payload.value : 0)
  return out
}

async function serverHoldings(): Promise<Row[]> {
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('investment_holdings')
      .select('account_id,quantity,institution_price,institution_value').range(from, from + PAGE - 1)
    // Balances still load without holdings (an older database or a network blip): accounts fall back to transactions.
    if (error) return rows
    rows.push(...((data ?? []) as Row[]))
    if (!data || data.length < PAGE) return rows
  }
}

let cache: Promise<DaveyData> | null = null

/** Everything the screens read, loaded once per session (call `reloadDaveyData` after a write or a new bank). */
export function loadDaveyData(): Promise<DaveyData> {
  cache ??= (async () => {
    const [[accounts, transactions, categories, connections, budgets, holdings, accountCategories], server] = await Promise.all([
      Promise.all(['account', 'transaction', 'category', 'bankConnection', 'budget', 'holding', 'accountCategory'].map(fetchRecords)),
      serverHoldings(),
    ])
    return toRows({ accounts, transactions, categories, connections, budgets, accountCategories, holdingValues: holdingValues(server, holdings) })
  })().catch((error) => {
    cache = null
    throw error
  })
  return cache
}

export function reloadDaveyData(): Promise<DaveyData> {
  cache = null
  return loadDaveyData()
}

/** Pushes whole records of one entity (new or changed) to the household; the app applies them on its next sync. */
export async function pushRecords(entity: string, list: { id: string; payload: Row; deleted?: boolean }[]): Promise<void> {
  if (!list.length) return
  const data = await loadDaveyData()
  let household: string | undefined
  for (const r of data.records.values()) { household = r.household_id; break }
  if (!household) {
    const { data: rows } = await supabase.from('household_members').select('household_id').limit(1)
    household = rows?.[0]?.household_id as string | undefined
  }
  if (!household) throw new Error("This isn't shared with a household yet, so it can't be saved here.")
  const updatedAt = new Date().toISOString()
  const { error } = await supabase.rpc('push_household_records', {
    p_household: household,
    p_records: list.map((r) => ({ entity, id: r.id, payload: r.payload, updated_at: updatedAt, deleted: r.deleted === true })),
  })
  if (error) throw new Error(error.code === '42501' ? 'Your household is read-only right now.' : error.message)
  for (const r of list) {
    const key = `${entity}:${r.id}`
    const existing = data.records.get(key)
    const record = { household_id: household, entity, id: r.id, payload: r.payload, updated_at: updatedAt }
    data.records.set(key, existing ? { ...existing, ...record } : record)
    if (entity === 'accountCategory') {
      const i = data.accountCategories.findIndex((c) => c.id === r.id)
      if (i >= 0) data.accountCategories[i] = record
      else data.accountCategories.push(record)
    }
  }
}

/**
 * Changes fields of one record and pushes it the way the app does (whole payload, `updated_at` now; the server keeps
 * the newest per record and the iPhone/Mac pick it up on their next sync).
 */
export async function pushChange(entity: string, id: string, changes: Row): Promise<void> {
  const data = await loadDaveyData()
  const record = data.records.get(`${entity}:${id}`)
  if (!record) throw new Error("This record isn't shared with your household, so it can't be changed here.")
  const payload = { ...record.payload, ...changes }
  const { data: applied, error } = await supabase.rpc('push_household_records', {
    p_household: record.household_id,
    p_records: [{ entity, id, payload, updated_at: new Date().toISOString(), deleted: false }],
  })
  if (error) throw new Error(error.code === '42501' ? 'Your household is read-only right now.' : error.message)
  if (applied === 0) throw new Error('This record was changed on another device. Reload and try again.')
  record.payload = payload
}

/**
 * Adds a manual account the way the app's Add Account does (source manual, starting balance = today's balance; debts
 * are stored negative). It appears in the iPhone/Mac app on their next sync.
 */
export async function createManualAccount(input: { name: string; type: string; balance: number }): Promise<string> {
  const data = await loadDaveyData()
  const household = [...data.records.values()][0]?.household_id
  if (!household) throw new Error('Accounts are shared through your household. Turn on Household Sharing in the Davey app.')
  const id = crypto.randomUUID()
  const cents = Math.round(Math.abs(input.balance) * 100)
  const payload = {
    name: input.name.trim(), nickname: null, type: input.type,
    startingBalance: LIABILITY_TYPES.has(input.type) ? -cents : Math.round(input.balance * 100),
    source: 'manual', externalID: null, mask: null, bankConnectionID: null, isArchived: false, isBusiness: false,
    businessName: '', createdAt: new Date().toISOString(), notes: '', goalTarget: null, goalTargetDate: null, goalStart: null,
  }
  const updated = new Date().toISOString()
  const { error } = await supabase.rpc('push_household_records', {
    p_household: household,
    p_records: [{ entity: 'account', id, payload, updated_at: updated, deleted: false }],
  })
  if (error) throw new Error(error.code === '42501' ? 'Your household is read-only right now.' : error.message)
  data.records.set(`account:${id}`, { household_id: household, entity: 'account', id, payload, updated_at: updated })
  return id
}

/** Davey's All Accounts View (Lens.allAccountsID): budgets made on the web belong to it. */
export const ALL_ACCOUNTS_LENS_ID = 'c1ec84cb-2a5b-465a-88dc-943539790645'

/** Davey's month key (yyyymm) for a date. */
export const monthKey = (d = new Date()) => d.getFullYear() * 100 + d.getMonth() + 1

/**
 * Sets this month's budget for a category: changes the existing budget record, or creates one in All Accounts the way
 * the app does (BudgetService: one budget per category per month and View).
 */
export async function saveMonthlyBudget(categoryName: string, amount: number, existingId?: string): Promise<Row> {
  const data = await loadDaveyData()
  const limit = Math.round(Math.abs(amount) * 100)
  if (existingId && data.records.has(`budget:${existingId}`)) {
    await pushChange('budget', existingId, { limit })
    const row = data.budgets.find((b) => b.id === existingId)
    if (row) row.amount = limit / 100
    return row ?? { id: existingId, category: categoryName, amount: limit / 100 }
  }
  const category = categoryID(data, categoryName)
  if (!category) throw new Error(`"${categoryName}" isn't one of your Davey categories.`)
  const household = [...data.records.values()][0]?.household_id
  if (!household) throw new Error('Budgets are shared through your household. Turn on Household Sharing in the Davey app.')
  const id = crypto.randomUUID()
  const payload = { categoryID: category, lensID: ALL_ACCOUNTS_LENS_ID, limit, monthKey: monthKey() }
  const { error } = await supabase.rpc('push_household_records', {
    p_household: household,
    p_records: [{ entity: 'budget', id, payload, updated_at: new Date().toISOString(), deleted: false }],
  })
  if (error) throw new Error(error.code === '42501' ? 'Your household is read-only right now.' : error.message)
  data.records.set(`budget:${id}`, { household_id: household, entity: 'budget', id, payload, updated_at: new Date().toISOString() })
  const row = { id, category: categoryName, amount: limit / 100, month_key: payload.monthKey, household_id: household }
  data.budgets.push(row)
  return row
}

/** The category record ID for a category name, for writing a transaction's category. */
export function categoryID(data: DaveyData, name: string): string | undefined {
  const want = name.trim().toLowerCase()
  const dining = /^(dining|dining out)$/i.test(name.trim())
  for (const r of data.records.values()) {
    if (r.entity !== 'category' || typeof r.payload.name !== 'string') continue
    const got = r.payload.name.trim()
    if (got.toLowerCase() === want) return r.id
    if (dining && /^(dining|dining out)$/i.test(got)) return r.id
  }
  return undefined
}

export function resetDaveyData() {
  cache = null
}

/** The app's recurring rules (entity "recurring") in the columns `normalizeRecurring` reads. Paused or ended rules
 * are left out; `next_date` is the first occurrence on or after `today`, counted from the start date like the app. */
export function recurringRows(records: HouseholdRecord[], today = localDay(new Date().toISOString())!): Row[] {
  const rows: Row[] = []
  for (const r of records) {
    const p = r.payload
    const start = localDay(p.startDate)
    if (p.isPaused === true || !start) continue
    const frequency = text(p.frequency) ?? 'monthly'
    const end = localDay(p.endDate)
    let next: string | undefined
    for (let n = 0; n < 2000; n++) {
      const d = occurrence(start, frequency, n)
      if (end && d > end) break
      if (d >= today) { next = d; break }
    }
    if (!next) continue
    rows.push({ id: r.id, name: text(p.payee) ?? 'Recurring', amount: Math.abs(minor(p.amount)), frequency, next_date: next, category_id: text(p.categoryID) })
  }
  return rows
}

/** Occurrence n of a schedule starting on `start` (yyyy-mm-dd). Months clamp to the last day, without drift. */
function occurrence(start: string, frequency: string, n: number): string {
  const [y, m, d] = start.split('-').map(Number)
  const pad = (v: number) => String(v).padStart(2, '0')
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const date = new Date(Date.UTC(y, m - 1, d + n * (frequency === 'weekly' ? 7 : 14)))
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
  }
  const months = (m - 1) + n * (frequency === 'yearly' ? 12 : frequency === 'quarterly' ? 3 : 1)
  const year = y + Math.floor(months / 12)
  const month = months % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, last))}`
}
