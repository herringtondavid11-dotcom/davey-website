// Manual credit limits for cards the bank did not report.
// Table: supabase-changes/migrations/20261228_account_credit_limits.sql
// Until that table exists, limits stay in localStorage on this browser.

import { supabase } from './supabase'

export interface CreditLimitLoad {
  householdId: string
  limits: Record<string, number>
  storage: 'table' | 'local'
}

const LOCAL_PREFIX = 'davey.creditLimit.'

function localKey(householdId: string): string {
  return LOCAL_PREFIX + (householdId || 'local')
}

export function readLocalLimits(householdId: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(localKey(householdId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const n = Number(value)
      if (id && Number.isFinite(n) && n > 0) out[id] = n
    }
    return out
  } catch {
    return {}
  }
}

export function writeLocalLimits(householdId: string, limits: Record<string, number>) {
  try {
    localStorage.setItem(localKey(householdId), JSON.stringify(limits))
  } catch {
    // Private mode still keeps the in-memory value for this visit.
  }
}

function schemaMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const message = error.message ?? ''
  return error.code === 'PGRST205' || error.code === '42P01' || /schema cache|could not find the table|does not exist/i.test(message)
}

async function householdId(): Promise<string> {
  const members = await supabase.from('household_members').select('household_id').limit(1)
  if (members.error) return ''
  return (members.data?.[0]?.household_id as string | undefined) ?? ''
}

export async function loadCreditLimits(): Promise<CreditLimitLoad> {
  const id = await householdId()
  const local = readLocalLimits(id)
  if (!id) return { householdId: '', limits: local, storage: 'local' }
  const table = await supabase.from('account_credit_limits').select('account_id,credit_limit').eq('household_id', id)
  if (table.error) {
    if (schemaMissing(table.error)) return { householdId: id, limits: local, storage: 'local' }
    return { householdId: id, limits: local, storage: 'local' }
  }
  const limits = { ...local }
  for (const row of table.data ?? []) {
    const accountId = String((row as { account_id?: unknown }).account_id ?? '')
    const n = Number((row as { credit_limit?: unknown }).credit_limit)
    if (accountId && Number.isFinite(n) && n > 0) limits[accountId] = n
  }
  return { householdId: id, limits, storage: 'table' }
}

export async function saveCreditLimit(
  householdId: string,
  accountId: string,
  limit: number,
  storage: 'table' | 'local',
): Promise<{ storage: 'table' | 'local'; error: string }> {
  const n = Math.round(limit * 100) / 100
  if (!(n > 0) || !accountId) return { storage, error: 'Enter a limit above zero.' }
  const next = { ...readLocalLimits(householdId), [accountId]: n }
  writeLocalLimits(householdId, next)
  if (!householdId || storage === 'local') return { storage: 'local', error: '' }

  const existing = await supabase.from('account_credit_limits')
    .select('id')
    .eq('household_id', householdId)
    .eq('account_id', accountId)
    .limit(1)
  if (existing.error) {
    if (schemaMissing(existing.error)) return { storage: 'local', error: '' }
    return { storage: 'table', error: "Couldn't save this limit." }
  }
  const row = existing.data?.[0] as { id?: string } | undefined
  const write = row?.id
    ? supabase.from('account_credit_limits').update({ credit_limit: n, updated_at: new Date().toISOString() }).eq('id', row.id)
    : supabase.from('account_credit_limits').insert({ household_id: householdId, account_id: accountId, credit_limit: n })
  const { error } = await write
  if (error) {
    if (schemaMissing(error)) return { storage: 'local', error: '' }
    if (error.code === '42501' || /row-level security/i.test(error.message ?? '')) {
      return { storage: 'table', error: 'Your household is read-only right now.' }
    }
    return { storage: 'table', error: "Couldn't save this limit." }
  }
  return { storage: 'table', error: '' }
}
