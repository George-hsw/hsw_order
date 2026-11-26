import { useEffect, useState } from 'react'
import { useToast } from './Toast'
import Loading from './Loading'
import LoadError from './LoadError'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { MAX_TONE, checkTone } from '../supabase/functions/_shared/ai/tone'

const EXAMPLES = ['Friendly and brief. Short sentences. Australian spelling.', 'Plain and calm, like a helpful colleague. No jargon.', 'Warm but businesslike. Lead with the answer, then one line of detail.']

/**
 * Admin: how George sounds. A short style note that shapes the wording of answers a model writes. It cannot change the rules, what George may show, or any figure:
 * answers worked out by code ignore it, and every answer is still checked against the data.
 */
export default function AiTone() {
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const saved = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const r = await supabase.from('ai_settings').select('value').eq('key', 'tone').maybeSingle()
    if (r.error) throw new Error(r.error.message)
    return ((r.data as { value: string } | null)?.value ?? '')
  }, [])
  useEffect(() => { if (typeof saved.data === 'string') setText(saved.data) }, [saved.data])

  const verdict = checkTone(text)
  const changed = typeof saved.data === 'string' && text.trim().replace(/\s+/g, ' ') !== saved.data
  async function save() {
    if (!supabase || busy || !verdict.ok) return
    setBusy(true)
    const r = await supabase.from('ai_settings').upsert({ key: 'tone', value: verdict.text, updated_at: new Date().toISOString() }, { onConflict: 'key' })
    setBusy(false)
    if (r.error) toast.error('That could not be saved. Only an admin can change this.')
    else { toast.success(verdict.text ? 'Saved. George uses it from the next answer a model writes.' : 'Cleared. George goes back to its standard wording.'); saved.retry() }
  }

  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>How George sounds</h2><p className="muted">A short note about the style of George's wording. It never changes what George may say or show, and it does not touch answers that are worked out directly from your data.</p></div></div>
      {saved.failed ? <LoadError what="the style note" hint="Has migration 069 been applied, and are you signed in as an admin?" retry={saved.retry} /> : saved.loading ? <Loading /> : (
        <>
          <label>Style note<small>{text.length} of {MAX_TONE} characters</small>
            <textarea rows={3} value={text} maxLength={MAX_TONE + 50} onChange={(e) => setText(e.target.value)} placeholder="Friendly and brief. Short sentences. Australian spelling." aria-invalid={!verdict.ok} />
          </label>
          {!verdict.ok && <p className="note bad" role="alert">{verdict.why}</p>}
          <div className="actions">
            {EXAMPLES.map((x) => <button key={x} type="button" className="quiet" onClick={() => setText(x)}>{x.split('.')[0]}</button>)}
          </div>
          <div className="actions">
            <button type="button" className="btn" disabled={busy || !verdict.ok || !changed} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
            {saved.data ? <button type="button" className="btn" disabled={busy} onClick={() => setText('')}>Clear</button> : null}
          </div>
        </>
      )}
    </section>
  )
}
