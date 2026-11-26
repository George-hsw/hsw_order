import { useState } from 'react'
import { useToast } from './Toast'
import { api } from './lib/api'
import { TEMPLATES, type BuiltinId } from './lib/labels'

export interface LabelTypeDraft { store_id: string; name: string; base: BuiltinId; w: number; h: number; cols: number; rows: number }
const designName = (b: BuiltinId) => TEMPLATES.find((t) => t.id === b)?.name ?? b

/**
 * A new label type George prepared: one of the four standard designs at another size on the A4 sheet. Nothing is saved until the person taps Save, and the
 * standard designs, colours and price rules are not changed. It is saved for this store; the Labels screen shows it with the others.
 */
export default function GeorgeLabelType({ draft }: { draft: LabelTypeDraft }) {
  const toast = useToast()
  const [name, setName] = useState(draft.name)
  const [state, setState] = useState<'open' | 'busy' | 'saved' | 'discarded'>('open')
  const [problem, setProblem] = useState('')

  async function save() {
    const n = name.trim().replace(/\s+/g, ' ')
    if (n.length < 2 || n.length > 40) { setProblem('Give it a name of 2 to 40 characters.'); return }
    setProblem(''); setState('busy')
    try {
      await api.saveLabelType({ store_id: draft.store_id, name: n, base: draft.base, w: draft.w, h: draft.h, cols: draft.cols, rows: draft.rows })
      window.dispatchEvent(new Event('hsw:label-types')) // the Labels screen looks again
      toast.success(`Added the label type ${n}.`)
      setState('saved')
    } catch (e) { const m = e instanceof Error ? e.message : 'Could not save that label type.'; setState('open'); setProblem(m); toast.error(m) }
  }

  if (state === 'saved') return <p className="george-draft-done" role="status">Saved. Find it on the Labels screen with the other label types.</p>
  if (state === 'discarded') return <p className="george-draft-done" role="status">Label type discarded. Nothing was saved.</p>
  return (
    <div className="george-draft george-card">
      <p className="muted">New label type to check: the {designName(draft.base)} design at {draft.w} × {draft.h} mm, {draft.cols} across and {draft.rows} down, {draft.cols * draft.rows} per A4 sheet.</p>
      <label className="george-card-field">Name<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>
      {problem && <p className="bad" role="alert">{problem}</p>}
      <div className="actions">
        <button type="button" className="btn" disabled={state === 'busy'} onClick={() => setState('discarded')}>Discard</button>
        <button type="button" className="btn primary" disabled={state === 'busy'} onClick={() => void save()}>{state === 'busy' ? 'Saving' : 'Save label type'}</button>
      </div>
    </div>
  )
}
