import { normalizePayee } from './statementDedupe'

export interface CategoryHistoryTx {
  payee: string
  amountCents: number
  category?: string
}

const RENT_DEPOSIT = /\brent\b/i
const FEE = /\b(fee|service charge|maintenance fee|wire transfer out)\b/i
const SUBSCRIPTION = /\b(legalzoom|godaddy|wordpress|ring|netflix|spotify|adobe)\b/i
const HOME_STORE = /\b(home depot|sherwin[- ]?williams|lowe'?s)\b/i
const INTEREST = /\binterest\b/i
const LOAN_PAY = /\b(goodleap|good leap)\b/i
const LANDLORD_FEE = /\bavail(\.co)?\b/i

function usable(category: string | undefined): category is string {
  return !!category && category !== 'Uncategorized'
}

function topVote(votes: Map<string, number>): string | undefined {
  return [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
}

function pickExisting(name: string, categoryNames: Set<string>): string | undefined {
  if (categoryNames.has(name)) return name
  const hit = [...categoryNames].find((c) => c.toLowerCase() === name.toLowerCase())
  return hit
}

/**
 * Display-only category for a row the household never stored. History wins (same payee and amount, then same
 * payee). Rules cover repeating household patterns such as rent deposits. Nothing is written back.
 */
export function inferDisplayCategory(
  payee: string,
  amountCents: number,
  history: CategoryHistoryTx[],
  categoryNames: Set<string>,
): string | undefined {
  const key = normalizePayee(payee)
  const byPayeeAmount = new Map<string, number>()
  const byPayee = new Map<string, number>()
  for (const h of history) {
    if (!usable(h.category)) continue
    if (normalizePayee(h.payee) !== key) continue
    byPayee.set(h.category, (byPayee.get(h.category) ?? 0) + 1)
    if (h.amountCents === amountCents) byPayeeAmount.set(h.category, (byPayeeAmount.get(h.category) ?? 0) + 1)
  }
  const fromHistory = topVote(byPayeeAmount) ?? topVote(byPayee)
  if (fromHistory) return fromHistory

  if (amountCents > 0 && RENT_DEPOSIT.test(payee)) return 'Rental Income'
  if (amountCents > 0 && INTEREST.test(payee)) return pickExisting('Other Income', categoryNames) ?? 'Other Income'
  if (FEE.test(payee)) return pickExisting('Miscellaneous', categoryNames) ?? pickExisting('Fees', categoryNames)
  if (SUBSCRIPTION.test(payee)) return pickExisting('Subscriptions', categoryNames)
  if (HOME_STORE.test(payee)) return pickExisting('Shopping', categoryNames) ?? pickExisting('Home', categoryNames)
  if (LOAN_PAY.test(payee)) return pickExisting('Debt Payment', categoryNames) ?? pickExisting('Loan Interest', categoryNames)
  if (LANDLORD_FEE.test(payee)) return pickExisting('Miscellaneous', categoryNames)
  return undefined
}
