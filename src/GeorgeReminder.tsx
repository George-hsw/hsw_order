import { useState } from 'react'
import { useToast } from './Toast'
import { supabase } from './lib/supabase'
import { MAX_TEXT, checkReminder, confirmReminder, declineReminder, fromLocalInput, saveReminder, toLocalInput } from './lib/ai/reminders'
import type { ActionRef } from './lib/ai/reminders'

export interface ReminderDraft { text: string; due_at: string; label: string; action?: ActionRef }

/**
 * A reminder George prepared. Nothing is saved until the person taps Save: they can change the words or the time first. It is saved as them (it is theirs
 * alone) and appears in the notification bell when it is due. In the app only: no email or text message.
 */
export default function GeorgeReminder({ draft }: { draft: ReminderDraft }) {
  const toast = useToast()
  const [text, setText] = useState(draft.text)
  const [when, setWhen] = useState(toLocalInput(draft.due_at))
  const [state, setState] = useState<'open' | 'busy' | 'saved' | 'discarded'>('open')
  const [problem, setProblem] = useState('')
  const due = fromLocalInput(when)

  async function save() {
    const why = checkReminder(text, due)
    if (why) { setProblem(why); return }
    setProblem(''); setState('busy')
    // A reminder George recorded as a proposal is saved by confirming exactly that proposal; one without (an older server) is saved the way it always was.
    const r = draft.action ? await confirmReminder(supabase as unknown as Parameters<typeof confirmReminder>[0], draft.action, draft, text, due!) : await saveReminder(supabase as unknown as Parameters<typeof saveReminder>[0], text, due!)
    if (!r.ok) { setState('open'); setProblem(r.message); toast.error(r.message); return }
    window.dispatchEvent(new Event('hsw:reminders')) // the bell looks again
    toast.success('Reminder saved.')
    setState('saved')
  }

  if (state === 'saved') return <p className="george-draft-done" role="status">Saved. It will show in the bell {due ? `from ${due.toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'when it is due'}.</p>
  if (state === 'discarded') return <p className="george-draft-done" role="status">Reminder discarded. Nothing was saved.</p>
  return (
    <div className="george-draft george-card">
      <p className="muted">Reminder to check. Change anything, then save it.</p>
      <label className="george-card-field">What<input value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} autoComplete="off" /></label>
      <label className="george-card-field">When<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
      {problem && <p className="bad" role="alert">{problem}</p>}
      <div className="actions">
        <button type="button" className="btn" disabled={state === 'busy'} onClick={() => { if (draft.action) void declineReminder(supabase as unknown as Parameters<typeof declineReminder>[0], draft.action); setState('discarded') }}>Discard</button>
        <button type="button" className="btn primary" disabled={state === 'busy'} onClick={() => void save()}>{state === 'busy' ? 'Saving' : 'Save reminder'}</button>
      </div>
    </div>
  )
}
