import type { BankConnection } from './tables'

/** Connections older than this many days, or waiting on a new login, count as stale. */
export const STALE_SYNC_DAYS = 2

const CHECK_KEY = 'davey.refresh.checked'

export interface RefreshCheck {
  itemId: string
  at: string
  outcome: 'updated' | 'stale' | 'needsReconnect' | 'failed' | 'institutionDown'
}

export function daysSince(iso: string | undefined, now = Date.now()): number | undefined {
  if (!iso) return undefined
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return undefined
  return (now - t) / 86_400_000
}

function readChecks(): RefreshCheck[] {
  try { return JSON.parse(localStorage.getItem(CHECK_KEY) ?? '[]') as RefreshCheck[] } catch { return [] }
}

function writeChecks(rows: RefreshCheck[]) {
  try { localStorage.setItem(CHECK_KEY, JSON.stringify(rows)) } catch { /* private window */ }
}

/** Remember a refresh that reached the bank. A stale cache with no error still counts as a successful check. */
export function rememberRefreshCheck(itemId: string, outcome: RefreshCheck['outcome'], at = new Date().toISOString()): void {
  if (!itemId) return
  const next = readChecks().filter((r) => r.itemId !== itemId)
  next.push({ itemId, at, outcome })
  writeChecks(next)
}

export function lastRefreshCheck(itemId: string | undefined): RefreshCheck | undefined {
  if (!itemId) return undefined
  return readChecks().find((r) => r.itemId === itemId)
}

/** Tests only. */
export function resetRefreshChecks() {
  try { localStorage.removeItem(CHECK_KEY) } catch { /* private window */ }
}

function laterStamp(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b
  if (!b) return a
  return Date.parse(a) >= Date.parse(b) ? a : b
}

export function isStaleConnection(c: BankConnection, now = Date.now()): boolean {
  if (c.health === 'needs_reauth' || c.health === 'pending_expiration' || c.health === 'error') return true
  const check = lastRefreshCheck(c.itemId)
  // A refresh that answered stale with no login or error is not a warning: the bank simply had nothing new.
  if (check && (check.outcome === 'stale' || check.outcome === 'updated')) {
    const checkedAge = daysSince(check.at, now)
    if (checkedAge !== undefined && checkedAge <= STALE_SYNC_DAYS) return false
  }
  const age = daysSince(laterStamp(c.lastSynced, check?.at), now)
  return age === undefined || age > STALE_SYNC_DAYS
}

export function staleConnections(list: BankConnection[], now = Date.now()): BankConnection[] {
  return list.filter((c) => isStaleConnection(c, now))
}

export function staleSyncMessage(list: BankConnection[], now = Date.now()): string | null {
  const stale = staleConnections(list, now)
  if (!stale.length) return null
  const reauth = stale.filter((c) => c.health === 'needs_reauth' || c.health === 'pending_expiration')
  if (reauth.length && reauth.length === stale.length) {
    return reauth.length === 1 ? `${reauth[0].institution} needs you to sign in again.` : `${reauth.length} banks need you to sign in again.`
  }
  if (reauth.length) return `${stale.length} banks haven't synced recently. ${reauth.length} need a new sign-in.`
  return stale.length === 1 ? `${stale[0].institution} hasn't synced in over ${STALE_SYNC_DAYS} days.` : `${stale.length} banks haven't synced in over ${STALE_SYNC_DAYS} days.`
}

/** Quiet note for a bank whose last refresh was stale and healthy. Empty when nothing to say. */
export function staleQuietNote(list: BankConnection[], now = Date.now()): string | null {
  const quiet = list.filter((c) => {
    if (c.health !== 'ok') return false
    const check = lastRefreshCheck(c.itemId)
    if (!check || check.outcome !== 'stale') return false
    const age = daysSince(check.at, now)
    return age !== undefined && age <= STALE_SYNC_DAYS
  })
  if (!quiet.length) return null
  return quiet.length === 1 ? `${quiet[0].institution} has no new data.` : `${quiet.length} banks have no new data.`
}
