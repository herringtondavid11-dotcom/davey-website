import { describe, expect, it } from 'vitest'
import { mfaErrorMessage, needsMfaChallenge } from './mfa'

describe('MFA challenge gate', () => {
  it('asks for a code only when a verified factor still needs aal2', () => {
    expect(needsMfaChallenge('aal1', 'aal2')).toBe(true)
    expect(needsMfaChallenge('aal1', 'aal1')).toBe(false)
    expect(needsMfaChallenge('aal2', 'aal2')).toBe(false)
    expect(needsMfaChallenge(null, null)).toBe(false)
  })
  it('explains a wrong or expired authenticator code', () => {
    expect(mfaErrorMessage({ code: 'mfa_verification_failed' })).toMatch(/didn't match/)
    expect(mfaErrorMessage({ code: 'mfa_challenge_expired' })).toMatch(/expired/)
    expect(mfaErrorMessage({ message: 'network down' })).toBe('network down')
  })
})
