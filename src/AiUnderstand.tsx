import { useState } from 'react'
import { useToast } from './Toast'
import Loading from './Loading'
import LoadError from './LoadError'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'

/**
 * Admin: whether George reads each message together with the conversation before choosing what to look up. On, a follow-up such as
 * "how many left" is understood from what was just said; off, each message is matched by its own words. It never changes a figure.
 */
export default function AiUnderstand() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const saved = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const r = await supabase.from('ai_settings').select('value').eq('key', 'understand').maybeSingle()
    if (r.error) throw new Error(r.error.message)
    return (r.data as { value: string } | null)?.value === 'on'
  }, [])
  async function set(on: boolean) {
    if (!supabase || busy || saved.data === on) return
    setBusy(true)
    const r = await supabase.from('ai_settings').upsert({ key: 'understand', value: on ? 'on' : 'off', updated_at: new Date().toISOString() }, { onConflict: 'key' })
    setBusy(false)
    if (r.error) toast.error('That could not be saved. Only an admin can change this.')
    else { toast.success(on ? 'On. George reads the conversation from the next question.' : 'Off. George matches each message by its own words.'); saved.retry() }
  }
  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>Following the conversation</h2><p className="muted">On, George reads each message with the chat so far, so “how many left” or “and last month?” is about what was just said. Each question then makes one more call to the chat model. Figures always come from your data either way.</p></div></div>
      {saved.failed ? <LoadError what="this setting" hint="Has migration 089 been applied, and are you signed in as an admin?" retry={saved.retry} /> : saved.loading ? <Loading /> : (
        <div className="segmented" role="group" aria-label="Following the conversation">
          <button type="button" aria-pressed={saved.data === true} disabled={busy} onClick={() => void set(true)}>On</button>
          <button type="button" aria-pressed={saved.data === false} disabled={busy} onClick={() => void set(false)}>Off</button>
        </div>
      )}
    </section>
  )
}
