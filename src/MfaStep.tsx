import { useEffect, useState } from 'react'
import { useToast } from './Toast'
import { supabase } from './lib/supabase'

export type MfaNeed = 'enrol' | 'challenge'

interface Enrolment { factorId: string; qr: string; secret: string }

/** Six digits, nothing else (people paste codes with a space in the middle). */
export const cleanCode = (v: string) => v.replace(/\D/g, '').slice(0, 6)

/**
 * The second step of signing in: the six-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password and so on).
 * enrol: first time, scan the picture (or type the key), then enter a code to prove it works. challenge: type today's code.
 * It stands alone as a full screen (the sign-in gate) and inside a dialog-free card (set up from the Users screen), so it only reports back when done.
 */
export default function MfaStep({ need, onDone, standalone = true }: { need: MfaNeed; onDone: () => void; standalone?: boolean }) {
  const toast = useToast()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [failed, setFailed] = useState(false)

  // First time: ask for a new authenticator entry. A half-finished earlier attempt is removed first, so there is never a pile of unused ones.
  useEffect(() => {
    if (need !== 'enrol' || !supabase) return
    let alive = true
    void (async () => {
      const list = await supabase!.auth.mfa.listFactors()
      for (const f of list.data?.all ?? []) if (f.status === 'unverified') await supabase!.auth.mfa.unenroll({ factorId: f.id })
      const r = await supabase!.auth.mfa.enroll({ factorType: 'totp', friendlyName: `HSW Orders ${new Date().toISOString().slice(0, 10)}` })
      if (!alive) return
      if (r.error || !r.data) { setFailed(true); return }
      setEnrolment({ factorId: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret })
    })()
    return () => { alive = false }
  }, [need])

  async function verify(e: React.FormEvent) {
    e.preventDefault()
    if (!supabase || busy || code.length !== 6) return
    setBusy(true)
    let factorId = enrolment?.factorId
    if (need === 'challenge') {
      const list = await supabase.auth.mfa.listFactors()
      factorId = list.data?.totp?.[0]?.id
    }
    if (!factorId) { setBusy(false); toast.error('No authenticator is set up for this login. Ask an admin to reset it.'); return }
    const r = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
    if (r.error) { setBusy(false); setCode(''); toast.error('That code is not right. Codes change every 30 seconds: wait for a new one and try again.'); return }
    await supabase.auth.refreshSession() // the new sign-in level is in the next token
    setBusy(false)
    toast.success(need === 'enrol' ? 'Two-step sign-in is set up.' : 'Signed in.')
    onDone()
  }

  const body = (
    <>
      {need === 'enrol' ? (
        <>
          <h2>Set up two-step sign-in</h2>
          <p className="muted">Your access needs a second step. On your phone, open an authenticator app (Microsoft Authenticator, Google Authenticator or 1Password), add an account, and scan this picture. Then type the six-digit code it shows.</p>
          {failed ? <p className="note bad" role="alert">Could not start the set-up. Sign out and try again, or contact an admin.</p>
            : !enrolment ? <p className="muted" role="status">Getting your code ready…</p>
            : (
              <>
                <img src={enrolment.qr} alt="QR code to scan with your authenticator app" className="mfa-qr" width="176" height="176" />
                <details><summary>Cannot scan? Type this key instead</summary><p><code>{enrolment.secret}</code></p></details>
              </>
            )}
        </>
      ) : (
        <>
          <h2>Enter your code</h2>
          <p className="muted">Open your authenticator app and type the six-digit code for Howards Storage World.</p>
        </>
      )}
      {(need === 'challenge' || enrolment) && (
        <form onSubmit={verify}>
          <label>Six-digit code
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={7} required autoFocus value={code} onChange={(e) => setCode(cleanCode(e.target.value))} placeholder="123456" />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : need === 'enrol' ? 'Turn on' : 'Continue'}</button>
        </form>
      )}
      {standalone && <button type="button" className="btn wide" onClick={() => supabase?.auth.signOut()}>Sign out</button>}
    </>
  )

  if (!standalone) return <div>{body}</div>
  return (
    <div className="loginwrap">
      <div className="hero">
        <img className="logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Howards Storage World" width="241" height="64" />
      </div>
      <main className="login">{body}</main>
    </div>
  )
}
