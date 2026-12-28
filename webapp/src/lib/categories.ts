/** Display name for a spending category. "Dining" and "Dining Out" are the same bucket. */
export function canonicalCategory(name?: string | null): string {
  const trimmed = name?.trim()
  if (!trimmed) return 'Uncategorized'
  if (/^dining(\s+out)?$/i.test(trimmed)) return 'Dining Out'
  return trimmed
}

export function sameCategory(a?: string | null, b?: string | null): boolean {
  return canonicalCategory(a).toLowerCase() === canonicalCategory(b).toLowerCase()
}
