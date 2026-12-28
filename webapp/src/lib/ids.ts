/** Case-insensitive key for Davey record IDs. iOS wrote UUIDs in uppercase; the web stores them lowercase. */
export function idKey(id: unknown): string {
  return typeof id === 'string' ? id.toLowerCase() : ''
}

export function sameId(a: unknown, b: unknown): boolean {
  const left = idKey(a)
  return left !== '' && left === idKey(b)
}
