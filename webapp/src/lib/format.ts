import type { Account } from './schema'
import { readTimeZone } from './timezone'

const formatters = new Map<string, Intl.NumberFormat>()
export function money(value: number, currency = 'USD', opts: { sign?: boolean } = {}): string {
  const key = currency + (opts.sign ? '+' : '')
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat('en-US', { style: 'currency', currency, signDisplay: opts.sign ? 'exceptZero' : 'auto' })
    formatters.set(key, f)
  }
  return f.format(value)
}

export function displayName(a: Pick<Account, 'nickname' | 'name'>): string {
  return a.nickname?.trim() || a.name
}

export function maskLabel(mask?: string): string {
  if (!mask) return ''
  return '•••• ' + mask.slice(-4)
}

/** "2026-10-21" → "Oct 21" (or "Oct 21, 2025" outside the current year). Dates are calendar dates, not instants. */
export function shortDate(iso: string, now = new Date()): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return (y !== now.getFullYear() ? DAY_YEAR : DAY).format(new Date(y, m - 1, d))
}

/** Always includes the year: "Oct 31, 2026". */
export function shortDateYear(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return DAY_YEAR.format(new Date(y, m - 1, d))
}

// Shared formatters: toLocaleDateString with options builds a new formatter on every call (slow in long lists).
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

export function typeLabel(type: string): string {
  const labels: Record<string, string> = {
    depository: 'Cash',
    credit: 'Credit cards',
    loan: 'Loans',
    investment: 'Investments',
    brokerage: 'Investments',
    other: 'Other',
  }
  return labels[type] ?? type.charAt(0).toUpperCase() + type.slice(1)
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>()
const dateTimeYearFormatters = new Map<string, Intl.DateTimeFormat>()
const timeFormatters = new Map<string, Intl.DateTimeFormat>()

function zoned(map: Map<string, Intl.DateTimeFormat>, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = timeZone
  let formatter = map.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone })
    map.set(key, formatter)
  }
  return formatter
}

export function shortDateTime(iso: string, timeZone = readTimeZone()): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return zoned(dateTimeFormatters, timeZone, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
}

/** Sync timestamps with the year, plus a short age: "Nov 1, 2026, 4:38 PM · 52 days ago". */
export function syncStamp(iso: string, now = new Date(), timeZone = readTimeZone()): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  const stamp = zoned(dateTimeYearFormatters, timeZone, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000)
  if (days <= 0) return stamp
  if (days === 1) return `${stamp} · 1 day ago`
  return `${stamp} · ${days} days ago`
}

export function shortTime(iso: string, timeZone = readTimeZone()): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return zoned(timeFormatters, timeZone, { hour: 'numeric', minute: '2-digit' }).format(d)
}

export function percentText(v: number, digits = 0): string {
  return `${v.toFixed(digits)}%`
}

/** Signed percent for change badges. Values under 1% keep two decimals so +0.04% is not shown as +0%. */
export function changePercent(fraction: number): string {
  const pct = fraction * 100
  if (!Number.isFinite(pct) || pct === 0) return '0%'
  if (Math.abs(pct) < 1) return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
  const rounded = Math.round(pct)
  if (rounded === 0) return '0%'
  return `${rounded > 0 ? '+' : ''}${rounded}%`
}

const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const wholeSigned = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, signDisplay: 'exceptZero' })
/** Whole dollars, for summary tables and chart labels. */
export function moneyWhole(v: number, opts: { sign?: boolean } = {}): string {
  return (opts.sign ? wholeSigned : whole).format(Math.round(v))
}
