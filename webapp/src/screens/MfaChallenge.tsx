import { useState, type FormEvent } from 'react'
import { AuthCard } from '../components/AuthCard'
import { mfaErrorMessage, verifiedTotpFactor, verifyTotp } from '../lib/mfa'
import { useAuth } from '../auth/AuthProvider'

/** Shown after password or Apple sign-in when this account already turned on an authenticator. */
export function MfaChallenge() {
  const { refresh, signOut } = useAuth()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const factor = await verifiedTotpFactor()
      if (!factor) throw new Error('No authenticator is set up on this account.')
      await verifyTotp(factor.id, code)
      await refresh()
    } catch (err) {
      setError(mfaErrorMessage(err as { code?: string; message?: string }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard title="Authenticator code" lead="Enter the 6-digit code from your authenticator app.">
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Code</span>
          <input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Continue'}</button>
      </form>
      <p className="muted small">Lost the authenticator? Sign in on a device that is still open, then turn off 2-step verification in Settings. Davey cannot email a backup code. You can also sign out and try again later.</p>
      <button type="button" className="btn btn-secondary btn-block" onClick={() => signOut()}>Sign out</button>
    </AuthCard>
  )
}
