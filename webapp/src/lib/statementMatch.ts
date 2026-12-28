import { lastFour, type ParsedStatement, type StatementKind } from './statementParse'

export interface MatchAccount {
  id: string
  name: string
  nickname?: string
  mask?: string
  type: string
  subtype?: string
  institution?: string
}

export interface AccountMatch {
  accountId?: string
  score: number
  reason: string
}

function typeFits(kind: StatementKind, account: MatchAccount): boolean {
  const t = `${account.type} ${account.subtype ?? ''}`.toLowerCase()
  if (kind === 'card') return /credit/.test(t)
  if (kind === 'loan' || kind === 'tax1098') return /loan|mortgage/.test(t)
  if (kind === 'tax1099int') return /saving|checking|depository|cash/.test(t)
  if (kind === 'bank') return /checking|saving|depository|cash/.test(t)
  return true
}

export function matchAccount(parsed: ParsedStatement, accounts: MatchAccount[], filename = ''): AccountMatch {
  const mask = parsed.accountMask ?? lastFour(parsed.accountNumber) ?? lastFour(filename)
  const inst = (parsed.institution ?? '').toLowerCase()
  let best: AccountMatch = { score: 0, reason: 'Pick an account' }
  for (const a of accounts) {
    let score = 0
    const reasons: string[] = []
    const aMask = lastFour(a.mask) ?? lastFour(a.name) ?? lastFour(a.nickname)
    if (mask && aMask && mask === aMask) { score += 6; reasons.push(`••${mask}`) }
    if (inst && (a.institution ?? '').toLowerCase().includes(inst)) { score += 3; reasons.push(a.institution ?? inst) }
    if (inst && `${a.name} ${a.nickname ?? ''}`.toLowerCase().includes(inst)) { score += 1 }
    if (typeFits(parsed.kind, a)) score += 2
    else score -= 2
    if (score > best.score) best = { accountId: a.id, score, reason: reasons.join(' · ') || a.name }
  }
  if (best.score < 6) return { score: best.score, reason: mask ? `No account ending ${mask}` : 'Pick an account' }
  return best
}
