import { beforeEach, describe, expect, it } from 'vitest'
import { readLocalLimits, writeLocalLimits } from './creditLimitsApi'

describe('manual credit limits', () => {
  beforeEach(() => localStorage.clear())

  it('stores a limit per account in this browser', () => {
    writeLocalLimits('hh-1', { 'acc-9': 2500 })
    expect(readLocalLimits('hh-1')).toEqual({ 'acc-9': 2500 })
    expect(readLocalLimits('hh-2')).toEqual({})
  })
})
