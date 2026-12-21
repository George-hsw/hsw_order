import { useMemo, useRef, useState } from 'react'
import { useConfirm } from './Confirm'
import ItemPicker from './ItemPicker'
import Loading from './Loading'
import { useToast } from './Toast'
import { api } from './lib/api'
import { trackError } from './lib/analytics/track'
import { closuresApi } from './lib/closures/api'
import { decodeUtf8, readCsv } from './lib/closures/csv'
import { demoItems } from './lib/demo'
import { indexItems, loadPriceList } from './lib/items'
import { MAX_PUSH_ITEMS, addPushLine, pushLinesFromRows, type PushItem, type PushLine, type PushResult } from './lib/labelPush'
import { dayOf, priceOn } from './lib/offers'
import type { Item } from './lib/quote'
import { DEMO } from './lib/supabase'
import { LABELS_TEMPLATE, downloadTemplate } from './lib/template'
import { useLoad } from './lib/useLoad'
import { readWorkbook } from './lib/xlsx'

const money = (n: number) => `$${n.toFixed(2)}`
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-AU')} ${n === 1 ? one : many}`
const priceList = (): Promise<Item[]> => (DEMO
  ? Promise.resolve(demoItems().map((i) => ({ code: i.code, description: i.description, price: i.price, status: 'ACTIVE', barcode: i.barcode || undefined })))
  : loadPriceList().then((p) => p.items))

/** The items in an Excel or CSV file: the first sheet that has an item number column. */
function linesOf(file: string, bytes: Uint8Array): PushLine[] {
  const sheets = /\.csv$/i.test(file) ? [readCsv(decodeUtf8(bytes).text)] : readWorkbook(bytes).sheets.filter((s) => !s.hidden)
  for (const s of sheets) { const lines = pushLinesFromRows(s.rows); if (lines) return lines }
  throw new Error('No item number column was found. The sheet needs a column headed Item No, Code or SKU.')
}

/**
 * Operations: price update labels. Make a list of items whose price has changed and send it to all stores or some. Each store gets only
 * the items it has stock of, in Labels under Price updates, and chooses the label type to print.
 */
export default function LabelPush({ names }: { names: Record<string, string> }) {
  const toast = useToast()
  const [ask, confirmDialog] = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  const stores = useLoad(() => closuresApi.opsStores(), [])
  const list = useLoad(priceList, [])
  const sent = useLoad(() => api.labelPushes(), [])
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'hand' | 'sheet'>('hand')
  const [lines, setLines] = useState<PushLine[]>([])
  const [chosen, setChosen] = useState<Set<string> | null>(null) // null: every store
  const [over, setOver] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ asked: string[]; got: PushResult[] } | null>(null)

  const active = useMemo(() => (stores.data ?? []).filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name)), [stores.data])
  const byCode = useMemo(() => indexItems(list.data ?? []), [list.data])

  if (stores.loading || list.loading) return <Loading />
  if (stores.failed || list.failed || !stores.data || !list.data) {
    return <div className="state error" role="alert"><p>The stores and prices did not load</p><div className="actions"><button type="button" className="btn" onClick={() => { stores.retry(); list.retry() }}>Try again</button></div></div>
  }

  const storeName = (id: string) => stores.data?.find((s) => s.id === id)?.name ?? 'A store'
  const picked = chosen ?? new Set(active.map((s) => s.id))
  const toggle = (id: string) => { const n = new Set(picked); if (n.has(id)) n.delete(id); else n.add(id); setChosen(n) }

  // The price that prints is today's price from the price list: the offer price when the item is on offer.
  const rows = lines.map((l) => {
    const it = byCode.get(l.code)
    const price = it ? priceOn(it, dayOf()) : null
    return { ...l, it, price, problem: !it ? 'Not in the price list' : price === null || price <= 0 ? 'No price' : '' }
  })
  const bad = rows.filter((r) => r.problem)

  const add = (more: PushLine[]) => {
    const next = more.reduce(addPushLine, lines)
    if (next.length > MAX_PUSH_ITEMS) { setError(`That makes ${next.length.toLocaleString('en-AU')} items. Send ${MAX_PUSH_ITEMS.toLocaleString('en-AU')} at most at a time.`); return false }
    setError(''); setResult(null); setLines(next)
    return true
  }
  const pick = async (file: File | undefined) => {
    if (!file) return
    try {
      const found = linesOf(file.name, new Uint8Array(await file.arrayBuffer()))
      if (!found.length) return setError('That sheet has no item numbers under its heading.')
      if (add(found)) toast.success(`${count(found.length, 'item', 'items')} read from ${file.name}.`)
    } catch (e) { setError(e instanceof Error ? e.message : 'That file could not be read.') }
  }

  const send = async () => {
    const asked = active.filter((s) => picked.has(s.id)).map((s) => s.id)
    const items = rows.flatMap((r): PushItem[] => (r.it && r.price !== null ? [{ code: r.code, description: r.it.description, price: r.price, barcode: r.it.barcode }] : []))
    if (!items.length || bad.length || !asked.length) return
    const where = asked.length === active.length ? 'every store' : count(asked.length, 'store', 'stores')
    if (!(await ask({ title: `Send ${count(items.length, 'item', 'items')} to ${where}?`, body: <p>Each store gets labels only for the items it has stock of now. They show in Labels under Price updates, for the store to choose the label type and print.</p>, confirmLabel: 'Send' }))) return
    setSending(true)
    try {
      const got = await api.pushPriceLabels(name.trim() || 'Price update', asked, items)
      setResult({ asked, got }); setLines([]); setName('')
      toast.success(got.length ? `Sent. ${count(got.length, 'store', 'stores')} got labels.` : 'Sent, but no chosen store has stock of these items.')
      sent.retry()
    } catch (e) { trackError('label push', e); toast.error(e instanceof Error ? e.message : 'Could not send. Check your connection and try again.') } finally { setSending(false) }
  }

  const none = result ? result.asked.filter((id) => !result.got.some((g) => g.store_id === id)) : []
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Labels</h1>
          <p className="muted">When a price changes, send the items to stores so they can print new labels. Each store sees only the items it has stock of, in Labels under Price updates.</p>
        </div>
      </div>

      <div className="viz-stack">
        {result && (
          <div className="note" role="status">
            <p><b>Sent.</b> {result.got.length ? `${count(result.got.length, 'store', 'stores')} of ${result.asked.length} got labels: ${result.got.map((g) => `${storeName(g.store_id)} (${g.items})`).join(', ')}.` : 'No chosen store has stock of these items, so no labels were added.'}</p>
            {result.got.length > 0 && none.length > 0 && <p>No stock of these items, so nothing was added: {none.map(storeName).join(', ')}.</p>}
          </div>
        )}

        <section className="sheet viz-card">
          <div className="viz-head"><div><h2>Items</h2><p className="muted">Search and add each item, or upload a sheet of item numbers. The price shown is the one that will print.</p></div></div>
          <div className="grid">
            <label>Name <small>shown in the list of what was sent</small>
              <input name="pushName" autoComplete="off" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="July price changes" />
            </label>
          </div>
          <div className="segmented" role="group" aria-label="How to add the items">
            <button type="button" aria-pressed={mode === 'hand'} onClick={() => { setMode('hand'); setError('') }}>Add by hand</button>
            <button type="button" aria-pressed={mode === 'sheet'} onClick={() => { setMode('sheet'); setError('') }}>Upload a sheet</button>
          </div>
          {mode === 'hand' ? (
            <>
              <p className="muted">Find or scan an item to add it. Each store decides how many labels to print.</p>
              <ItemPicker scan disabled={sending} onPick={(item) => { add([{ code: item.code }]) }} />
            </>
          ) : (
            <div className={`drop${over ? ' over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); void pick(e.dataTransfer.files[0]) }}>
              <p>Drop the sheet here, or</p>
              <div className="actions"><button type="button" className="btn" onClick={() => input.current?.click()} disabled={sending}>Choose a file</button><button type="button" className="btn" onClick={() => void downloadTemplate(LABELS_TEMPLATE)}>Download the template</button></div>
              <input ref={input} type="file" accept=".xlsx,.csv" hidden aria-label="Choose the sheet of items" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
              <p className="muted">An Excel (.xlsx) or CSV file with an item number column. Its items are added to the list below.</p>
            </div>
          )}
          {error && <p className="note bad" role="alert">{error}</p>}

          {rows.length === 0 ? (
            <div className="state compact"><p>No items yet</p><p className="muted">Add the items whose price has changed.</p></div>
          ) : (
            <>
              {bad.length > 0 && (
                <p className="note bad" role="alert">{count(bad.length, 'item', 'items')} cannot be sent: not in the price list, or no price. <button type="button" className="quiet" onClick={() => setLines((all) => all.filter((l) => !bad.some((b) => b.code === l.code)))}>Remove {bad.length === 1 ? 'it' : 'them'}</button></p>
              )}
              <div className="tablewrap">
                <table className="book items">
                  <thead><tr><th>Item</th><th className="r">Price</th><th><span className="visually-hidden">Remove</span></th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.code}>
                      <td data-label="Item"><b className="num">{r.code}</b><small className="sub">{r.it?.description ?? ''}{r.problem && <span className="bad"> {r.problem}</span>}</small></td>
                      <td data-label="Price" className="r num">{r.price !== null ? money(r.price) : '–'}</td>
                      <td className="rowactions"><button type="button" className="btn" disabled={sending} aria-label={`Remove ${r.code}`} onClick={() => setLines((all) => all.filter((l) => l.code !== r.code))}>Remove</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="sheet viz-card">
          <div className="viz-head"><div><h2>Which stores</h2><p className="muted">Choose every store, or only some. A store with none of the items in stock gets nothing.</p></div></div>
          <div className="storepick" role="group" aria-label="Stores to send to">
            {active.map((s) => (
              <label key={s.id} className="inline"><input type="checkbox" name={`push-${s.id}`} checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> {s.name}</label>
            ))}
          </div>
          <div className="actions quick">
            <button type="button" className="btn" onClick={() => setChosen(null)}>Choose all</button>
            <button type="button" className="btn" onClick={() => setChosen(new Set())}>Choose none</button>
          </div>
        </section>

        <div className="actions">
          <button type="button" className="btn primary" onClick={() => void send()} disabled={sending || rows.length === 0 || bad.length > 0 || picked.size === 0}>
            {sending ? 'Sending…' : `Send to ${picked.size === active.length ? 'every store' : count(picked.size, 'store', 'stores')}`}
          </button>
        </div>
        {rows.length > 0 && picked.size === 0 && <p className="muted">Choose at least one store.</p>}

        <section aria-label="Sent before">
          <h2>Sent before <small className="muted">{sent.data ? sent.data.length : ''}</small></h2>
          {sent.loading ? <p className="muted">Loading what was sent…</p> : sent.failed || !sent.data ? (
            <div className="state error" role="alert"><p>What was sent before did not load</p><div className="actions"><button type="button" className="btn" onClick={sent.retry}>Try again</button></div></div>
          ) : sent.data.length === 0 ? (
            <div className="state"><p>Nothing sent yet</p><p className="muted">Each list you send is kept here.</p></div>
          ) : (
            <div className="tablewrap">
              <table className="book pushes">
                <thead><tr><th>Name</th><th>Sent</th><th className="r">Items</th><th className="r">Stores with labels</th></tr></thead>
                <tbody>{sent.data.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Name"><b>{p.name || 'Price update'}</b></td>
                    <td data-label="Sent">{when(p.sent_at)}<small className="sub">{names[p.sent_by.toLowerCase()] ?? p.sent_by}</small></td>
                    <td data-label="Items" className="r">{p.item_count.toLocaleString('en-AU')}</td>
                    <td data-label="Stores with labels" className="r">{p.store_count} of {p.asked_count}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {confirmDialog}
    </>
  )
}
