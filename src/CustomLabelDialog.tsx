import { useState } from 'react'
import Modal from './Modal'
import { MAX_QTY, customProblem, priceOf, type QueueItem } from './lib/labels'

export interface OwnItem { code: string; description: string; price: number; qty: number }

interface Props {
  line?: QueueItem // an own item already waiting, being changed
  /** Saves it. Returns what went wrong, or nothing when it is saved. */
  onSave: (item: OwnItem) => Promise<string | void>
  onClose: () => void
}

/** A label for something that is not on the system: staff type its item number, description and price themselves. */
export default function CustomLabelDialog({ line, onSave, onClose }: Props) {
  const [code, setCode] = useState(line?.code ?? '')
  const [description, setDescription] = useState(line?.description ?? '')
  const [price, setPrice] = useState(line?.price != null ? line.price.toFixed(2) : '')
  const [qty, setQty] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = Math.min(MAX_QTY, Math.floor(Number(qty)) || 0)
    const problem = customProblem(code, description, price) || (!line && n < 1 ? 'Enter 1 label or more.' : '')
    if (problem) return setError(problem)
    setBusy(true); setError('')
    const failed = await onSave({ code: code.trim().toUpperCase(), description: description.trim(), price: priceOf(price)!, qty: n })
    if (failed) { setError(failed); setBusy(false) }
  }

  return (
    <Modal labelledBy="own-title" onClose={onClose}>
      <form className="modalbox" onSubmit={(e) => void submit(e)}>
        <button type="button" className="modal-x" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <h2 id="own-title">{line ? 'Change your own item' : 'Add your own item'}</h2>
        <p className="muted">For anything that is not on the system. It prints like any other label.</p>
        <div className="grid one">
          <label>Item number
            <input name="ownCode" data-autofocus="" autoComplete="off" autoCapitalize="characters" maxLength={60} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label>Description
            <input name="ownDescription" autoComplete="off" maxLength={250} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>Price <small>including GST</small>
            <input name="ownPrice" inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          {!line && (
            <label>Labels
              <input name="ownQty" inputMode="numeric" autoComplete="off" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} />
            </label>
          )}
        </div>
        {error && <p className="bad" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : line ? 'Save' : 'Add'}</button>
        </div>
      </form>
    </Modal>
  )
}
