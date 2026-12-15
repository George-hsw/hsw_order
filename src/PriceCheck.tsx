import { useEffect, useRef, useState, type FormEvent } from 'react'
import Scanner from './Scanner'
import ItemPhoto from './ItemPhoto'
import { useToast } from './Toast'
import { api } from './lib/api'
import { trackError, track } from './lib/analytics/track'
import { beep, primeAudio } from './lib/beep'
import { money, type Product } from './lib/order'
import { dayOf, offerOn, priceOn, untilText } from './lib/offers'
import { divisionLabel } from './lib/sales/model'
import type { StoreRow } from './lib/supabase'
import type { OrderJump } from './Sales'
import type { Line } from './lib/quote'
import { useShareScreen } from './lib/ai/screen'

const STORE_KEY = 'hsw-orders-store' // the same store the Order tab last used
const LIVE_MIN = 2 // characters before matches start to come up
const LIVE_DELAY = 220 // ms after the last key


/**
 * Scan a barcode or type an item number or name, and see the price, the stock at this store and how it has sold here.
 * An item can be added to the store's label print queue, which shows in Labels on every device straight away.
 */
export default function PriceCheck({ stores, multi, onOrder, onQuote, onSales }: { stores: StoreRow[]; multi: boolean; onOrder?: (j: OrderJump) => void; onQuote: (lines: Line[]) => void; onSales?: (storeId: string, code: string) => void }) {
  const toast = useToast()
  const [queuing, setQueuing] = useState(false)
  const [storeId, setStoreId] = useState(() => { try { const s = localStorage.getItem(STORE_KEY); if (s && stores.some((x) => x.id === s)) return s } catch { /* ignore */ } return stores[0]?.id ?? '' })
  const [text, setText] = useState('')
  const [state, setState] = useState<'idle' | 'looking' | 'none' | 'error'>('idle')
  const [results, setResults] = useState<Product[]>([])
  const [picked, setPicked] = useState<Product | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState('')
  const asked = useRef('')
  const typed = useRef('') // what is in the box now: a typed search that comes back after the person has typed more is dropped
  typed.current = text.trim()

  useShareScreen(storeId)
  const store = stores.find((s) => s.id === storeId)

  /** `live` is a search made while typing: it never opens an item by itself and is not counted as a lookup. */
  const find = async (q: string, fromScan = false, live = false): Promise<boolean> => {
    const v = q.trim()
    if (!v || !storeId) return false
    asked.current = v
    setState('looking'); setPicked(null)
    try {
      const found = await api.findItems(storeId, v, true)
      if (asked.current !== v || (live && typed.current !== v)) return false // a newer search has started, or the person has typed on
      setResults(found)
      setState(found.length ? 'idle' : 'none')
      if (!live && (found.length === 1 || (fromScan && found.length))) setPicked(found[0])
      if (!live) track('price_check', { found: found.length }, storeId)
      return found.length > 0
    } catch (e) { trackError('price check', e); setState('error'); return false }
  }

  // Results come up as the person types: from two characters, a moment after they pause. A search already made for this text (a scan, or Find) is not repeated.
  useEffect(() => {
    const v = text.trim()
    if (!v) { asked.current = ''; setResults([]); setPicked(null); setState('idle'); return }
    if (v.length < LIVE_MIN) { asked.current = ''; setResults([]); setPicked(null); setState('idle'); return } // too short: the earlier matches no longer fit what is typed
    if (v === asked.current) return
    const t = setTimeout(() => void find(v, false, true), LIVE_DELAY)
    return () => clearTimeout(t)
  }, [text, storeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => { e.preventDefault(); void find(text) }
  const openScanner = () => { primeAudio(); setScanMsg(''); (document.activeElement as HTMLElement | null)?.blur?.(); setScanning(true) }
  const onScan = async (value: string) => {
    setText(value)
    if (await find(value, true)) { beep('ok'); setScanning(false) } else { beep('miss'); setScanMsg(`${value} is not an item we know`) }
  }
  const changeStore = (id: string) => { setStoreId(id); setPicked(null); setResults([]); try { localStorage.setItem(STORE_KEY, id) } catch { /* ignore */ } }

  const p = picked
  const it = p?.item
  const st = p?.stock
  const today = dayOf()
  const offer = it ? offerOn(it.offers, today) : undefined // sets the price
  const memberOffer = it ? offerOn(it.offers, today, true) : undefined // shown beside it, for members only
  const rrp = it?.price ?? null
  const price = offer?.price ?? rrp
  const status = it?.status.trim().toUpperCase() ?? ''

  const queueLabel = async () => {
    if (!it || price === null) return
    setQueuing(true)
    try {
      const waiting = await api.queueLabel(storeId, { code: it.code, description: it.description || it.code, price, barcode: it.barcode || undefined, qty: 1 })
      track('price_label_queue', {}, storeId)
      toast.success(`Added to the print queue${multi ? ` for ${store?.name}` : ''}. ${waiting} ${waiting === 1 ? 'label' : 'labels'} waiting in Labels.`)
    } catch (e) { trackError('label queue', e); toast.error('Could not add it to the print queue. Check your connection and try again.') }
    finally { setQueuing(false) }
  }

  return (
    <div className="pricecheck">
      <div className="pagehead">
        <div>
          <h1>Price check</h1>
          <p className="muted">{store?.name ?? ''}. Scan a barcode, or type an item number or name.</p>
        </div>
        {multi && (
          <div className="actions">
            <label className="inline">Store
              <select name="store" value={storeId} onChange={(e) => changeStore(e.target.value)}>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </div>
        )}
      </div>

      <section className="sheet viz-card">
        <form className="findrow" onSubmit={submit}>
          <input type="search" name="priceFind" aria-label="Item number, barcode or name" placeholder="Item number, barcode or name" value={text} enterKeyHint="search" autoComplete="off" onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="btn" disabled={state === 'looking'}>Find</button>
          <button type="button" className="btn primary scanbtn" onPointerDown={openScanner} onClick={openScanner}>
            <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M12 8v8M16 8v8" /></svg>
            Scan
          </button>
        </form>
        {state === 'looking' && results.length === 0 && <p className="muted viz-pick">Looking…</p>}
        {state === 'idle' && !p && results.length === 0 && text.trim().length > 0 && text.trim().length < LIVE_MIN && <p className="muted viz-pick">Keep typing: matches appear from {LIVE_MIN} characters.</p>}
        {state === 'none' && <p className="note bad" role="alert">No item matches “{asked.current}”. Check the number or try part of the name.</p>}
        {state === 'error' && <p className="note bad" role="alert">Could not look that up. Check your connection and try again.</p>}
        {!p && results.length > 0 && (
          <>
          <p className="muted viz-pick" role="status" aria-live="polite">{results.length === 30 ? 'The first 30 matches. Type more to narrow it.' : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`}</p>
          <ul className="pricehits">
            {results.map((r) => (
              <li key={r.item.code}>
                <button type="button" className="linkish" onClick={() => setPicked(r)}>
                  <b>{r.item.description || r.item.code}</b>
                  <small>{r.item.code}{priceOn(r.item, today) !== null ? `, ${money(priceOn(r.item, today)!)}` : ''}{offerOn(r.item.offers, today) ? ', on offer' : ''}{r.item.promotion ? ', on promotion' : ''}</small>
                </button>
              </li>
            ))}
          </ul>
          </>
        )}
      </section>

      {p && it && (
        <section className="sheet viz-card priceitem">
          <div className="viz-head">
            <div className="itemhead">
              <ItemPhoto code={it.code} alt={`Photo of ${it.description || it.code}`} />
              <div>
                <h2>{it.description || it.code}</h2>
                <p className="muted">{it.code}{it.barcode ? `, barcode ${it.barcode}` : ''}</p>
              </div>
            </div>
            {results.length > 1 && <button type="button" className="btn" onClick={() => setPicked(null)}>Back to the list</button>}
          </div>

          {(status && status !== 'ACTIVE') || it.blocked || it.promotion || offer ? (
            <p className="pricetags">{offer && <span className="chip paid">On offer</span>}{it.promotion && <span className="chip paid">On promotion</span>}{status && status !== 'ACTIVE' && <span className="chip">{status === 'NEW' ? 'New item' : status}</span>}{it.blocked && <span className="chip warn">Blocked in NAV</span>}</p>
          ) : null}
          <div className="bigprice">
            <span className="pricenow">
              <b className="num">{price !== null ? money(price) : 'No price'}</b>
              {offer && rrp !== null && rrp > offer.price && <s className="num" aria-label={`Regular price ${money(rrp)}`}>{money(rrp)}</s>}
            </span>
            <small className="muted">{offer ? `${offer.name}${rrp !== null && rrp > offer.price ? `, save ${money(Math.round((rrp - offer.price) * 100) / 100)}` : ''}${untilText(offer) ? `, ${untilText(offer)}` : ''}` : price !== null ? 'Regular price including GST' : 'This item has no price in NAV'}</small>
          </div>
          {memberOffer && (
            <div className="memberprice">
              <span>Member price</span>
              <b className="num">{money(memberOffer.price)}</b>
              <small>{memberOffer.name}{untilText(memberOffer) ? `, ${untilText(memberOffer)}` : ''}. Add the member on the POS.</small>
            </div>
          )}

          <dl className="facts">
            <div><dt>In stock here</dt><dd className="num">{st ? st.inventory : 'No stock record'}</dd></div>
            <div><dt>On order</dt><dd className="num">{st ? st.qty_on_po : '–'}</dd></div>
            {!!st?.transfer_in && <div><dt>On its way (transfer)</dt><dd className="num">{st.transfer_in}</dd></div>}
            <div><dt>Order in multiples of</dt><dd className="num">{st?.moq ?? 1}</dd></div>
            <div><dt>Vendor</dt><dd>{st?.vendor_no ?? it.vendor_no ?? '–'}{it.vendor_item_no ? ` (${it.vendor_item_no})` : ''}</dd></div>
            <div><dt>Category</dt><dd>{it.division ? divisionLabel(it.division) : '–'}{it.category ? `, ${it.category}` : ''}</dd></div>
          </dl>

          <div className="actions">
            {onSales && <button type="button" className="btn" onClick={() => onSales(storeId, it.code)}>How it has sold here</button>}
            <button type="button" className="btn" onClick={() => { track('price_check_quote', {}, storeId); onQuote([{ code: it.code, qty: '1', ownDescription: '', ownPrice: '', discPct: '' }]) }}>Start a quote</button>
            {price !== null && <button type="button" className="btn" onClick={() => void queueLabel()} disabled={queuing}>Add to print queue</button>}
            {onOrder && (st?.vendor_no ?? it.vendor_no) && <button type="button" className="btn primary" onClick={() => onOrder({ storeId, vendor: (st?.vendor_no ?? it.vendor_no)!, item: it.code })}>Order this item</button>}
          </div>
        </section>
      )}

      {scanning && <Scanner onScan={onScan} onClose={() => setScanning(false)} feedback={scanMsg} />}
    </div>
  )
}
