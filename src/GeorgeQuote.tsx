import { useState } from 'react'
import { useToast } from './Toast'
import { money, type Computed, type QuoteInput } from './lib/quote'

/** The quote or customer order George prepared by asking: shown to check, saved only when the person taps Save. */
export default function GeorgeQuote({ quote, computed, onSave, active }: { quote: QuoteInput; computed: Computed; onSave: () => Promise<string>; active: boolean }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const c = quote.customer
  async function save() {
    if (busy || saved) return
    setBusy(true)
    try { const n = await onSave(); setSaved(n); toast.success(`Saved ${n}.`) }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Could not save it. Try again.') }
    finally { setBusy(false) }
  }
  return (
    <div className="george-draft" role="group" aria-label={`${quote.docType} to check`}>
      <p><b>{quote.docType}</b> for {quote.storeName}</p>
      <p className="muted">{[c.name, c.phone, c.email, c.address].filter(Boolean).join(', ')}</p>
      <ol>
        {computed.lines.map((l) => <li key={l.index}><span>{l.qty} × {l.description} <small>({l.code})</small></span> <b className="num">{money(l.totalCents)}</b></li>)}
      </ol>
      {computed.deliveryCents > 0 && <p>Delivery <b className="num">{money(computed.deliveryCents)}</b></p>}
      {computed.installCents > 0 && <p>Installation <b className="num">{money(computed.installCents)}</b></p>}
      <p><b>Total {money(computed.totalCents)}</b> <small className="muted">GST included {money(computed.gstCents)}</small></p>
      {saved ? <p className="george-draft-done" role="status">Saved as {saved}. Open it under Quote, Documents{quote.docType === 'Customer Order' ? '; it is also listed on the Order screen to be ordered' : ''}.</p>
        : active ? <div className="actions"><button type="button" className="btn primary" disabled={busy || computed.problems.length > 0} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></div>
        : <p className="george-draft-done">Changed below.</p>}
    </div>
  )
}
