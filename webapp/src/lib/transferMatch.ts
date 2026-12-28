import { idKey } from './ids'

export interface TransferAccount {
  id: string
  name: string
  mask?: string
  type?: string
}

export interface TransferTx {
  id: string
  accountId: string
  date: string
  amountCents: number
  payee: string
  category?: string
  transferPeerID?: string
}

export interface TransferPair {
  outId: string
  inId: string
  outAccountId: string
  inAccountId: string
  amountCents: number
}

export interface TransferReview {
  id: string
  reason: string
}

const DAY = 86_400_000
const TRANSFER_LIKE = /transfer|xfer|online transfer|payment thank you|autopay|card payment|payment to chase|to sav|from chk|from checking|to checking|loan payment|mortgage payment|acct_xfer/i

export function looksLikeTransfer(payee: string, category?: string): boolean {
  return TRANSFER_LIKE.test(`${category ?? ''} ${payee}`)
}

function daysBetween(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`)
  const db = Date.parse(`${b}T00:00:00Z`)
  if (!Number.isFinite(da) || !Number.isFinite(db)) return 99
  return Math.abs(da - db) / DAY
}

function mentionsMask(payee: string, mask?: string): boolean {
  if (!mask) return false
  const last = mask.replace(/\D/g, '').slice(-4)
  return last.length === 4 && payee.includes(last)
}

function scorePair(a: TransferTx, b: TransferTx, accounts: Map<string, TransferAccount>): number {
  if (idKey(a.accountId) === idKey(b.accountId)) return 0
  if (a.amountCents !== -b.amountCents || a.amountCents === 0) return 0
  const days = daysBetween(a.date, b.date)
  if (days > 4) return 0
  const accA = accounts.get(idKey(a.accountId))
  const accB = accounts.get(idKey(b.accountId))
  let score = 1
  if (days === 0) score += 2
  else if (days <= 2) score += 1
  if (looksLikeTransfer(a.payee, a.category) || looksLikeTransfer(b.payee, b.category)) score += 3
  if (mentionsMask(a.payee, accB?.mask) || mentionsMask(b.payee, accA?.mask)) score += 3
  if (accA?.name && b.payee.toLowerCase().includes(accA.name.toLowerCase().slice(0, 8))) score += 1
  if (accB?.name && a.payee.toLowerCase().includes(accB.name.toLowerCase().slice(0, 8))) score += 1
  return score
}

/**
 * Pair opposite amounts on different household accounts. Ambiguous ties stay
 * unmatched so they can be reviewed instead of guessed.
 */
export function matchTransfers(transactions: TransferTx[], accounts: TransferAccount[]): { pairs: TransferPair[]; review: TransferReview[] } {
  const acc = new Map(accounts.map((a) => [idKey(a.id), a]))
  const open = transactions.filter((t) => !t.transferPeerID)
  const used = new Set<string>()
  const pairs: TransferPair[] = []

  const candidates: { a: TransferTx; b: TransferTx; score: number }[] = []
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const score = scorePair(open[i], open[j], acc)
      if (score >= 4) candidates.push({ a: open[i], b: open[j], score })
    }
  }
  candidates.sort((x, y) => y.score - x.score)

  const bestFor = new Map<string, { other: string; score: number; tie: boolean }>()
  for (const c of candidates) {
    for (const [id, other] of [[c.a.id, c.b.id], [c.b.id, c.a.id]] as const) {
      const prev = bestFor.get(id)
      if (!prev || c.score > prev.score) bestFor.set(id, { other, score: c.score, tie: false })
      else if (c.score === prev.score && prev.other !== other) bestFor.set(id, { ...prev, tie: true })
    }
  }

  for (const c of candidates) {
    if (used.has(c.a.id) || used.has(c.b.id)) continue
    const left = bestFor.get(c.a.id)
    const right = bestFor.get(c.b.id)
    if (!left || !right || left.tie || right.tie) continue
    if (left.other !== c.b.id || right.other !== c.a.id) continue
    const out = c.a.amountCents < 0 ? c.a : c.b
    const inn = out === c.a ? c.b : c.a
    used.add(c.a.id)
    used.add(c.b.id)
    pairs.push({
      outId: out.id, inId: inn.id, outAccountId: out.accountId, inAccountId: inn.accountId,
      amountCents: Math.abs(out.amountCents),
    })
  }

  const review: TransferReview[] = []
  for (const t of open) {
    if (used.has(t.id) || t.transferPeerID) continue
    if (looksLikeTransfer(t.payee, t.category)) review.push({ id: t.id, reason: 'Looks like a transfer' })
  }
  return { pairs, review }
}

export function accountLabel(accounts: TransferAccount[], id: string): string {
  const a = accounts.find((x) => idKey(x.id) === idKey(id))
  if (!a) return 'another account'
  const mask = a.mask ? ` ••${a.mask.slice(-4)}` : ''
  return `${a.name}${mask}`
}
