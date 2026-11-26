import { useEffect, useState } from 'react'
import { useToast } from './Toast'
import Loading from './Loading'
import LoadError from './LoadError'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'

// How sure to be of not running out, as the number the maths uses (z). 0 is no buffer: exactly the quantities used before this setting existed.
export const LEVELS: { z: number; label: string; note: string }[] = [
  { z: 0, label: 'No buffer', note: 'Order to the weeks of cover only. This is how it has always worked.' },
  { z: 0.84, label: 'Fairly safe (about 80%)', note: 'A small buffer on items whose sales jump around.' },
  { z: 1.04, label: 'Safe (about 85%)', note: 'The suggested starting point.' },
  { z: 1.28, label: 'Very safe (about 90%)', note: 'More stock held, fewer sell-outs.' },
  { z: 1.64, label: 'Extra safe (about 95%)', note: 'Noticeably more stock held.' },
]

/**
 * Admin: safety stock. A buffer on top of the weeks of cover for items whose sales are uneven, so an item that sells 0, 0, 8, 0 is not ordered like one that sells 2, 2, 2, 2.
 * One setting for the whole chain. It never applies to slow sellers or items with under 8 weeks of sales, and never adds more than half of the normal quantity.
 */
export default function SafetyStock() {
  const toast = useToast()
  const [z, setZ] = useState(0)
  const [busy, setBusy] = useState(false)
  const saved = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const r = await supabase.from('order_settings').select('value').eq('key', 'safety_z').maybeSingle()
    if (r.error) throw new Error(r.error.message)
    return Number((r.data as { value: number } | null)?.value ?? 0)
  }, [])
  useEffect(() => { if (typeof saved.data === 'number') setZ(saved.data) }, [saved.data])

  async function save() {
    if (!supabase || busy) return
    setBusy(true)
    const r = await supabase.from('order_settings').upsert({ key: 'safety_z', value: z, updated_at: new Date().toISOString() }, { onConflict: 'key' })
    setBusy(false)
    if (r.error) toast.error('That could not be saved. Only an admin can change this.')
    else { toast.success(z === 0 ? 'No buffer: suggested orders are as before.' : 'Saved. Suggested orders include the buffer from the next time a screen loads.'); saved.retry() }
  }

  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>Safety stock</h2><p className="muted">Adds a buffer to suggested orders for items whose weekly sales jump around. It applies to the Order screen, George's draft orders, the Needs list and closures. Slow sellers and items with under 8 weeks of sales never get one.</p></div></div>
      {saved.failed ? <LoadError what="the safety stock setting" hint="Has migration 074 been applied, and are you signed in as an admin?" retry={saved.retry} /> : saved.loading ? <Loading /> : (
        <>
          <fieldset className="plain">
            <legend>How sure to be of not running out</legend>
            {LEVELS.map((l) => (
              <label key={l.z} className="inline"><input type="radio" name="safetyZ" checked={z === l.z} onChange={() => setZ(l.z)} /> <span><b>{l.label}</b><small className="sub">{l.note}</small></span></label>
            ))}
          </fieldset>
          <div className="actions"><button type="button" className="btn" disabled={busy || z === saved.data} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></div>
        </>
      )}
    </section>
  )
}
