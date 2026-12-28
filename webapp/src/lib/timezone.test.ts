import { describe, expect, it } from 'vitest'
import { DEFAULT_TIME_ZONE, calendarDay, dayInZone, isTimeZone, storeCalendarDay } from './timezone'
import { shortDateTime } from './format'

describe('display time zone', () => {
  it('defaults to America/Phoenix and rejects unknown zones', () => {
    expect(DEFAULT_TIME_ZONE).toBe('America/Phoenix')
    expect(isTimeZone('America/Phoenix')).toBe(true)
    expect(isTimeZone('Not/AZone')).toBe(false)
  })

  it('formats an instant in Phoenix, not the browser zone', () => {
    // 2026-12-27 06:30 UTC is 11:30 PM on Dec 26 in Phoenix (UTC-7, no DST).
    expect(shortDateTime('2026-12-27T06:30:00Z')).toMatch(/Dec 26/)
    expect(shortDateTime('2026-12-27T06:30:00Z')).toMatch(/11:30/)
    expect(dayInZone('2026-12-27T06:30:00Z', 'America/Phoenix')).toBe('2026-12-26')
    expect(dayInZone('2026-12-27T07:00:00Z', 'America/Phoenix')).toBe('2026-12-27')
  })

  it('reads transaction timestamps as calendar days, including month boundaries', () => {
    const stamps = [
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T06:00:00.000Z',
      '2026-12-01T07:00:00.000Z',
      '2026-12-01T08:00:00.000Z',
      '2026-12-01T12:00:00.000Z',
    ]
    for (const stamp of stamps) expect(calendarDay(stamp)).toBe('2026-12-01')
    expect(dayInZone('2026-12-01T00:00:00.000Z', 'America/Phoenix')).toBe('2026-11-30')
    expect(dayInZone('2026-12-01T06:00:00.000Z', 'America/Phoenix')).toBe('2026-11-30')
    expect(calendarDay('2026-01-01T06:00:00.000Z')).toBe('2026-01-01')
    expect(storeCalendarDay('2026-12-01')).toBe('2026-12-01T12:00:00.000Z')
    expect(calendarDay(undefined)).toBeUndefined()
  })
})
