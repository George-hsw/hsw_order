import { useState } from 'react'
import { MAX_QTY, TEMPLATES, type Category, type TemplateId } from './lib/labels'
import type { Item } from './lib/quote'

/** Asked after each scan or search while no type is locked: how many labels, and which type. One tap on a type adds them. */
export default function LabelCard({ item, onAdd, onSkip }: { item: Item; onAdd: (qty: number, category: Category, lock: boolean) => Promise<boolean>; onSkip: () => void }) {
  const [qty, setQty] = useState('1')
  const [lock, setLock] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const n = Math.min(MAX_QTY, Math.floor(Number(qty)) || 0)
  const add = async (category: Category) => {
    setBusy(true); setFailed(false)
    if (!(await onAdd(n, category, lock))) { setBusy(false); setFailed(true) }
  }
  return (
    <div className="labelcard" role="group" aria-label={`Add labels for ${item.code}`}>
      <p className="pickedname"><b className="num">{item.code}</b> {item.description}</p>
      <div className="labelcard-qty">
        <span>Labels</span>
        <button type="button" className="btn" aria-label="One label fewer" disabled={busy || n <= 1} onClick={() => setQty(String(n - 1))}>−</button>
        <input className="qty" name="cardQty" inputMode="numeric" autoComplete="off" aria-label={`Number of labels for ${item.code}`} value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} />
        <button type="button" className="btn" aria-label="One label more" disabled={busy || n >= MAX_QTY} onClick={() => setQty(String(n + 1))}>+</button>
      </div>
      <label className="inline"><input type="checkbox" name="cardLock" checked={lock} onChange={(e) => setLock(e.target.checked)} /> Lock the type I choose</label>
      <div className="labelcard-cats">
        {TEMPLATES.map((t) => <button key={t.id} type="button" className="btn" disabled={busy || n < 1} onClick={() => void add(t.id)}>{t.name}</button>)}
        <button type="button" className="btn" disabled={busy || n < 1} onClick={() => void add('')}>Sort later</button>
      </div>
      {failed && <p className="bad" role="alert">Not added. Check your connection and try again.</p>}
      <button type="button" className="quiet" disabled={busy} onClick={onSkip}>Skip this item</button>
    </div>
  )
}

/** Over the camera while a type is locked: tap another type to swap, or unlock to be asked about each scan again. */
export function LockBar({ locked, onSwap, onUnlock }: { locked: TemplateId; onSwap: (id: TemplateId) => void; onUnlock: () => void }) {
  return (
    <>
      <div className="segmented" role="group" aria-label="Scans go to">
        {TEMPLATES.map((t) => <button key={t.id} type="button" aria-pressed={locked === t.id} onClick={() => onSwap(t.id)}>{t.name}</button>)}
      </div>
      <button type="button" className="btn" onClick={onUnlock}>Unlock</button>
    </>
  )
}
