import { useEffect, useState } from 'react'
import CommitInput from './CommitInput'
import { useConfirm } from './Confirm'
import ItemPicker from './ItemPicker'
import Loading from './Loading'
import { useToast } from './Toast'
import {
  MAX_QTY, TEMPLATES, buildLabelsPdf, discountOf, expand, inCategory, labelCount, loadSettings, moveInQueue, nowPrice, perSheet, problemOf, regroup, saveSettings, sheetState, takeFromQueue, templateOf,
  type Category, type LabelSettings, type QueueItem, type TemplateId,
} from './lib/labels'
import type { Item } from './lib/quote'
import type { StoreRow } from './lib/supabase'
import { api } from './lib/api'
import { trackError } from './lib/analytics/track'
import { useLoad } from './lib/useLoad'
import { useShareScreen } from './lib/ai/screen'

const STORE_KEY = 'hsw-orders-store' // the same store Labels, Price check and the Order tab last used
const money = (n: number) => `$${n.toFixed(2)}`
const SORT_LATER = 'Sort later'
const CATEGORIES: { id: Category; name: string }[] = [{ id: '', name: 'To sort' }, ...TEMPLATES.map((t) => ({ id: t.id, name: t.name }))]
const nameOf = (c: Category) => (c === '' ? 'To sort' : templateOf(c).name)
const labels = (n: number) => `${n} ${n === 1 ? 'label' : 'labels'}`

/** Asked after each scan or search: how many labels, and which category. One tap on a category adds them. */
function LabelCard({ item, onAdd, onSkip }: { item: Item; onAdd: (qty: number, category: Category) => Promise<boolean>; onSkip: () => void }) {
  const [qty, setQty] = useState('1')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const n = Math.min(MAX_QTY, Math.floor(Number(qty)) || 0)
  const add = async (category: Category) => {
    setBusy(true); setFailed(false)
    if (!(await onAdd(n, category))) { setBusy(false); setFailed(true) }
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
      <p className="muted">Add to</p>
      <div className="labelcard-cats">
        {TEMPLATES.map((t) => <button key={t.id} type="button" className="btn" disabled={busy || n < 1} onClick={() => void add(t.id)}>{t.name}</button>)}
        <button type="button" className="btn" disabled={busy || n < 1} onClick={() => void add('')}>{SORT_LATER}</button>
      </div>
      {failed && <p className="bad" role="alert">Not added. Check your connection and try again.</p>}
      <button type="button" className="quiet" disabled={busy} onClick={onSkip}>Skip this item</button>
    </div>
  )
}

/** Labels for a mixed run: scan everything once, say which type each item needs (now or later), then print each type on its own sheets. */
export default function LabelMulti({ stores }: { stores: StoreRow[] }) {
  const toast = useToast()
  const [ask, confirmDialog] = useConfirm()
  const [settings, setSettings] = useState<LabelSettings>(loadSettings)
  const [storeId, setStoreId] = useState(() => { try { const s = localStorage.getItem(STORE_KEY); if (s && stores.some((x) => x.id === s)) return s } catch { /* ignore */ } return stores[0]?.id ?? '' })
  const [picked, setPicked] = useState<Item | null>(null)
  const [note, setNote] = useState('')
  useShareScreen(storeId)
  const waiting = useLoad(() => (storeId ? api.labelQueue(storeId) : Promise.resolve([] as QueueItem[])), [storeId], !!storeId)
  const [live, setLive] = useState<{ storeId: string; queue: QueueItem[] } | null>(null) // the newest queue heard of; tagged so another store's never shows
  useEffect(() => { saveSettings(settings) }, [settings])
  useEffect(() => { if (waiting.data) setLive({ storeId, queue: waiting.data }) }, [waiting.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => (storeId ? api.subscribeLabelQueue(storeId, (queue) => setLive({ storeId, queue })) : undefined), [storeId])

  const shared = live?.storeId === storeId ? live.queue : null
  const patch = (p: Partial<LabelSettings>) => setSettings((s) => ({ ...s, ...p }))
  const startOf = (id: TemplateId) => settings.startBy?.[id] ?? 1
  const setStart = (id: TemplateId, n: number) => setSettings((s) => ({ ...s, startBy: { ...s.startBy, [id]: n } }))
  // A clearance line with no discount of its own takes this device's usual discount.
  const linesOf = (c: Category) => inCategory(shared ?? [], c).map((i) => (c !== '' && templateOf(c).clearance && !i.discount ? { ...i, discount: settings.defaultDiscount } : i))

  // A change shows here at once, then is saved to the store's queue; if saving fails, what is really there is loaded again.
  const change = async (next: (q: QueueItem[]) => QueueItem[], save: () => Promise<unknown>) => {
    setLive((l) => l && { ...l, queue: next(l.queue) })
    try { await save() } catch (e) { trackError('label queue', e); toast.error('That change was not saved. Check your connection and try again.'); waiting.retry() }
  }
  const setItem = (c: Category, code: string, p: { qty?: number; discount?: string }) =>
    void change((q) => q.map((i) => (i.code === code && (i.category ?? '') === c ? { ...i, ...p } : i)), () => api.setQueuedLabel(storeId, code, p, c))
  const take = (taken: { code: string; qty: number; category?: Category }[]) => change((q) => takeFromQueue(q, taken), () => api.takeLabels(storeId, taken))
  const move = (code: string, from: Category, to: Category) => void change((q) => moveInQueue(q, code, from, to), () => api.moveLabels(storeId, code, from, to))

  const add = async (qty: number, category: Category) => {
    if (!picked) return false
    try {
      await api.queueLabel(storeId, { code: picked.code, description: picked.description, price: picked.price ?? null, barcode: picked.barcode, qty, category })
    } catch (e) { trackError('label queue', e); return false }
    setNote(`Added ${qty} to ${category === '' ? SORT_LATER : nameOf(category)}: ${picked.description}`)
    setPicked(null)
    waiting.retry()
    return true
  }

  const clear = async (c: Category, lines: QueueItem[]) => {
    if (!(await ask({ title: `Clear ${nameOf(c)}?`, body: <p>The {labels(labelCount(lines))} in {nameOf(c)} will be removed on every device in this store.</p>, confirmLabel: 'Clear', danger: true }))) return
    void take(lines)
    if (c !== '') setStart(c, 1)
  }

  const print = async (id: TemplateId, lines: QueueItem[]) => {
    const t = templateOf(id)
    const bad = lines.filter((i) => problemOf(i, t))
    if (bad.length) return toast.error(`Fix ${bad.length === 1 ? 'the item' : 'the items'} marked in ${t.name} first.`)
    const all = expand(lines)
    if (!all.length) return
    const per = perSheet(t)
    const startAt = Math.min(startOf(id), per)
    const sheet = sheetState(all.length, per, startAt)
    if (sheet.spaceLeft > 0) {
      const go = await ask({
        title: `${sheet.spaceLeft} ${sheet.spaceLeft === 1 ? 'space' : 'spaces'} left on the sheet`,
        body: <p>The last sheet has {sheet.onLast} of {per} labels. Add more to fill it, or print now and keep the rest of the sheet for next time.</p>,
        confirmLabel: 'Print now', cancelLabel: 'Add more',
      })
      if (!go) return
    }
    const doc = buildLabelsPdf(all, t, { startAt, barcode: settings.barcode, teal: settings.teal })
    window.open(URL.createObjectURL(doc.output('blob')), '_blank')
    // Kept in Past prints on Labels, as an ordinary print of this type. Printing never waits on this.
    void api.saveLabelJob({ store_id: storeId, template: id, start_at: startAt, barcode: settings.barcode, teal: settings.teal, lines: regroup(all).map(({ category: _c, ...l }) => l), label_count: all.length })
      .catch((e) => { trackError('label job', e); toast.info('The labels are printing, but this print could not be saved to Past prints.') })
    void take(lines)
    const end = (startAt - 1 + all.length) % per
    setStart(id, end === 0 ? 1 : end + 1)
    toast.success(end === 0 ? 'Sent to print. The sheet was full.' : `Sent to print. Put the part-used sheet back in the printer: the next ${t.name} label goes in position ${end + 1}.`)
  }

  const groups = CATEGORIES.map((c) => ({ ...c, lines: linesOf(c.id) })).filter((g) => g.lines.length > 0)

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Multi</h1>
          <p className="muted">Scan a mix of items, choose the label type for each, then print each type on its own.</p>
        </div>
      </div>

      <div className="filters labelbar">
        {stores.length > 1 && (
          <label className="inline">Store
            <select name="labelstore" value={storeId} onChange={(e) => { setStoreId(e.target.value); setPicked(null); setNote(''); try { localStorage.setItem(STORE_KEY, e.target.value) } catch { /* ignore */ } }}>
              {stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label className="inline">Usual discount %
          <input className="qty" name="defaultDiscount" inputMode="decimal" autoComplete="off" value={settings.defaultDiscount} onChange={(e) => patch({ defaultDiscount: e.target.value })} />
        </label>
        <label className="inline"><input type="checkbox" name="barcode" checked={settings.barcode} onChange={(e) => patch({ barcode: e.target.checked })} /> Barcode number</label>
        <label className="inline"><input type="checkbox" name="teal" checked={settings.teal} onChange={(e) => patch({ teal: e.target.checked })} /> Teal band</label>
      </div>

      <ItemPicker scan note={note} onPick={(it) => { setPicked(it); setNote('') }}
        card={picked && <LabelCard key={picked.code} item={picked} onAdd={add} onSkip={() => setPicked(null)} />} />
      {note && <p className="note" role="status">{note}</p>}

      {shared === null ? (
        waiting.failed ? (
          <div className="state error" role="alert"><p>The labels waiting did not load</p><div className="actions"><button type="button" className="btn" onClick={waiting.retry}>Try again</button></div></div>
        ) : <Loading />
      ) : groups.length === 0 ? (
        <div className="state"><p>No labels waiting</p><p className="muted">Scan an item or search for it, then choose its label type.</p></div>
      ) : groups.map(({ id, name, lines }) => {
        const t = id === '' ? null : templateOf(id)
        const total = labelCount(lines)
        const sheet = t && sheetState(total, perSheet(t), startOf(t.id))
        return (
          <section className="labelgroup" aria-label={name} key={id}>
            <h2>{name} <small className="muted">{total}</small></h2>
            {!t && <p className="muted">Choose a type under Move to. These also show on the Labels page.</p>}
            <div className="tablewrap">
              <table className="book labels">
                <thead><tr><th>Item</th><th>Description</th><th className="r">{t?.clearance ? 'Was' : 'Price'}</th>{t?.clearance && <><th className="r">Discount %</th><th className="r">Now</th></>}<th className="r">Labels</th><th>Move to</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
                <tbody>
                  {lines.map((i) => {
                    const bad = t ? problemOf(i, t) : ''
                    const d = discountOf(i.discount)
                    return (
                      <tr key={i.code}>
                        <td data-label="Item" className="num">{i.code}</td>
                        <td data-label="Description">{i.description}{bad && <small className="bad"> {bad}</small>}</td>
                        <td data-label={t?.clearance ? 'Was' : 'Price'} className="r num">{i.price !== null ? money(i.price) : '–'}</td>
                        {t?.clearance && (
                          <>
                            <td data-label="Discount %" className="r"><CommitInput name={`disc-${id}-${i.code}`} inputMode="decimal" label={`Discount percent for ${i.code}`} value={i.discount} onCommit={(v) => setItem(id, i.code, { discount: v.trim().slice(0, 8) })} /></td>
                            <td data-label="Now" className="r num">{i.price !== null && d !== null ? money(nowPrice(i.price, d)) : '–'}</td>
                          </>
                        )}
                        <td data-label="Labels" className="r"><CommitInput name={`qty-${id}-${i.code}`} inputMode="numeric" label={`Number of labels for ${i.code}`} value={String(i.qty)} onCommit={(v) => setItem(id, i.code, { qty: Math.min(MAX_QTY, Math.floor(Number(v.replace(/[^\d]/g, ''))) || 0) })} /></td>
                        <td data-label="Move to">
                          <select name={`move-${id}-${i.code}`} aria-label={`Move ${i.code} to`} value={id} onChange={(e) => move(i.code, id, e.target.value as Category)}>
                            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </td>
                        <td className="rowactions"><button type="button" className="btn" onClick={() => void take([{ code: i.code, qty: MAX_QTY, category: id }])}>Remove</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {t && sheet && (
              <div className="filters">
                <label className="inline">First label goes in position
                  <input className="qty" name={`startAt-${id}`} inputMode="numeric" autoComplete="off" value={String(startOf(t.id))} onChange={(e) => setStart(t.id, Math.min(perSheet(t), Math.max(1, Math.floor(Number(e.target.value.replace(/[^\d]/g, ''))) || 1)))} />
                </label>
                <span className="muted">of {perSheet(t)}. {sheet.spaceLeft > 0 ? `${sheet.spaceLeft} ${sheet.spaceLeft === 1 ? 'space' : 'spaces'} left on the last sheet.` : 'The sheet is full.'}</span>
              </div>
            )}
            <div className="actions">
              {t && <button type="button" className="btn" onClick={() => void print(t.id, lines)} disabled={total === 0}>Print {labels(total)}</button>}
              <button type="button" className="btn danger" onClick={() => void clear(id, lines)}>Clear {name}</button>
            </div>
          </section>
        )
      })}
      {confirmDialog}
    </>
  )
}
