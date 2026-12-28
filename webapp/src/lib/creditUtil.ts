// Credit-card utilization: per card and overall, pay-down amounts, and a reconstructed trend.
// Hidden and duplicate accounts are already marked hidden by the household adapter.

import { utilization, type UtilizationBand } from './debt'
import type { Account, Transaction } from './schema'

export const UTIL_TARGETS = [30, 10] as const

export interface CardUtilization {
  id: string
  name: string
  balance: number
  limit?: number
  limitSource: 'bank' | 'manual' | 'none'
  pct?: number
  band?: UtilizationBand
  payTo30: number
  payTo10: number
}

export interface OverallUtilization {
  balance: number
  limit: number
  pct?: number
  band?: UtilizationBand
  payTo30: number
  payTo10: number
  missingLimits: number
}

export interface UtilTrendPoint {
  date: string
  pct: number
}

export function creditCards(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.type === 'credit' && !a.hidden)
}

export function effectiveLimit(card: Pick<Account, 'creditLimit'>, manual?: number): { limit?: number; source: CardUtilization['limitSource'] } {
  if (card.creditLimit && card.creditLimit > 0) return { limit: card.creditLimit, source: 'bank' }
  if (manual && manual > 0) return { limit: manual, source: 'manual' }
  return { source: 'none' }
}

/** Dollars to pay so utilization is at or under `targetPct`. Zero when already there or the limit is missing. */
export function payToReach(balance: number, limit: number | undefined, targetPct: number): number {
  if (!limit || limit <= 0) return 0
  const owed = Math.max(0, balance)
  const cap = limit * (targetPct / 100)
  return Math.max(0, Math.round((owed - cap) * 100) / 100)
}

export function cardUtilization(card: Account, manualLimit?: number): CardUtilization {
  const { limit, source } = effectiveLimit(card, manualLimit)
  const u = utilization(card.balance, limit)
  return {
    id: card.id,
    name: card.nickname?.trim() || card.name,
    balance: Math.max(0, card.balance),
    limit,
    limitSource: source,
    pct: u?.pct,
    band: u?.band,
    payTo30: payToReach(card.balance, limit, 30),
    payTo10: payToReach(card.balance, limit, 10),
  }
}

export function overallUtilization(cards: CardUtilization[]): OverallUtilization {
  let balance = 0
  let limit = 0
  let missingLimits = 0
  let allBalance = 0
  for (const card of cards) {
    allBalance += card.balance
    if (card.limit && card.limit > 0) {
      balance += card.balance
      limit += card.limit
    } else missingLimits++
  }
  const u = utilization(balance, limit)
  return {
    balance: allBalance,
    limit,
    pct: u?.pct,
    band: u?.band,
    payTo30: payToReach(balance, limit, 30),
    payTo10: payToReach(balance, limit, 10),
    missingLimits,
  }
}

function accountKeys(card: Account): Set<string> {
  const keys = new Set<string>([card.id])
  if (card.plaidAccountId) keys.add(card.plaidAccountId)
  return keys
}

/**
 * Month-end utilization for the last `months` months, walking back from today's balance
 * with posted transactions on that card. Needs a known limit.
 */
export function utilizationTrend(
  card: Account,
  transactions: Transaction[],
  limit: number | undefined,
  now = new Date(),
  months = 6,
): UtilTrendPoint[] {
  if (!limit || limit <= 0) return []
  const keys = accountKeys(card)
  const posted = transactions.filter((t) => !t.pending && t.accountId && keys.has(t.accountId) && t.date)
  if (posted.length < 2) return []
  const points: UtilTrendPoint[] = []
  let balance = Math.max(0, card.balance)
  const today = isoDay(now)
  // Transactions after a month-end are undone as we walk backward.
  const later = posted.filter((t) => t.date <= today).sort((a, b) => b.date.localeCompare(a.date))
  let i = 0
  for (let back = 0; back < months; back++) {
    const end = monthEnd(now, -back)
    while (i < later.length && later[i].date > end) {
      // Signed amounts: spending is negative. Walking back adds the amount, which undoes a charge or a payment.
      balance += later[i].amount
      i++
    }
    const owed = Math.max(0, balance)
    points.push({ date: end, pct: Math.round((owed / limit) * 1000) / 10 })
  }
  return points.reverse()
}

export function overallTrend(
  cards: Account[],
  transactions: Transaction[],
  limits: Map<string, number>,
  now = new Date(),
  months = 6,
): UtilTrendPoint[] {
  const usable = cards.filter((c) => (limits.get(c.id) ?? c.creditLimit ?? 0) > 0)
  if (!usable.length) return []
  const series = usable.map((card) => utilizationTrend(card, transactions, limits.get(card.id) ?? card.creditLimit, now, months))
  if (series.every((s) => s.length === 0)) return []
  const dates = series.find((s) => s.length)?.map((p) => p.date) ?? []
  return dates.map((date, idx) => {
    let balance = 0
    let limit = 0
    usable.forEach((card, c) => {
      const lim = limits.get(card.id) ?? card.creditLimit ?? 0
      const pct = series[c][idx]?.pct
      if (!lim || pct === undefined) return
      balance += (pct / 100) * lim
      limit += lim
    })
    return { date, pct: limit > 0 ? Math.round((balance / limit) * 1000) / 10 : 0 }
  })
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function monthEnd(now: Date, offset: number): string {
  const d = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0)
  const today = isoDay(now)
  const end = isoDay(d)
  return end > today ? today : end
}
