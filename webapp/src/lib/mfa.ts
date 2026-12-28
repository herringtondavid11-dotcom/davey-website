// Opt-in TOTP (authenticator app) through Supabase Auth MFA. Unverified leftovers are removed only
// for the signed-in user's own session. Nothing here forces enrollment.
import { supabase } from './supabase'

export const AUTHENTICATOR_NAME = 'Davey authenticator'

export type TotpFactor = {
  id: string
  friendly_name?: string
  factor_type: string
  status: 'verified' | 'unverified'
}

export function needsMfaChallenge(currentLevel: string | null | undefined, nextLevel: string | null | undefined): boolean {
  return nextLevel === 'aal2' && currentLevel !== 'aal2'
}

export function mfaErrorMessage(error: { code?: string; message?: string } | null | undefined, fallback = "That code didn't work. Try the current code from your authenticator app."): string {
  const code = error?.code ?? ''
  const message = error?.message ?? ''
  if (code === 'mfa_verification_failed' || /invalid totp/i.test(message)) {
    return "That code didn't match. Enter the current 6-digit code from your authenticator app."
  }
  if (code === 'mfa_challenge_expired' || /challenge.*expired/i.test(message)) {
    return 'That code expired. Enter the newest code from your authenticator app.'
  }
  if (code === 'over_request_rate_limit' || /rate limit/i.test(message)) {
    return 'Too many tries. Wait a minute, then try again.'
  }
  if (code === 'mfa_factor_name_conflict') {
    return 'An unfinished authenticator setup is still on this account. Start setup again to replace it.'
  }
  return message || fallback
}

export async function assuranceNeedsChallenge(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error || !data) return false
  return needsMfaChallenge(data.currentLevel, data.nextLevel)
}

export async function listTotpFactors(): Promise<TotpFactor[]> {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) throw error
  return (data?.all ?? []).filter((f) => f.factor_type === 'totp') as TotpFactor[]
}

/** Drop this user's unfinished TOTP setups so a new QR can be created. Verified factors stay. */
export async function clearUnverifiedTotp(): Promise<void> {
  const factors = await listTotpFactors()
  for (const factor of factors) {
    if (factor.status !== 'unverified') continue
    const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
    if (error) throw error
  }
}

export async function startTotpEnrollment(): Promise<{ factorId: string; qr: string; secret: string }> {
  await clearUnverifiedTotp()
  let enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: AUTHENTICATOR_NAME })
  if (enrolled.error?.code === 'mfa_factor_name_conflict' || /friendly name/i.test(enrolled.error?.message ?? '')) {
    await clearUnverifiedTotp()
    enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `${AUTHENTICATOR_NAME} ${Date.now()}` })
  }
  if (enrolled.error || !enrolled.data) throw enrolled.error ?? new Error('Could not start authenticator setup.')
  return { factorId: enrolled.data.id, qr: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret }
}

export async function verifyTotp(factorId: string, code: string): Promise<void> {
  const challenge = await supabase.auth.mfa.challenge({ factorId })
  if (challenge.error || !challenge.data) throw challenge.error ?? new Error('Could not start the authenticator check.')
  const verified = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.data.id, code: code.replace(/\s/g, '') })
  if (verified.error) throw verified.error
}

export async function verifiedTotpFactor(): Promise<TotpFactor | null> {
  const factors = await listTotpFactors()
  return factors.find((f) => f.status === 'verified') ?? null
}
