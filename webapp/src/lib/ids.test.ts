import { describe, expect, it } from 'vitest'
import { idKey, sameId } from './ids'

describe('id matching', () => {
  it('treats uppercase iOS UUIDs as the same record', () => {
    expect(sameId('27D6D718-E44B-43D0-A1E1-284051D77472', '27d6d718-e44b-43d0-a1e1-284051d77472')).toBe(true)
    expect(idKey('ABC')).toBe('abc')
    expect(sameId('', 'abc')).toBe(false)
  })
})
