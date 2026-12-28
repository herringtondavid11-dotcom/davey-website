import type { BankConnection } from './tables'

/** Connections older than this many days, or waiting on a new login, count as stale. */
export const STALE_SYNC_DAYS = 2

export function daysSince(iso: string | undefined, now = Date.now()): number | undefined {
  if (!iso) return undefined
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return undefined
  return (now - t) / 86_400_000
}

export function isStaleConnection(c: BankConnection, now = Date.now()): boolean {
  if (c.health === 'needs_reauth' || c.health === 'pending_expiration' || c.health === 'error') return true
  const age = daysSince(c.lastSynced, now)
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
