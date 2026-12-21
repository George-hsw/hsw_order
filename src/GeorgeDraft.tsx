import { useMemo, useState } from 'react'
import { useConfirm } from './Confirm'
import { useToast } from './Toast'
import { api, ConflictError } from './lib/api'
import { supabase } from './lib/supabase'
import type { ItemRow } from './lib/supabase'
import { applyDraft, chosen, summary, wholeQty } from './lib/ai/draft'
import type { Choice, DraftLine, DraftMeta } from './lib/ai/draft'
import { confirmDraft, declineDraft, reportDraft } from './lib/ai/draftAction'

/**
 * A draft order George prepared. Nothing is ordered until the person taps Add: then each ticked line goes into the store's order for this vendor through
 * the Order screen's own functions. The person can untick a line or change a quantity first, and see why each line is there.
 */
export default function GeorgeDraft({ meta, lines }: { meta: DraftMeta; lines: DraftLine[] }) {
  const toast = useToast()
  const [ask, dialog] = useConfirm()
  const [rows, setRows] = useState<Choice[]>(() => lines.map((line) => ({ line, keep: true, qty: line.qty })))
  const [state, setState] = useState<'open' | 'busy' | 'applied' | 'discarded'>('open')
  const picked = useMemo(() => chosen(rows), [rows])
  const units = picked.reduce((t, c) => t + wholeQty(c.qty), 0)
  const set = (i: number, f: Partial<Choice>) => setRows((all) => all.map((c, j) => (j === i ? { ...c, ...f } : c)))
  // The query builder only runs when awaited, so this is awaited (and never lets a failure here undo what the person did).
  const mark = async (status: 'applied' | 'discarded') => { try { await supabase?.from('ai_drafts').update({ status, decided_at: new Date().toISOString() }).eq('id', meta.id) } catch { /* the order is already saved; the draft stays marked as a draft */ } }

  async function add() {
    if (!picked.length || state !== 'open') return
    if (!(await ask({ title: `Add ${picked.length} line${picked.length === 1 ? '' : 's'} to your order?`, body: `${units} units for vendor ${meta.vendor_no}. You can still change the order afterwards on the Order screen.`, confirmLabel: 'Add to my order' }))) return
    setState('busy')
    // The tap confirms the exact proposal that was shown, with the edits the person made: a stale or lapsed one is refused here, before anything is added.
    const sb = supabase as unknown as Parameters<typeof confirmDraft>[0]
    const ok = await confirmDraft(sb, meta, rows)
    if (!ok.ok) { toast.error(ok.message); setState('open'); return }
    try {
      const r = await applyDraft(meta.store_id, meta.vendor_no, rows, {
        openOrder: (s, v) => api.openOrder(s, v, ''),
        saveLine: (orderId, input, base) => api.saveLine(orderId, '', input, base),
        items: async (codes) => { const r = await supabase!.from('items').select('*').in('code', codes); return (r.data ?? []) as ItemRow[] },
        costs: async (storeId, codes) => { const r = await supabase!.from('store_stock').select('item_code,store_cost').eq('store_id', storeId).in('item_code', codes); return new Map(((r.data ?? []) as { item_code: string; store_cost: number }[]).map((x) => [x.item_code, Number(x.store_cost) || 0])) },
        isConflict: (e) => e instanceof ConflictError,
      })
      const n = r.added.length + r.changed.length
      if (n === 0) { void reportDraft(sb, meta, false, { added: 0 }); toast.error(summary(r)); setState('open'); return }
      void reportDraft(sb, meta, true, { added: r.added.length, changed: r.changed.length }); toast.success(summary(r)); void mark('applied'); setState('applied')
    } catch (e) { void reportDraft(sb, meta, false, { error: 'could not add' }); toast.error(`Could not add to your order: ${e instanceof Error ? e.message : 'try again'}`); setState('open') }
  }

  if (state === 'applied') return <p className="george-draft-done" role="status">Added to your order for vendor {meta.vendor_no}.</p>
  if (state === 'discarded') return <p className="george-draft-done" role="status">Draft discarded. Nothing was ordered.</p>
  return (
    <div className="george-draft">
      <p className="muted">Draft order, vendor {meta.vendor_no}. Untick a line or change a quantity before you add it.{meta.tags.length ? ` Store tags used: ${meta.tags.join(', ')}.` : ''}</p>
      <ul>
        {rows.map((c, i) => (
          <li key={c.line.item_code}>
            <label className="george-draft-keep"><input type="checkbox" checked={c.keep} onChange={(e) => set(i, { keep: e.target.checked })} aria-label={`Include ${c.line.item_code}`} /><span><b>{c.line.item_code}</b> {c.line.description}</span></label>
            <input className="george-draft-qty" inputMode="numeric" aria-label={`Quantity for ${c.line.item_code}`} value={c.qty} onChange={(e) => set(i, { qty: e.target.value === '' ? 0 : Number(e.target.value.replace(/\D/g, '')) })} />
            <details className="george-src"><summary>Why</summary><ol><li>{c.line.why}</li></ol></details>
          </li>
        ))}
      </ul>
      {meta.skipped > 0 && <p className="muted">{meta.skipped === 1 ? '1 smaller line was' : `${meta.skipped} smaller lines were`} left out to keep this short.</p>}
      <div className="actions">
        <button type="button" className="btn" disabled={state === 'busy'} onClick={() => { void mark('discarded'); void declineDraft(supabase as unknown as Parameters<typeof declineDraft>[0], meta); setState('discarded') }}>Discard</button>
        <button type="button" className="btn primary" disabled={!picked.length || state === 'busy'} onClick={() => void add()}>{state === 'busy' ? 'Adding' : `Add ${picked.length} to my order`}</button>
      </div>
      {dialog}
    </div>
  )
}
