import { describe, expect, it } from 'vitest'
import { DEFAULT_TIME_ZONE, dayInZone, isTimeZone } from './timezone'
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
})
