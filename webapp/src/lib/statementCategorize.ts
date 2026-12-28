import { normalizePayee } from './statementDedupe'

export interface HistoryTx {
  payee: string
  category?: string
}

const KEYWORDS: [RegExp, string][] = [
  [/payroll|direct dep|salary/i, 'Paycheck'],
  [/whole foods|trader joe|safeway|kroger|grocery/i, 'Groceries'],
  [/starbucks|restaurant|cafe|doordash|uber eats/i, 'Dining Out'],
  [/shell|chevron|exxon|gas /i, 'Gas'],
  [/netflix|spotify|adobe|hulu/i, 'Subscriptions'],
  [/interest/i, 'Other Income'],
]

export function categorize(payee: string, history: HistoryTx[], categoryNames: Set<string>, hint?: string): string | undefined {
  const key = normalizePayee(payee)
  const votes = new Map<string, number>()
  for (const h of history) {
    if (!h.category || h.category === 'Uncategorized') continue
    if (normalizePayee(h.payee) === key) votes.set(h.category, (votes.get(h.category) ?? 0) + 1)
  }
  const top = [...votes].sort((a, b) => b[1] - a[1])[0]
  if (top) return top[0]
  if (hint) {
    const hit = [...categoryNames].find((c) => c.toLowerCase() === hint.toLowerCase())
    if (hit) return hit
  }
  for (const [re, name] of KEYWORDS) {
    if (re.test(payee) && categoryNames.has(name)) return name
  }
  return undefined
}
