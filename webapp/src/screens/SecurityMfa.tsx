import { useEffect, useState, type FormEvent } from 'react'
import { listTotpFactors, mfaErrorMessage, startTotpEnrollment, verifyTotp, type TotpFactor } from '../lib/mfa'
import { supabase } from '../lib/supabase'

/** Settings › Security: opt in to an authenticator app, or turn it off. */
export function SecurityMfa() {
  const [factors, setFactors] = useState<TotpFactor[] | null>(null)
  const [setup, setSetup] = useState<{ factorId: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function reload() {
    setFactors(await listTotpFactors())
  }

  useEffect(() => {
    reload().catch((err: Error) => setError(err.message))
  }, [])

  const verified = factors?.find((f) => f.status === 'verified')
  const unfinished = factors?.some((f) => f.status === 'unverified')

  async function begin() {
    setError('')
    setNote('')
    setBusy(true)
    try {
      setSetup(await startTotpEnrollment())
      setCode('')
      await reload()
    } catch (err) {
      setError(mfaErrorMessage(err as { code?: string; message?: string }, "Couldn't start authenticator setup."))
    } finally {
      setBusy(false)
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (!setup) return
    setError('')
    setBusy(true)
    try {
      await verifyTotp(setup.factorId, code)
      setSetup(null)
      setCode('')
      setNote('2-step verification is on. The next sign-in will ask for a code from your authenticator app.')
      await reload()
    } catch (err) {
      setError(mfaErrorMessage(err as { code?: string; message?: string }))
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    if (!verified) return
    if (!window.confirm('Turn off 2-step verification? Sign-in will use your password only.')) return
    setError('')
    setBusy(true)
    try {
      const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId: verified.id })
      if (unenrollError) throw unenrollError
      setNote('2-step verification is off.')
      await reload()
    } catch (err) {
      setError(mfaErrorMessage(err as { code?: string; message?: string }, "Couldn't turn off 2-step verification. Enter a fresh authenticator code by signing in again, then try once more."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="settings-row">
        <div>
          <strong>2-step verification</strong>
          <p className="muted">Optional. An authenticator app asks for a code after your password. Nobody is required to turn this on.</p>
          {verified && <p className="success small">On for this account.</p>}
          {!verified && unfinished && <p className="muted small">An unfinished setup is saved. Start again to replace it.</p>}
          {note && <p className="success small" role="status">{note}</p>}
          {error && <p className="error small" role="alert">{error}</p>}
        </div>
        <div className="row-actions">
          {!verified && !setup && <button type="button" className="btn btn-secondary" disabled={busy || factors === null} onClick={() => void begin()}>Turn on</button>}
          {verified && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void turnOff()}>Turn off</button>}
        </div>
      </div>
      {setup && (
        <form className="form card-pad-x pw-form" onSubmit={confirm}>
          <p className="muted small">Scan this QR code with an authenticator app, or type the key. Then enter the 6-digit code.</p>
          <img className="qr" src={setup.qr} alt="QR code for the authenticator app" width={184} height={184} />
          <p className="secret">{setup.secret}</p>
          <label className="field">
            <span>Authenticator code</span>
            <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          </label>
          <div className="row-actions">
            <button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify and turn on'}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setSetup(null); setCode('') }}>Cancel</button>
          </div>
        </form>
      )}
    </>
  )
}
