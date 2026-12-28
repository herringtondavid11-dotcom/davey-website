/** True when the first and last yyyy-mm-dd (or ISO) labels span more than 12 months. */
export function spansOverYear(dates: string[]): boolean {
  if (dates.length < 2) return false
  const a = dates[0].slice(0, 10)
  const b = dates[dates.length - 1].slice(0, 10)
  const start = Date.parse(`${a}T12:00:00Z`)
  const end = Date.parse(`${b}T12:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false
  return end - start > 366 * 86_400_000
}

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: '2-digit' })

/** Axis label: include a 2-digit year when the series covers more than a year. */
export function axisDayLabel(isoDate: string, withYear: boolean): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return isoDate
  return (withYear ? DAY_YEAR : DAY).format(d)
}
