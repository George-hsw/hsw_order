import { useEffect, useMemo, useState } from 'react'
import Loading from './Loading'
import { api } from './lib/api'
import { trackError } from './lib/analytics/track'
import { dayLabel } from './lib/offers'
import { money, type Product } from './lib/order'
import { shownStock } from './lib/orderview'
import { groupPromos } from './lib/promo'
import { noOrderReason } from './lib/vendorRules'
import type { OrderJump } from './Sales'
import type { StoreRow } from './lib/supabase'

interface Props { multi: boolean; stores: StoreRow[]; isAdmin: boolean; onOrder: (j: OrderJump) => void }

const STORE_KEY = 'hsw-orders-store' // the same store as Order
type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; products: Product[]; blocked: Set<string> }

/** Every item on a promotional cost at the store today, by supplier, the supplier with the most items first. */
export default function Promo({ multi, stores, isAdmin, onOrder }: Props) {
  const [storeId, setStoreId] = useState(() => {
    try { const s = localStorage.getItem(STORE_KEY); if (s && stores.some((x) => x.id === s)) return s } catch { /* ignore */ }
    return stores[0]?.id ?? ''
  })
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [q, setQ] = useState('')

  useEffect(() => {
    if (!storeId) return
    let live = true
    setLoad({ phase: 'loading' })
    Promise.all([api.promoItems(storeId), api.blockedItems(storeId).catch((e) => { trackError('blocked items', e); return [] })])
      .then(([products, blocked]) => live && setLoad({ phase: 'ready', products, blocked: new Set(blocked.map((b) => b.item_code)) }))
      .catch((e) => { trackError('promo items', e); if (live) setLoad({ phase: 'error' }) })
    return () => { live = false }
  }, [storeId, attempt])

  const changeStore = (id: string) => {
    setStoreId(id)
    try { localStorage.setItem(STORE_KEY, id) } catch { /* ignore */ }
  }

  // What Order would list: no status this vendor's items may not be ordered under, and no item the store blocked (the admin sees those, as in Order).
  const groups = useMemo(() => {
    if (load.phase !== 'ready') return []
    const term = q.trim().toLowerCase()
    return groupPromos(load.products.filter((p) =>
      !noOrderReason(p.stock?.vendor_no ?? '', p.item.status) && (isAdmin || !load.blocked.has(p.item.code)) &&
      (!term || [p.stock?.vendor_no, p.item.code, p.item.description].some((v) => v?.toLowerCase().includes(term)))))
  }, [load, q, isAdmin])
  const total = groups.reduce((a, g) => a + g.products.length, 0)
  const storeName = stores.find((s) => s.id === storeId)?.name ?? ''

  if (!stores.length) return <div className="state"><p>No stores yet</p><p className="muted">Add a store on the Stores tab first.</p></div>

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Promo</h1>
          <p className="muted">Items on a promotional cost at {storeName || 'your store'} today, by supplier.</p>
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

      <div className="filters">
        <input type="search" name="promoSearch" aria-label="Search promotions" placeholder="Search by supplier, item or description…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {load.phase === 'loading' ? <Loading rows={4} />
        : load.phase === 'error' ? (
          <div className="state error" role="alert"><p>Promotions did not load</p><p className="muted">Check your connection and try again.</p>
            <div className="actions"><button type="button" className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button></div></div>
        ) : groups.length === 0 ? (
          <div className="state"><p>{q.trim() ? 'No promotions match' : 'No promotions running'}</p>
            <p className="muted">{q.trim() ? 'Try a different search.' : 'Promotional costs from LS show here while they run.'}</p></div>
        ) : (<>
          <p className="muted">{groups.length} {groups.length === 1 ? 'supplier' : 'suppliers'}, {total} {total === 1 ? 'item' : 'items'} on promo.</p>
          <div className="sheet">
          {groups.map((g) => (
            <section className="block" key={g.vendor} aria-label={`${g.vendor} promotions`}>
              <h2>{g.vendor} <small>{g.products.length} {g.products.length === 1 ? 'item' : 'items'} on promo, {g.firstEnd === g.lastEnd ? `until ${dayLabel(g.firstEnd)}` : `ending ${dayLabel(g.firstEnd)} to ${dayLabel(g.lastEnd)}`}</small></h2>
              <div className="actions"><button type="button" className="btn primary" onClick={() => onOrder({ storeId, vendor: g.vendor, item: '', show: 'promo' })}>Order from {g.vendor}</button></div>
              <div className="tablewrap">
                <table className="book promolist">
                  <thead><tr><th>Item</th><th>Description</th><th className="r">Promo cost</th><th className="r">Normal cost</th><th>Ends</th><th className="r">In stock</th></tr></thead>
                  <tbody>
                    {g.products.map((p) => {
                      const until = p.stock!.cost_promo_until!
                      const normal = p.stock?.normal_cost
                      const tip = `Promo cost until ${dayLabel(until)}.${normal ? ` Normal cost ${money(normal)} each, ex GST.` : ''}`
                      return (
                        <tr key={p.item.code}>
                          <td data-label="Item" className="num">{p.item.code}</td>
                          <td data-label="Description" className="desc">{p.item.description}</td>
                          <td data-label="Promo cost" className="r"><span className="chk promo soldtip" tabIndex={0} role="note" data-tip={tip} aria-label={`${money(p.stock!.store_cost)}. ${tip}`}>{money(p.stock!.store_cost)}</span></td>
                          <td data-label="Normal cost" className="r">{normal ? money(normal) : '–'}</td>
                          <td data-label="Ends">{dayLabel(until)}</td>
                          <td data-label="In stock" className="r">{shownStock(p.stock?.inventory) ?? '–'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          </div>
        </>)}
    </>
  )
}
