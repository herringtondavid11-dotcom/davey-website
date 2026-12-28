import { idKey } from './ids'
import type { ParsedTx } from './statementParse'

export interface ExistingTx {
  id: string
  accountId: string
  date: string
  amountCents: number
  payee: string
  externalID?: string
  pending?: boolean
}

export type DedupeStatus = 'new' | 'duplicate' | 'possible'

export interface DedupeRow {
  tx: ParsedTx
  status: DedupeStatus
  matchId?: string
  reason?: string
}

const DAY = 86_400_000

export function normalizePayee(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bpending\b/g, ' ')
    .replace(/\b(pos|debit|checkcard|check card|purchase|visa|mc|ach|web|recurring)\b/g, ' ')
    .replace(/#\d+/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function fingerprint(accountId: string, tx: Pick<ParsedTx, 'date' | 'amountCents' | 'description'>): string {
  return `${idKey(accountId)}|${tx.amountCents}|${normalizePayee(tx.description)}|${tx.date}`
}

function daysBetween(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`)
  const db = Date.parse(`${b}T00:00:00Z`)
  if (!Number.isFinite(da) || !Number.isFinite(db)) return 99
  return Math.abs(da - db) / DAY
}

function tokens(s: string): Set<string> {
  return new Set(normalizePayee(s).split(' ').filter((t) => t.length > 1))
}

export function payeeScore(a: string, b: string): number {
  const na = normalizePayee(a)
  const nb = normalizePayee(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  if (na.includes(nb) || nb.includes(na)) return 0.86
  const ta = tokens(a)
  const tb = tokens(b)
  if (!ta.size || !tb.size) return 0
  let hit = 0
  for (const t of ta) if (tb.has(t)) hit++
  return hit / Math.max(ta.size, tb.size)
}

function bankIds(tx: ExistingTx): string[] {
  const raw = tx.externalID?.trim()
  if (!raw) return []
  const ids = [raw]
  if (raw.startsWith('stmt:')) ids.push(raw.slice(5))
  else ids.push(`stmt:${raw}`)
  return ids
}

/**
 * Match incoming rows to existing history. Bank ID wins. Else same amount and
 * close date with a similar payee is a duplicate and is dropped. Only a weak
 * payee overlap stays in review. Existing rows are claimed 1:1 so two identical
 * same-day purchases stay two rows.
 */
export function classifyImport(accountId: string, incoming: ParsedTx[], existing: ExistingTx[]): DedupeRow[] {
  const pool = existing.filter((t) => idKey(t.accountId) === idKey(accountId))
  const claimed = new Set<string>()
  const byBank = new Map<string, ExistingTx>()
  for (const t of pool) for (const id of bankIds(t)) byBank.set(id, t)

  return incoming.map((tx) => {
    if (tx.bankId) {
      const hit = byBank.get(tx.bankId) ?? byBank.get(`stmt:${tx.bankId}`)
      if (hit && !claimed.has(hit.id)) {
        claimed.add(hit.id)
        return { tx, status: 'duplicate' as const, matchId: hit.id, reason: 'Bank ID' }
      }
    }
    const sameAmount = pool.filter((t) => !claimed.has(t.id) && t.amountCents === tx.amountCents)
    const exact = sameAmount
      .map((t) => ({ t, days: daysBetween(t.date, tx.date), score: payeeScore(t.payee, tx.description) }))
      .filter((x) => x.days <= 3 && x.score >= 0.86)
      .sort((a, b) => a.days - b.days || b.score - a.score)[0]
    if (exact) {
      claimed.add(exact.t.id)
      return { tx, status: 'duplicate' as const, matchId: exact.t.id, reason: 'Same amount, date and payee' }
    }
    const similar = sameAmount
      .map((t) => ({ t, days: daysBetween(t.date, tx.date), score: payeeScore(t.payee, tx.description) }))
      .filter((x) => x.days <= 5 && x.score >= 0.4)
      .sort((a, b) => a.days - b.days || b.score - a.score)[0]
    if (similar) {
      claimed.add(similar.t.id)
      return { tx, status: 'duplicate' as const, matchId: similar.t.id, reason: 'Same amount, close date and similar payee' }
    }
    const possible = sameAmount
      .map((t) => ({ t, days: daysBetween(t.date, tx.date), score: payeeScore(t.payee, tx.description) }))
      .filter((x) => x.days <= 5 && x.score >= 0.2 && x.score < 0.4)
      .sort((a, b) => a.days - b.days || b.score - a.score)[0]
    if (possible) {
      claimed.add(possible.t.id)
      return { tx, status: 'possible' as const, matchId: possible.t.id, reason: 'Close date or payee' }
    }
    return { tx, status: 'new' as const }
  })
}

export function dedupeCounts(rows: DedupeRow[]) {
  return {
    neu: rows.filter((r) => r.status === 'new').length,
    duplicate: rows.filter((r) => r.status === 'duplicate').length,
    possible: rows.filter((r) => r.status === 'possible').length,
  }
}
