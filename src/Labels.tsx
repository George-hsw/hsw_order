import { useEffect, useMemo, useRef, useState } from 'react'
import CommitInput from './CommitInput'
import { useConfirm } from './Confirm'
import CustomLabelDialog, { type OwnItem } from './CustomLabelDialog'
import ItemPicker from './ItemPicker'
import LabelCard, { LockBar } from './LabelCard'
import Loading from './Loading'
import { useToast } from './Toast'
import { demoItems } from './lib/demo'
import { indexItems, loadPriceList } from './lib/items'
import { dayOf, priceOn } from './lib/offers'
import {
  MAX_QTY, PRICE, TEMPLATES, addToQueue, buildLabelsPdf, categoryOf, deviceQueue, discountOf, expand, inCategory, keepDeviceQueue, labelCount, loadSettings, moveInQueue, nowPrice, perSheet, problemOf, regroup, saveSettings, sheetState, splitFull, takeFromQueue, templateOf,
  type Category, type LabelJob, type LabelSettings, type QueueItem, type Sorted, type TemplateId,
} from './lib/labels'
import type { Item } from './lib/quote'
import { DEMO, type StoreRow } from './lib/supabase'
import { api } from './lib/api'
import { trackError } from './lib/analytics/track'
import { useLoad } from './lib/useLoad'
import { useShareScreen } from './lib/ai/screen'
import { saveOrShare } from './lib/native'

const STORE_KEY = 'hsw-orders-store' // the same store Price check and the Order tab last used
let moving = false // the old on-device queue is being moved: never twice at once
const money = (n: number) => `$${n.toFixed(2)}`
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A past print being changed. It is worked on here, apart from the store's queue, and printing saves the changes to it. */
interface Draft extends LabelSettings { job: LabelJob; queue: QueueItem[] }

/** A print queue for price labels, shared by every device in the store and kept up to date live. Print when the sheet is full, or print what you have. */
export default function Labels({ stores, names }: { stores: StoreRow[]; names: Record<string, string> }) {
  const toast = useToast()
  const [ask, confirmDialog] = useConfirm()
  const [settings, setSettings] = useState<LabelSettings>(loadSettings)
  const [items, setItems] = useState<Item[]>([])
  const [storeId, setStoreId] = useState(() => { try { const s = localStorage.getItem(STORE_KEY); if (s && stores.some((x) => x.id === s)) return s } catch { /* ignore */ } return stores[0]?.id ?? '' })
  const [draft, setDraft] = useState<Draft | null>(null)
  useShareScreen(storeId)
  const jobs = useLoad(() => (storeId ? api.listLabelJobs(storeId) : Promise.resolve([] as LabelJob[])), [storeId], !!storeId)
  const waiting = useLoad(() => (storeId ? api.labelQueue(storeId) : Promise.resolve([] as QueueItem[])), [storeId], !!storeId)
  const [live, setLive] = useState<{ storeId: string; queue: QueueItem[] } | null>(null) // the newest queue heard of; tagged so another store's never shows
  useEffect(() => { saveSettings(settings) }, [settings])
  useEffect(() => { if (waiting.data) setLive({ storeId, queue: waiting.data }) }, [waiting.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => (storeId ? api.subscribeLabelQueue(storeId, (queue) => setLive({ storeId, queue })) : undefined), [storeId])
  useEffect(() => {
    let alive = true
    const source: Promise<Item[]> = DEMO
      ? Promise.resolve(demoItems().map((i) => ({ code: i.code, description: i.description, price: i.price, status: 'ACTIVE', barcode: i.barcode || undefined })))
      : loadPriceList().then((p) => p.items)
    source.then((l) => { if (alive) setItems(l) }).catch(() => { /* the picker reports it */ })
    return () => { alive = false }
  }, [])

  // Labels left waiting on this device from before the queue was shared move to the store's queue, once.
  useEffect(() => {
    const left = deviceQueue()
    if (moving || !storeId || !left.length) return
    moving = true
    void (async () => {
      try {
        for (const [n, { discount, ...i }] of left.entries()) {
          if (i.qty > 0) await api.queueLabel(storeId, i)
          keepDeviceQueue(left.slice(n + 1)) // forgotten only once the store's queue has it
          if (i.qty > 0 && discount) await api.setQueuedLabel(storeId, i.code, { discount })
        }
      } catch (e) { trackError('label queue move', e); toast.error('Labels waiting on this device could not all be moved to the store’s queue. They will be tried again next time.') }
      moving = false
      waiting.retry()
    })()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The store's switch: a separate list for each label type, changed from any device. If it cannot be read, Labels works as one list.
  const prefs = useLoad(() => (storeId ? api.labelSeparate(storeId) : Promise.resolve(false)), [storeId], !!storeId)
  const [sep, setSep] = useState<{ storeId: string; on: boolean } | null>(null)
  useEffect(() => { if (prefs.data !== null) setSep({ storeId, on: prefs.data }) }, [prefs.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => (storeId ? api.subscribeLabelSeparate(storeId, (on) => setSep({ storeId, on })) : undefined), [storeId])
  const known = sep?.storeId === storeId
  const separate = known && sep.on
  const [sorting, setSorting] = useState(false) // looking at the items not yet given a type
  const [pricing, setPricing] = useState(false) // looking at the price updates operations sent
  const [picked, setPicked] = useState<Item | null>(null) // asked about on the card
  const [note, setNote] = useState('')

  const shared = live?.storeId === storeId ? live.queue : null
  const view: LabelSettings = draft ?? settings
  const byCode = useMemo(() => indexItems(items), [items])
  // Items no store ranges (any status) are not in the price list: found online by scan or code, and kept here for their price.
  const lookedUp = useRef(new Map<string, Item>())
  const lookup = async (value: string): Promise<Item | undefined> => {
    const v = value.trim(), digits = v.replace(/^0+/, '')
    const found = (await api.findItems(storeId, v, true)).map(({ item: i }): Item => ({ code: i.code, description: i.description, price: i.price, status: i.status, barcode: i.barcode ?? undefined, offers: i.offers }))
    const it = found.find((i) => i.code.toUpperCase() === v.toUpperCase() || (!!digits && i.barcode?.replace(/^0+/, '') === digits)) ?? (found.length === 1 ? found[0] : undefined)
    if (it) lookedUp.current.set(it.code, it)
    return it
  }
  const split = separate && !draft
  const locked = split && !!settings.locked
  const asking = split && !settings.locked // each scan asks for its type
  const toSort = labelCount(inCategory(shared ?? [], ''))
  const priceUpdates = labelCount(inCategory(shared ?? [], PRICE)) // sent by operations; the button shows only while some wait
  const separated = labelCount(shared ?? []) - toSort - priceUpdates
  const onPrice = !draft && pricing && priceUpdates > 0
  const onToSort = split && !locked && sorting && toSort > 0 && !onPrice
  const plain = onToSort || onPrice // a list to give types to, not to print from
  const base: Sorted = !split || onToSort ? '' : view.template // where a scan or search adds
  const category: Category = onPrice ? PRICE : base // the list on screen
  const t = templateOf(plain ? 'shelf' : view.template) // these lists show as plain price lines
  // A clearance line with no discount of its own takes this device's usual discount.
  const queue = (draft ? draft.queue : inCategory(shared ?? [], category)).map((i) => (t.clearance && !i.discount ? { ...i, discount: view.defaultDiscount } : i))
  const per = perSheet(t)
  const total = labelCount(queue)
  const startAt = split ? Math.min(settings.startBy?.[t.id] ?? 1, per) : view.startAt // each type has its own sheet
  const sheet = sheetState(total, per, startAt)
  const problems = queue.filter((i) => problemOf(i, t))
  const patch = (p: Partial<LabelSettings>) => (draft ? setDraft((d) => d && { ...d, ...p }) : setSettings((s) => ({ ...s, ...p })))
  const setStartAt = (n: number) => (split ? setSettings((s) => ({ ...s, startBy: { ...s.startBy, [t.id]: n } })) : patch({ startAt: n }))
  useEffect(() => { if (!asking) setPicked(null) }, [asking])

  const toggleSeparate = async (on: boolean) => {
    setSep({ storeId, on }); setSorting(false); setNote('')
    try { await api.setLabelSeparate(storeId, on) } catch (e) { trackError('label switch', e); toast.error('The switch was not saved. Check your connection and try again.'); setSep({ storeId, on: !on }) }
  }

  // A change shows here at once, then is saved to the store's queue; if saving fails, what is really there is loaded again.
  const change = async (next: (q: QueueItem[]) => QueueItem[], save: () => Promise<unknown>) => {
    if (draft) return setDraft((d) => d && { ...d, queue: next(d.queue) })
    setLive((l) => l && { ...l, queue: next(l.queue) })
    try { await save() } catch (e) { trackError('label queue', e); toast.error('That change was not saved. Check your connection and try again.'); waiting.retry() }
  }
  const setItem = (code: string, p: { qty?: number; discount?: string }) => void change((q) => q.map((i) => (i.code === code && categoryOf(i) === category ? { ...i, ...p } : i)), () => api.setQueuedLabel(storeId, code, p, category))
  const take = (taken: { code: string; qty: number; category?: Category }[]) => change((q) => takeFromQueue(q, taken), () => api.takeLabels(storeId, taken))
  const move = (code: string, to: Category) => void change((q) => moveInQueue(q, code, category, to), () => api.moveLabels(storeId, code, category, to))
  // Price updates, in a store with one list: everything joins that list, where the type is chosen as usual.
  const addAllToList = () => void change((q) => queue.reduce((all, i) => moveInQueue(all, i.code, PRICE, ''), q), async () => { for (const i of queue) await api.moveLabels(storeId, i.code, PRICE, '') })

  const add = async (picked: { code: string; description: string }, qty: number) => {
    const it = byCode.get(picked.code) ?? lookedUp.current.get(picked.code)
    const line = { code: picked.code, description: picked.description, price: it ? priceOn(it, dayOf()) : null, barcode: it?.barcode, category: base } // today's price: the offer price when on offer
    if (draft) return setDraft((d) => d && { ...d, queue: addToQueue(d.queue, line, qty) })
    try {
      await api.queueLabel(storeId, { ...line, qty: Math.min(MAX_QTY, qty) })
      waiting.retry()
    } catch (e) { trackError('label queue', e); toast.error('Could not add it. Check your connection and try again.'); return false }
  }
  // The card's answer. Locking keeps that type for the scans that follow.
  const addPicked = async (qty: number, to: Sorted, lock: boolean) => {
    if (!picked) return false
    try {
      await api.queueLabel(storeId, { code: picked.code, description: picked.description, price: priceOn(byCode.get(picked.code) ?? picked, dayOf()), barcode: picked.barcode, qty, category: to })
    } catch (e) { trackError('label queue', e); return false }
    if (lock && to !== '') { setSorting(false); setSettings((s) => ({ ...s, template: to, locked: true })) }
    setNote(`Added ${qty} to ${to === '' ? 'Sort later' : templateOf(to).name}: ${picked.description}`)
    setPicked(null)
    waiting.retry()
    return true
  }
  // An item staff type in themselves, for anything not on the system. Its number cannot be one the system has: that item is found by search.
  const [own, setOwn] = useState<{ line?: QueueItem } | null>(null)
  const saveOwn = async (v: OwnItem): Promise<string | void> => {
    const line = own?.line
    if (line?.code !== v.code) {
      try {
        const known = byCode.has(v.code) || (!DEMO && (await api.findItems(storeId, v.code, true)).some(({ item }) => item.code.toUpperCase() === v.code))
        if (known) return `${v.code} is on the system. Find it in the search instead.`
      } catch (e) { trackError('label queue', e); return 'Could not check that item number. Check your connection and try again.' }
      if (line && queue.some((i) => i.code === v.code)) return `${v.code} is already waiting in this list.`
    }
    if (line) {
      const p = { code: v.code, description: v.description, price: v.price }
      void change((q) => q.map((i) => (i.code === line.code && categoryOf(i) === category ? { ...i, ...p } : i)), () => api.setQueuedLabel(storeId, line.code, p, category))
    } else {
      const added = { code: v.code, description: v.description, price: v.price, category: base, custom: true }
      if (draft) setDraft((d) => d && { ...d, queue: addToQueue(d.queue, added, v.qty) })
      else {
        try { await api.queueLabel(storeId, { ...added, qty: v.qty }); waiting.retry() }
        catch (e) { trackError('label queue', e); return 'Could not add it. Check your connection and try again.' }
      }
    }
    setOwn(null)
  }
  const changeTemplate = (id: TemplateId) => { setSorting(false); setPricing(false); patch(split ? { template: id } : { template: id, startAt: 1 }) }
  const setLocked = (on: boolean) => { setNote(''); setSettings((s) => ({ ...s, locked: on })) }
  const clearAll = async () => {
    if (!(await ask({ title: 'Clear the queue?', body: <p>The {total} {onPrice ? 'price update ' : split ? `${onToSort ? 'unsorted' : t.name} ` : ''}{total === 1 ? 'label' : 'labels'} waiting will be removed{draft ? '' : ' on every device in this store'}.</p>, confirmLabel: 'Clear queue', danger: true }))) return
    void take(queue)
    if (!plain) setStartAt(1)
  }

  // Every print is kept so it can be seen, changed, printed again or deleted. Printing never waits on this: if it fails, the labels are already out.
  const keepPrint = async (labels: QueueItem[]) => {
    if (!storeId) return
    try {
      await api.saveLabelJob({ id: draft?.job.id, store_id: storeId, template: view.template, start_at: startAt, barcode: view.barcode, teal: view.teal, lines: regroup(labels).map(({ category: _c, ...l }) => l), label_count: labels.length })
      jobs.retry()
    } catch (e) { trackError('label job', e); toast.info('The labels are printing, but this print could not be saved to Past prints.') }
  }
  const editJob = (j: LabelJob) => {
    setDraft({ job: j, template: j.template, queue: j.lines.map((l) => ({ ...l })), startAt: j.start_at, barcode: j.barcode, teal: j.teal, defaultDiscount: '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const reprintJob = (j: LabelJob) => {
    const doc = buildLabelsPdf(expand(j.lines), templateOf(j.template), { startAt: j.start_at, barcode: j.barcode, teal: j.teal })
    void saveOrShare(doc.output('blob'), 'labels.pdf', 'open')
  }
  const deleteJob = async (j: LabelJob) => {
    if (!(await ask({ title: 'Delete this past print?', body: <p>{j.label_count} {j.label_count === 1 ? 'label' : 'labels'} printed {when(j.printed_at)}. This cannot be undone.</p>, confirmLabel: 'Delete', danger: true }))) return
    try { await api.deleteLabelJob(j.id); if (draft?.job.id === j.id) setDraft(null); jobs.retry(); toast.success('Past print deleted.') }
    catch (e) { trackError('label job delete', e); toast.error('Could not delete it. Try again.') }
  }

  const printNow = (labels: QueueItem[], taken: { code: string; qty: number }[]) => {
    if (problems.length) return toast.error(`Fix ${problems.length === 1 ? 'the item' : 'the items'} marked in the list first.`)
    if (!labels.length) return
    const doc = buildLabelsPdf(labels, t, { startAt, barcode: view.barcode, teal: view.teal })
    void saveOrShare(doc.output('blob'), 'labels.pdf', 'open')
    void keepPrint(labels)
    const end = (startAt - 1 + labels.length) % per
    const next = end === 0 ? 1 : end + 1
    if (draft) {
      // Anything of the past print not printed this time joins the store's queue.
      const left = takeFromQueue(queue, taken).filter((i) => i.qty > 0)
      setDraft(null)
      setSettings((s) => (separate ? { ...s, startBy: { ...s.startBy, [t.id]: next } } : { ...s, startAt: next }))
      void Promise.all(left.map(({ discount: _d, ...i }) => api.queueLabel(storeId, { ...i, category: separate ? t.id : '' }))).then(() => waiting.retry())
        .catch((e) => { trackError('label queue', e); toast.error('The labels not printed could not be added to the queue.') })
    } else {
      void take(taken)
      setStartAt(next)
    }
    toast.success(end === 0 ? 'Sent to print. The sheet was full.' : `Sent to print. Put the part-used sheet back in the printer: the next label goes in position ${end + 1}.`)
  }
  const printAll = async () => {
    if (sheet.spaceLeft > 0) {
      const go = await ask({
        title: `${sheet.spaceLeft} ${sheet.spaceLeft === 1 ? 'space' : 'spaces'} left on the sheet`,
        body: <p>The last sheet has {sheet.onLast} of {per} labels. Add more to fill it, or print now and keep the rest of the sheet for next time.</p>,
        confirmLabel: 'Print now', cancelLabel: 'Add more',
      })
      if (!go) return
    }
    printNow(expand(queue), queue)
  }
  const full = splitFull(queue, per, startAt)
  const printFull = () => printNow(full.print, regroup(full.print))

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Labels</h1>
          <p className="muted">Scan or search items to add their labels, here or from Price check on any device. Print when the sheet is full, or print what you have.</p>
        </div>
      </div>

      {draft && (
        <p className="note" role="status">Editing the print from {when(draft.job.printed_at)}. Printing saves your changes to it. <button type="button" className="quiet" onClick={() => setDraft(null)}>Stop editing</button></p>
      )}
      <div className="filters labelbar">
        {stores.length > 1 && (
          <label className="inline">Store
            <select name="labelstore" value={storeId} onChange={(e) => { setStoreId(e.target.value); setDraft(null); setPicked(null); setNote(''); setSorting(false); setPricing(false); try { localStorage.setItem(STORE_KEY, e.target.value) } catch { /* ignore */ } }}>
              {stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <div className="segmented" role="group" aria-label="Label type">
          {TEMPLATES.map((x) => {
            const n = split ? labelCount(inCategory(shared ?? [], x.id)) : 0
            return <button key={x.id} type="button" aria-pressed={!plain && view.template === x.id} onClick={() => changeTemplate(x.id)}>{x.name}{n > 0 && ` · ${n}`} <small>{x.hint}</small></button>
          })}
          {split && toSort > 0 && <button type="button" aria-pressed={onToSort} onClick={() => { setSorting(true); setPricing(false); setLocked(false) }}>To sort · {toSort}</button>}
          {!draft && priceUpdates > 0 && <button type="button" aria-pressed={onPrice} onClick={() => { setPricing(true); setSorting(false) }}>Price updates · {priceUpdates}</button>}
        </div>
        {t.clearance ? (
          <label className="inline">Usual discount %
            <input className="qty" name="defaultDiscount" inputMode="decimal" autoComplete="off" value={view.defaultDiscount} onChange={(e) => patch({ defaultDiscount: e.target.value })} />
          </label>
        ) : (
          <>
            <label className="inline"><input type="checkbox" name="barcode" checked={view.barcode} onChange={(e) => patch({ barcode: e.target.checked })} /> Barcode number</label>
            <label className="inline"><input type="checkbox" name="teal" checked={view.teal} onChange={(e) => patch({ teal: e.target.checked })} /> Teal band</label>
          </>
        )}
        <label className="inline"><input type="checkbox" name="separate" checked={separate} disabled={!known || !!draft} onChange={(e) => void toggleSeparate(e.target.checked)} /> Separate by label type</label>
      </div>

      {locked ? (
        <p className="note" role="status">Scans go to <b>{templateOf(view.template).name}</b>. Choose another type to swap. <button type="button" className="quiet" onClick={() => setLocked(false)}>Unlock</button></p>
      ) : asking && !plain ? (
        <p className="note">Each scan asks which label type. <button type="button" className="quiet" onClick={() => setLocked(true)}>Lock scans to {t.name}</button></p>
      ) : !separate && !draft && separated > 0 ? (
        <p className="note" role="status">{separated} {separated === 1 ? 'label is' : 'labels are'} waiting under a label type. Switch on Separate by label type to see {separated === 1 ? 'it' : 'them'}.</p>
      ) : null}

      <ItemPicker scan onAdd={add} lookup={DEMO ? undefined : lookup} note={split ? note : undefined}
        onPick={asking ? (it) => { setPicked(it); setNote('') } : undefined}
        card={asking && picked ? <LabelCard key={picked.code} item={picked} onAdd={addPicked} onSkip={() => setPicked(null)} /> : undefined}
        bar={locked ? <LockBar locked={view.template} onSwap={changeTemplate} onUnlock={() => setLocked(false)} /> : undefined} />
      {asking && note && <p className="note" role="status">{note}</p>}
      <div className="filters">
        <button type="button" className="btn" disabled={!storeId} onClick={() => setOwn({})}>Add your own item</button>
        <span className="muted">For anything that is not on the system.</span>
      </div>

      {!draft && (shared === null || (!known && !prefs.failed)) ? (
        waiting.failed ? (
          <div className="state error" role="alert"><p>The labels waiting did not load</p><div className="actions"><button type="button" className="btn" onClick={waiting.retry}>Try again</button></div></div>
        ) : <Loading />
      ) : queue.length === 0 ? (
        <div className="state"><p>No {split ? `${t.name} ` : ''}labels waiting</p><p className="muted">Scan an item or search for it, give the number of labels, and add it.</p></div>
      ) : (
        <>
          {onPrice ? <p className="note">Sent by operations for a price change: the items your store has stock of. {split ? 'Choose a type for each item under Move to.' : 'Add them to your labels to print them.'}</p>
            : onToSort ? <p className="note">Choose a type for each item under Move to.</p> : <div className="note" role="status">
            <p><b>{sheet.sheets === 1 ? 'Sheet 1' : `${sheet.sheets} sheets`}: {sheet.onLast} of {per} used on the last</b>
              {sheet.spaceLeft > 0 ? `. ${sheet.spaceLeft} ${sheet.spaceLeft === 1 ? 'space' : 'spaces'} left. Add ${sheet.spaceLeft === 1 ? 'one more' : `${sheet.spaceLeft} more`} to fill it.` : '. The sheet is full.'}</p>
            <div className="sheetmap" style={{ gridTemplateColumns: `repeat(${t.cols}, 1fr)` }} aria-hidden="true">
              {Array.from({ length: per }, (_, n) => <i key={n} className={sheet.sheets <= 1 ? (n < startAt - 1 ? 'used' : n < sheet.onLast ? 'on' : '') : 'on'} />)}
            </div>
          </div>}

          <div className="tablewrap">
            <table className="book labels">
              <thead><tr><th>Item</th><th>Description</th><th className="r">{t.clearance ? 'Was' : 'Price'}</th>{t.clearance && <><th className="r">Discount %</th><th className="r">Now</th></>}<th className="r">Labels</th>{split && <th>Move to</th>}<th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>
                {queue.map((i) => {
                  const bad = problemOf(i, t)
                  const d = discountOf(i.discount)
                  return (
                    <tr key={`${category}-${i.code}`}>
                      <td data-label="Item" className="num">{i.code}</td>
                      <td data-label="Description">{i.description}{i.custom && <small className="muted"> Own item</small>}{bad && <small className="bad"> {bad}</small>}</td>
                      <td data-label={t.clearance ? 'Was' : 'Price'} className="r num">{i.price !== null ? money(i.price) : '–'}</td>
                      {t.clearance && (
                        <>
                          <td data-label="Discount %" className="r"><CommitInput name={`disc-${i.code}`} inputMode="decimal" label={`Discount percent for ${i.code}`} value={i.discount} onCommit={(v) => setItem(i.code, { discount: v.trim().slice(0, 8) })} /></td>
                          <td data-label="Now" className="r num">{i.price !== null && d !== null ? money(nowPrice(i.price, d)) : '–'}</td>
                        </>
                      )}
                      <td data-label="Labels" className="r"><CommitInput name={`qty-${i.code}`} inputMode="numeric" label={`Number of labels for ${i.code}`} value={String(i.qty)} onCommit={(v) => setItem(i.code, { qty: Math.min(MAX_QTY, Math.floor(Number(v.replace(/[^\d]/g, ''))) || 0) })} /></td>
                      {split && (
                        <td data-label="Move to">
                          <select name={`move-${i.code}`} aria-label={`Move ${i.code} to`} value={category} onChange={(e) => move(i.code, e.target.value as Category)}>
                            {onPrice && <option value={PRICE}>Price updates</option>}
                            <option value="">To sort</option>
                            {TEMPLATES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </td>
                      )}
                      <td className="rowactions">
                        {i.custom && <button type="button" className="btn" onClick={() => setOwn({ line: i })}>Edit</button>}
                        {onPrice && !split && <button type="button" className="btn" onClick={() => move(i.code, '')}>Add to labels</button>}
                        <button type="button" className="btn" onClick={() => void take([{ code: i.code, qty: MAX_QTY, category }])}>Remove</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {!plain && <div className="filters">
            <label className="inline">First label goes in position
              <input className="qty" name="startAt" inputMode="numeric" autoComplete="off" value={String(startAt)} onChange={(e) => setStartAt(Math.min(per, Math.max(1, Math.floor(Number(e.target.value.replace(/[^\d]/g, ''))) || 1)))} />
            </label>
            <span className="muted">of {per}. Use this to carry on with a sheet that is already part used.</span>
          </div>}
          <div className="actions">
            {onPrice && !split && <button type="button" className="btn primary" onClick={addAllToList}>Add all to labels</button>}
            {!plain && <button type="button" className="btn primary" onClick={printAll} disabled={total === 0}>Print {total} {total === 1 ? 'label' : 'labels'}</button>}
            {!plain && sheet.spaceLeft > 0 && full.print.length > 0 && <button type="button" className="btn" onClick={printFull}>Print full sheets only ({full.print.length})</button>}
            <button type="button" className="btn danger" onClick={clearAll}>Clear queue</button>
          </div>
        </>
      )}
      <section className="pastprints" aria-label="Past prints">
        <h2>Past prints <small className="muted">{jobs.data ? jobs.data.length : ''}</small></h2>
        {jobs.loading ? <p className="muted">Loading past prints…</p> : jobs.failed ? (
          <div className="state error" role="alert"><p>The past prints did not load</p><div className="actions"><button type="button" className="btn" onClick={jobs.retry}>Try again</button></div></div>
        ) : !jobs.data || jobs.data.length === 0 ? (
          <div className="state"><p>Nothing printed yet</p><p className="muted">Each print is kept here, so you can see it, change it, print it again or delete it.</p></div>
        ) : (
          <div className="tablewrap">
            <table className="book jobs">
              <thead><tr><th>Printed</th><th>By</th><th>Type</th><th className="r">Labels</th><th>Items</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>
                {jobs.data.map((j) => (
                  <tr key={j.id}>
                    <td data-label="Printed">{when(j.printed_at)}</td>
                    <td data-label="By">{names[j.printed_by.toLowerCase()] ?? j.printed_by}</td>
                    <td data-label="Type">{templateOf(j.template).name}</td>
                    <td data-label="Labels" className="r">{j.label_count}</td>
                    <td data-label="Items" className="desc">{j.lines.slice(0, 3).map((l) => `${l.qty} × ${l.code}`).join(', ')}{j.lines.length > 3 ? ` and ${j.lines.length - 3} more` : ''}</td>
                    <td className="rowactions">
                      <button type="button" className="btn" onClick={() => editJob(j)}>Edit</button>
                      <button type="button" className="btn" onClick={() => reprintJob(j)}>Print again</button>
                      <button type="button" className="btn danger" onClick={() => void deleteJob(j)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {own && <CustomLabelDialog key={own.line?.code ?? ''} line={own.line} onSave={saveOwn} onClose={() => setOwn(null)} />}
      {confirmDialog}
    </>
  )
}
