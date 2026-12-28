/** Household default: Arizona does not observe daylight saving, so a missing zone shows times an hour off in winter
 * for a Pacific browser and in summer for a Mountain browser. */
export const DEFAULT_TIME_ZONE = 'America/Phoenix'

const KEY = 'davey.timeZone'

export const TIME_ZONES = [
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'UTC',
] as const

export function isTimeZone(value: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function readTimeZone(): string {
  try {
    const stored = localStorage.getItem(KEY)
    if (stored && isTimeZone(stored)) return stored
  } catch { /* private window */ }
  return DEFAULT_TIME_ZONE
}

export function writeTimeZone(zone: string): void {
  if (!isTimeZone(zone)) return
  try { localStorage.setItem(KEY, zone) } catch { /* private window */ }
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>()

/** yyyy-mm-dd of an instant in `timeZone`. One formatter per zone: transaction lists call this once per row. */
export function dayInZone(iso: string, timeZone = readTimeZone()): string | undefined {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return undefined
  let formatter = dayFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    dayFormatters.set(timeZone, formatter)
  }
  const parts = formatter.formatToParts(d)
  const get = (type: string) => parts.find((p) => p.type === type)?.value
  const y = get('year'), m = get('month'), day = get('day')
  return y && m && day ? `${y}-${m}-${day}` : undefined
}
