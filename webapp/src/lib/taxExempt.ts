const KEY = 'davey.taxExempt'

/** VA disability, CRSC and similar benefits are tax-exempt unless the user says otherwise. */
export function defaultTaxExempt(name: string): boolean {
  return /\b(va\s*disability|veterans?\s+affairs|crsc|combat[- ]related|disability\s+compensation)\b/i.test(name)
}

function readMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, boolean> : {}
  } catch {
    return {}
  }
}

export function isTaxExempt(id: string, name: string): boolean {
  const stored = readMap()[id]
  return stored === undefined ? defaultTaxExempt(name) : stored
}

export function setTaxExempt(id: string, exempt: boolean): void {
  const next = { ...readMap(), [id]: exempt }
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private window */ }
}
