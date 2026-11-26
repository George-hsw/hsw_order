import { useState } from 'react'
import { useToast } from './Toast'
import Loading from './Loading'
import MfaStep from './MfaStep'
import { useConfirm } from './Confirm'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'

type Mode = 'off' | 'on' | 'strict'
interface Row { email: string; role: string; enrolled: boolean }

const MODE_LABEL: Record<Mode, string> = { off: 'Off', on: 'On', strict: 'On, including the main admin' }

/**
 * Admin: two-step sign-in for the people who see everything (admins, operations, area managers). Anyone can set up their own authenticator here;
 * only the main admin turns the rule on or off, and only after passing the second step themselves, so they cannot lock themselves out.
 * Until it is on, nothing changes for anyone.
 */
export default function TwoStep({ isOwner }: { isOwner: boolean }) {
  const toast = useToast()
  const [ask, confirmDialog] = useConfirm()
  const [setting, setSetting] = useState(false)
  const [busy, setBusy] = useState(false)
  const info = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const [m, o, f, a] = await Promise.all([supabase.rpc('mfa_policy'), supabase.rpc('mfa_overview'), supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel()])
    if (m.error) throw new Error(m.error.message)
    return { mode: (m.data as Mode) ?? 'off', rows: (o.data ?? []) as Row[], mine: (f.data?.totp?.length ?? 0) > 0, aal2: a.data?.currentLevel === 'aal2' }
  }, [])
  const d = info.data

  async function change(mode: Mode) {
    if (!supabase || busy) return
    if (mode !== 'off' && !d?.rows.every((r) => r.enrolled)) {
      const missing = d?.rows.filter((r) => !r.enrolled).length ?? 0
      const go = await ask({ title: 'Some people have not set it up yet', body: `${missing} of ${d?.rows.length ?? 0} have not set up their authenticator. Until they do, they lose the extra rights (admin, operations or area manager) and keep only their own store access. They are asked to set it up the next time they sign in.`, confirmLabel: 'Turn it on anyway' })
      if (!go) return
    }
    setBusy(true)
    const r = await supabase.rpc('set_mfa_mode', { p_mode: mode })
    setBusy(false)
    if (r.error || r.data !== true) { toast.error('Not changed. To turn it on you must have set up your own authenticator and signed in with its code just now.'); return }
    toast.success(mode === 'off' ? 'Two-step sign-in is off.' : 'Two-step sign-in is on.')
    info.retry()
  }

  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>Two-step sign-in</h2><p className="muted">A six-digit code from an authenticator app, on top of the password, for admins, operations and area managers. Nothing changes for anyone until it is turned on.</p></div></div>
      {info.failed ? <p className="note bad" role="alert">Could not load this. Has migration 073 been applied?</p> : info.loading || !d ? <Loading /> : (
        <>
          <p>Right now: <b>{MODE_LABEL[d.mode]}</b>. Your own authenticator: <b>{d.mine ? 'set up' : 'not set up'}</b>.</p>
          {!d.mine && !setting && <div className="actions"><button type="button" className="btn" onClick={() => setSetting(true)}>Set up my authenticator</button></div>}
          {setting && <MfaStep need="enrol" standalone={false} onDone={() => { setSetting(false); info.retry() }} />}
          {d.rows.length > 0 && (
            <div className="tablewrap">
              <table className="book">
                <thead><tr><th>Person</th><th>Access</th><th>Authenticator</th></tr></thead>
                <tbody>{d.rows.map((r) => <tr key={r.email}><td data-label="Person">{r.email}</td><td data-label="Access">{r.role}</td><td data-label="Authenticator">{r.enrolled ? 'Set up' : 'Not yet'}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {isOwner && (
            <div className="actions">
              {d.mode === 'off' && <button type="button" className="btn primary" disabled={busy || !d.mine || !d.aal2} onClick={() => void change('on')}>Turn on</button>}
              {d.mode === 'on' && <button type="button" className="btn" disabled={busy || !d.mine || !d.aal2} onClick={() => void change('strict')}>Include the main admin too</button>}
              {d.mode !== 'off' && <button type="button" className="btn" disabled={busy || !d.aal2} onClick={() => void change('off')}>Turn off</button>}
              {d.mode === 'off' && (!d.mine || !d.aal2) && <small className="sub">Set up your own authenticator and sign in with its code first.</small>}
            </div>
          )}
        </>
      )}
      {confirmDialog}
    </section>
  )
}
