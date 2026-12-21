import { PRICE, type LabelJob, type QueueItem, type Category } from './labels'
import type { LabelPush } from './labelPush'
import { codeLines, suppliersOf, type CustomerOrderNeed } from './customerOrders'
import { priceLabelRefs, type Counted, type OverdueInvoice, type PromoCounted } from './notifications'
import { DEFAULT_COVER } from './insights'
import { persistGet, persistSet } from './persist'
import { countOpt, readAll } from './readAll'
import { ConflictError, CountConflictError, type OrderData, type OrdersApi, type VendorList } from './api'
import type { Product } from './order'
import { promoToday } from './promo'
import { OFFER_SELECT, groupOffers, type OfferLineRow } from './offers'
import { supabase, type CountLine, type CountRow, type CountSummary, type ItemRow, type OrderLine, type OrderRow, type OrderSummary, type StockRow, type SyncRun, type UncountedItem } from './supabase'

const db = () => {
  if (!supabase) throw new Error('No Supabase connection')
  return supabase
}


const HIDDEN_KEY = 'hsw-hidden-notices'
const ITEM_COLUMNS = 'code,description,vendor_no,vendor_item_no,barcode,division,category,status,price,sales_uom,base_uom,blocked,exclude_from_replen,promotion'
const STOCK_COLUMNS = 'store_id,item_code,inventory,qty_on_po,transfer_in,unavailable,qty_sold_not_posted,moq,store_cost,cost_promo_until,normal_cost,sales_qty,vendor_no,po_blocked,synced_at'

// A vendor's range changes only when the nightly sync runs. So it is kept in memory for a few minutes, and on the device for as long as the store's last
// sync is the one it was read after: opening a vendor again, or reopening the app, then needs no round trip for it at all.
const rangeCache = new Map<string, { at: number; sync?: string; products: Product[] }>()
const lastSync = new Map<string, string>() // each store's latest sync time, learned when the vendor list loads
const RANGE_TTL = 10 * 60 * 1000

const linesOf = async (orderId: string): Promise<OrderLine[]> =>
  readAll<OrderLine>((from, to, count) =>
    db().from('order_lines').select('*', countOpt(count)).eq('order_id', orderId).order('updated_at', { ascending: false }).order('id').range(from, to))

const countLinesOf = async (countId: string): Promise<CountLine[]> =>
  (await readAll<CountLine>((from, to, count) =>
    db().from('stock_count_lines').select('*', countOpt(count)).eq('count_id', countId).order('updated_at', { ascending: false }).order('id').range(from, to)))
    .map((l) => ({ ...l, counted: Number(l.counted), system_qty: Number(l.system_qty), unit_cost: Number(l.unit_cost) }))

async function labelQueueOf(storeId: string): Promise<QueueItem[]> {
  const { data, error } = await db().from('label_queue').select('item_code,description,price,barcode,qty,discount,category,custom').eq('store_id', storeId).order('added_at').order('item_code')
  if (error) throw new Error(error.message)
  return ((data ?? []) as { item_code: string; description: string; price: number | string | null; barcode: string | null; qty: number; discount: string; category: Category; custom: boolean }[])
    .map((r) => ({ code: r.item_code, description: r.description, price: r.price === null ? null : Number(r.price), barcode: r.barcode ?? undefined, qty: r.qty, discount: r.discount, category: r.category, ...(r.custom ? { custom: true } : {}) }))
}

async function labelSeparateOf(storeId: string): Promise<boolean> {
  const { data, error } = await db().from('label_prefs').select('separate').eq('store_id', storeId).maybeSingle()
  if (error) throw new Error(error.message)
  return !!(data as { separate: boolean } | null)?.separate
}

/** A store's vendors with their item counts, from one of the two database lists: every item, or only those that can be ordered. */
async function vendorList(fn: 'store_vendors' | 'order_vendors', storeId: string): Promise<VendorList> {
  // Two tiny requests at once: the vendors with their item counts, and when this store last synced.
  const [vendorRes, syncRes] = await Promise.all([
    db().rpc(fn, { p_store: storeId }),
    db().from('sync_runs').select('finished_at').eq('store_id', storeId).eq('ok', true).not('finished_at', 'is', null)
      .order('finished_at', { ascending: false }).limit(1),
  ])
  if (vendorRes.error) throw new Error(vendorRes.error.message)
  const options = ((vendorRes.data ?? []) as { vendor_no: string; items: number | string }[]).map((r) => ({ vendor: r.vendor_no, items: Number(r.items) }))
  const syncedAt = (syncRes.data?.[0] as { finished_at: string } | undefined)?.finished_at
  if (syncedAt) lastSync.set(storeId, syncedAt)
  return { options, syncedAt }
}

export const supabaseApi: OrdersApi = {
  vendors: (storeId) => vendorList('store_vendors', storeId),
  orderVendors: (storeId) => vendorList('order_vendors', storeId),

  async range(storeId, vendor): Promise<Product[]> {
    const key = storeId + '|' + vendor
    const sync = lastSync.get(storeId)
    const hit = rangeCache.get(key)
    if (hit && (Date.now() - hit.at < RANGE_TTL || (sync && hit.sync === sync))) return hit.products
    if (sync) {
      const saved = await persistGet<Product[]>('range|' + key, sync)
      if (saved) { rangeCache.set(key, { at: Date.now(), sync, products: saved }); return saved }
    }
    type Row = StockRow & { items: ItemRow }
    const rows = await readAll<Row>((from, to, count) =>
      db().from('store_stock').select(STOCK_COLUMNS + ',items!inner(' + ITEM_COLUMNS + ')', countOpt(count))
        .eq('store_id', storeId).eq('vendor_no', vendor).order('item_code').range(from, to))
    const products = rows.map(({ items, ...stock }) => ({ item: items, stock }))
    rangeCache.set(key, { at: Date.now(), sync, products })
    if (sync) void persistSet('range|' + key, sync, products)
    return products
  },

  async promoItems(storeId): Promise<Product[]> {
    type Row = StockRow & { items: ItemRow }
    const rows = await readAll<Row>((from, to, count) =>
      db().from('store_stock').select(STOCK_COLUMNS + ',items!inner(' + ITEM_COLUMNS + ')', countOpt(count))
        .eq('store_id', storeId).gte('cost_promo_until', promoToday()).gt('store_cost', 0).not('vendor_no', 'is', null)
        .order('vendor_no').order('item_code').range(from, to))
    return rows.map(({ items, ...stock }) => ({ item: items, stock }))
  },

  async findOrder(storeId, vendor): Promise<OrderData | null> {
    const { data, error } = await db().from('orders').select('*').eq('store_id', storeId).eq('vendor_no', vendor).neq('status', 'ordered').maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    const order = data as OrderRow
    return { order, lines: await linesOf(order.id) }
  },

  async openOrder(storeId, vendor): Promise<OrderData> {
    const { data, error } = await db().rpc('open_order', { p_store: storeId, p_vendor: vendor })
    if (error) throw new Error(error.message)
    const order = data as OrderRow
    return { order, lines: await linesOf(order.id) }
  },

  async drafts(storeId): Promise<OrderSummary[]> {
    const { data, error } = await db().from('order_summaries').select('*').eq('store_id', storeId).neq('status', 'ordered').order('vendor_no')
    if (error) throw new Error(error.message)
    // An order with no lines is not an order yet (an earlier version created one on opening a vendor), so it is not listed.
    return ((data ?? []) as (OrderSummary & { store_name: string })[]).filter((r) => r.lines > 0).map((r) => ({ ...r, stores: { name: r.store_name } }))
  },

  async saveLine(orderId, _email, input, baseRevision) {
    const { data, error } = await db().rpc('save_line', {
      p_order: orderId, p_item: input.item.code, p_qty: input.qty, p_base: baseRevision, p_unit_cost: input.unitCost,
      p_division: input.item.division, p_description: input.item.description, // the line's vendor is its order's vendor, set in the database
      p_vendor_item: input.item.vendor_item_no, p_uom: input.item.base_uom ?? input.item.sales_uom,
    })
    if (error) throw new Error(error.message)
    const result = data as { status: 'ok' | 'conflict'; current?: OrderLine | null }
    if (result.status === 'conflict') throw new ConflictError(result.current ?? undefined)
    return linesOf(orderId)
  },

  subscribe(orderId, onLines) {
    // Any change to this order's lines (from any device) reloads the whole set, so the screen never shows a half-applied state.
    // Reloading also covers a dropped connection: when the channel re-joins, the lines are fetched again.
    const reload = () => { linesOf(orderId).then(onLines).catch(() => { /* the next change or reconnect tries again */ }) }
    const channel = db()
      .channel(`order-lines-${orderId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_lines', filter: `order_id=eq.${orderId}` }, reload)
      .subscribe((status) => { if (status === 'SUBSCRIBED') reload() })
    return () => { void db().removeChannel(channel) }
  },

  async setStatus(orderId, status, navRef) {
    const { data, error } = await db().rpc('set_order_status', { p_order: orderId, p_status: status, p_nav_ref: navRef ?? null })
    if (error) throw new Error(error.message)
    return data as OrderRow
  },

  async deleteOrder(orderId) {
    const { error } = await db().rpc('delete_order', { p_order: orderId })
    if (error) throw new Error(error.message)
  },

  async receiveOrder(orderId, lines, note) {
    const { error } = await db().rpc('receive_order', { p_order: orderId, p_lines: lines, p_note: note })
    if (error) throw new Error(error.message)
  },

  async listOrders(storeIds): Promise<OrderSummary[]> {
    if (!storeIds.length) return []
    const rows = await readAll<OrderSummary & { store_name: string }>((from, to, count) =>
      db().from('order_summaries').select('*', countOpt(count)).in('store_id', storeIds).order('created_at', { ascending: false }).order('id').range(from, to))
    return rows.filter((r) => r.status !== 'open' || r.lines > 0).map((r) => ({ ...r, stores: { name: r.store_name } }))
  },

  orderLines: linesOf,

  async syncRuns(): Promise<SyncRun[]> {
    const { data, error } = await db().from('sync_runs').select('store_id,finished_at,ok,rows,message').not('store_id', 'is', null)
      .not('finished_at', 'is', null).order('finished_at', { ascending: false }).limit(500)
    if (error) throw new Error(error.message)
    const latest = new Map<string, SyncRun>() // newest first, so the first one seen per store is its latest
    for (const r of (data ?? []) as SyncRun[]) if (!latest.has(r.store_id)) latest.set(r.store_id, r)
    return [...latest.values()]
  },

  async itemImage(code) {
    if (!supabase) return null
    const { data, error } = await supabase.functions.invoke('item-image', { body: { code } })
    return !error && data instanceof Blob && data.size > 0 ? data : null
  },

  async findItems(storeId, query, everyItem = false): Promise<Product[]> {
    const clean = query.trim().replace(/[,()"%*\\]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!clean) return []
    const lookIn = async (table: 'items' | 'nav_items', columns: string): Promise<ItemRow[]> => {
      if (!clean.includes(' ')) {
        // A barcode (with or without leading zeros) or an exact item number.
        const digits = /^\d+$/.test(clean) ? clean.replace(/^0+/, '') : ''
        const forms = new Set<string>([clean, clean.toUpperCase()])
        if (digits) for (const pad of [0, 1, 2, 3, 4, 5]) forms.add('0'.repeat(pad) + digits)
        const { data, error } = await db().from(table).select(columns).or([...forms].flatMap((f) => [`barcode.eq.${f}`, `code.eq.${f}`]).join(',')).limit(5)
        if (error) throw new Error(error.message)
        if (data?.length) return data as unknown as ItemRow[]
      }
      // Words from the name (every word must appear), or the start of an item number.
      const words = clean.split(' ').slice(0, 5)
      let q = db().from(table).select(columns)
      if (words.length === 1) q = q.or(`description.ilike.%${words[0]}%,code.ilike.${words[0]}%`)
      else for (const w of words) q = q.ilike('description', `%${w}%`)
      const { data, error } = await q.order('description').limit(30)
      if (error) throw new Error(error.message)
      return (data ?? []) as unknown as ItemRow[]
    }
    let items = await lookIn('items', ITEM_COLUMNS)
    // Labels and Price check: an EX-APL item no store ranges is still found, from nav_items. Never offered for ordering.
    if (!items.length && everyItem) {
      items = (await lookIn('nav_items', 'code,description,price,status,barcode')).map((i) => ({
        ...i, vendor_no: null, vendor_item_no: null, division: null, category: null, sales_uom: null, base_uom: null, blocked: false, exclude_from_replen: false,
      }))
    }
    if (!items.length) return []
    const codes = items.map((i) => i.code)
    const [{ data: stock, error }, { data: lines, error: offerError }] = await Promise.all([
      db().from('store_stock').select(STOCK_COLUMNS).eq('store_id', storeId).in('item_code', codes),
      db().from('offer_lines').select(OFFER_SELECT).in('item_code', codes),
    ])
    if (error) throw new Error(error.message)
    // Offers that cannot be read (for example before migration 105 is live) leave every item at its regular price, never a failed lookup.
    const byCode = new Map(((stock ?? []) as StockRow[]).map((s) => [s.item_code, s]))
    const offers = groupOffers(offerError ? [] : (lines ?? []) as unknown as OfferLineRow[])
    return items.map((item) => ({ item: { ...item, price: item.price === null ? null : Number(item.price), offers: offers.get(item.code) }, stock: byCode.get(item.code) }))
  },

  async orderNeeds(storeIds) {
    if (!storeIds.length) return []
    const { data, error } = await db().rpc('order_needs', { p_stores: storeIds })
    if (error) throw new Error(error.message)
    return ((data ?? []) as { store_id: string; vendor_no: string; items: number; units: number | string; cost: number | string; held: number; customers: number }[])
      .map((r) => ({ store_id: r.store_id, vendor_no: r.vendor_no, items: Number(r.items), units: Number(r.units), cost: Number(r.cost), held: Number(r.held), customers: Number(r.customers) }))
  },
  async orderSuppliers(docs) {
    const codes = [...new Set(docs.flatMap((d) => codeLines(d.payload).map((l) => l.code)))]
    const storeIds = [...new Set(docs.map((d) => d.store_id))]
    const own = new Map<string, string | null>(), at = new Map<string, string | null>()
    for (let n = 0; n < codes.length; n += 150) { // in batches, so a long list of items still fits in one request
      const part = codes.slice(n, n + 150)
      const [items, stock] = await Promise.all([
        db().from('items').select('code,vendor_no').in('code', part),
        db().from('store_stock').select('store_id,item_code,vendor_no').in('store_id', storeIds).in('item_code', part),
      ])
      if (items.error) throw new Error(items.error.message)
      if (stock.error) throw new Error(stock.error.message)
      for (const i of (items.data ?? []) as { code: string; vendor_no: string | null }[]) own.set(i.code, i.vendor_no)
      for (const s of (stock.data ?? []) as { store_id: string; item_code: string; vendor_no: string | null }[]) at.set(s.store_id + '|' + s.item_code, s.vendor_no)
    }
    return new Map(docs.map((d) => [d.id, suppliersOf(d.payload, (code) => at.get(d.store_id + '|' + code) ?? own.get(code))]))
  },

  async customerOrders(storeIds): Promise<CustomerOrderNeed[]> {
    if (!storeIds.length) return []
    const { data, error } = await db().from('documents').select('id,store_id,doc_number,customer_name,created_at,payload')
      .eq('doc_type', 'Customer Order').eq('fulfilment', 'to_order').in('store_id', storeIds).order('created_at').limit(500)
    if (error) throw new Error(error.message)
    const docs = (data ?? []) as { id: string; store_id: string; doc_number: string; customer_name: string; created_at: string; payload: unknown }[]
    const wanted = docs.map((d) => ({ ...d, want: codeLines(d.payload) })).filter((d) => d.want.length)
    const codes = [...new Set(wanted.flatMap((d) => d.want.map((w) => w.code)))]
    if (!codes.length) return []
    const [items, stock] = await Promise.all([
      db().from('items').select('code,description,vendor_no').in('code', codes),
      db().from('store_stock').select('store_id,item_code,vendor_no').in('store_id', storeIds).in('item_code', codes),
    ])
    if (items.error) throw new Error(items.error.message)
    if (stock.error) throw new Error(stock.error.message)
    const item = new Map(((items.data ?? []) as { code: string; description: string; vendor_no: string | null }[]).map((i) => [i.code, i]))
    const vendorAt = new Map(((stock.data ?? []) as { store_id: string; item_code: string; vendor_no: string | null }[]).map((s) => [s.store_id + '|' + s.item_code, s.vendor_no]))
    return wanted.map(({ want, payload: _p, ...d }) => ({
      ...d,
      lines: want.map((w) => ({ code: w.code, qty: w.qty, description: item.get(w.code)?.description ?? w.code, vendor: vendorAt.get(d.store_id + '|' + w.code) ?? item.get(w.code)?.vendor_no ?? null })),
    }))
  },

  async setFulfilment(docId, to) {
    const { error } = await db().from('documents').update({ fulfilment: to }).eq('id', docId)
    if (error) throw new Error(error.message)
  },

  async lowStock(storeIds) {
    if (!storeIds.length) return []
    const { data, error } = await db().rpc('low_stock_by_vendor', { p_stores: storeIds })
    if (error) throw new Error(error.message)
    return (data ?? []) as Counted[]
  },

  async newItems(storeIds) {
    if (!storeIds.length) return []
    const { data, error } = await db().rpc('new_items_by_vendor', { p_stores: storeIds })
    if (error) throw new Error(error.message)
    return (data ?? []) as Counted[]
  },

  async newPromos(storeIds) {
    if (!storeIds.length) return []
    const { data, error } = await db().rpc('new_promos_by_vendor', { p_stores: storeIds })
    if (error) throw new Error(error.message)
    return (data ?? []) as PromoCounted[]
  },

  async overdueInvoices(storeIds): Promise<OverdueInvoice[]> {
    if (!storeIds.length) return []
    const today = new Date().toLocaleDateString('en-CA')
    const { data, error } = await db().from('documents').select('store_id,doc_number,customer_name,total_cents,due_date,payments(amount_cents)')
      .eq('doc_type', 'Tax Invoice').is('archived_at', null).in('status', ['open', 'part_paid']).lt('due_date', today).in('store_id', storeIds).order('due_date').limit(300)
    if (error) throw new Error(error.message)
    return ((data ?? []) as { store_id: string; doc_number: string; customer_name: string; total_cents: number; due_date: string; payments: { amount_cents: number }[] }[])
      .map((d) => ({ store_id: d.store_id, doc_number: d.doc_number, customer_name: d.customer_name, due_date: d.due_date, balance_cents: d.total_cents - d.payments.reduce((a, p) => a + p.amount_cents, 0) }))
      .filter((d) => d.balance_cents > 0)
  },

  // Hidden notices. If the table is not there yet (before migration 017) they are kept in this browser instead.
  async dismissals() {
    const out = new Map<string, string>()
    const now = new Date().toISOString()
    try { const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '{}') as Record<string, string>; for (const [k, u] of Object.entries(raw)) if (u > now) out.set(k, u) } catch { /* ignore */ }
    const { data, error } = await db().from('notice_dismissals').select('key,until').gt('until', now)
    if (!error) for (const r of (data ?? []) as { key: string; until: string }[]) out.set(r.key, r.until)
    return out
  },

  async dismiss(keys, until) {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '{}') as Record<string, string>
      for (const k of keys) raw[k] = until
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(raw))
    } catch { /* ignore */ }
    const { data: u } = await db().auth.getUser()
    if (!u.user) return
    const { error } = await db().from('notice_dismissals').upsert(keys.map((key) => ({ user_id: u.user!.id, key, until })), { onConflict: 'user_id,key' })
    if (error) throw new Error(error.message)
  },

  async coverTarget(storeId) {
    const { data, error } = await db().from('store_prefs').select('cover_weeks').eq('store_id', storeId).maybeSingle()
    if (error) return DEFAULT_COVER // before migration 015 is deployed there is no table: use the default
    return Number((data as { cover_weeks: number } | null)?.cover_weeks ?? DEFAULT_COVER)
  },

  async vendorCover(vendorNo) {
    const { data, error } = await db().from('vendor_cover').select('cover_weeks').eq('vendor_no', vendorNo).maybeSingle()
    if (error) return null // before migration 065 is deployed there is no table: the store's own target applies
    const w = Number((data as { cover_weeks: number } | null)?.cover_weeks)
    return Number.isFinite(w) && w > 0 ? w : null
  },

  async safetyZ() {
    const { data, error } = await db().from('order_settings').select('value').eq('key', 'safety_z').maybeSingle()
    if (error) return 0 // before migration 074 is deployed there is no table: no buffer
    const z = Number((data as { value: number } | null)?.value)
    return Number.isFinite(z) && z > 0 ? z : 0
  },

  async setCoverTarget(storeId, weeks, email) {
    const { error } = await db().from('store_prefs').upsert({ store_id: storeId, cover_weeks: weeks, updated_by: email, updated_at: new Date().toISOString() }, { onConflict: 'store_id' })
    if (error) throw new Error(error.message)
  },

  async blockedItems(storeId) {
    const { data, error } = await db().from('store_blocked_items').select('item_code,reason,blocked_by,blocked_at,items(description,vendor_no)').eq('store_id', storeId).order('blocked_at', { ascending: false })
    if (error) throw new Error(error.message)
    type Row = { item_code: string; reason: string; blocked_by: string | null; blocked_at: string; items: { description: string; vendor_no: string | null } | { description: string; vendor_no: string | null }[] | null }
    return ((data ?? []) as unknown as Row[]).map((r) => { const it = Array.isArray(r.items) ? r.items[0] : r.items; return { item_code: r.item_code, description: it?.description ?? r.item_code, vendor_no: it?.vendor_no ?? null, reason: r.reason, blocked_by: r.blocked_by, blocked_at: r.blocked_at } })
  },

  async setBlocked(storeId, itemCode, blocked, email, reason = '') {
    if (blocked) {
      const { error } = await db().from('store_blocked_items').insert({ store_id: storeId, item_code: itemCode, reason: reason.trim().slice(0, 200) }) // blocked_by is filled in by the database from the login
      if (error && error.code !== '23505') throw new Error(error.message) // 23505: already blocked, which is what was asked
    } else {
      const { error } = await db().from('store_blocked_items').delete().eq('store_id', storeId).eq('item_code', itemCode)
      if (error) throw new Error(error.message)
    }
    rangeCache.clear() // what the order screens list has changed
  },

  // ---------- Stock take ----------
  async listCounts(storeIds) {
    if (!storeIds.length) return []
    const rows = await readAll<CountSummary>((from, to, count) =>
      db().from('stock_count_summaries').select('*', countOpt(count)).in('store_id', storeIds).order('created_at', { ascending: false }).order('id').range(from, to))
    return rows.map((r) => ({ ...r, gain_value: Number(r.gain_value), loss_value: Number(r.loss_value) }))
  },

  async openCount(storeId, kind, name, scopeType, scopeValue) {
    const { data, error } = await db().rpc('open_count', { p_store: storeId, p_kind: kind, p_name: name, p_scope_type: scopeType, p_scope_value: scopeValue })
    if (error) throw new Error(error.message)
    return data as CountRow
  },

  countLines: countLinesOf,

  async saveCountLine(countId, input, baseRevision) {
    const { item, stock } = input
    const { data, error } = await db().rpc('save_count_line', {
      p_count: countId, p_item: item.code, p_counted: input.counted, p_base: baseRevision,
      p_description: item.description, p_division: item.division, p_category: item.category, p_vendor: stock?.vendor_no ?? item.vendor_no,
      p_vendor_item: item.vendor_item_no, p_uom: item.base_uom ?? item.sales_uom,
    })
    if (error) throw new Error(error.message)
    const result = data as { status: 'ok' | 'conflict'; current?: CountLine | null }
    if (result.status === 'conflict') throw new CountConflictError(result.current ?? undefined)
    return countLinesOf(countId)
  },

  subscribeCount(countId, onLines) {
    // Any change to this count's lines (from any device) reloads the whole set, as the order screen does.
    const reload = () => { countLinesOf(countId).then(onLines).catch(() => { /* the next change or reconnect tries again */ }) }
    const channel = db()
      .channel(`count-lines-${countId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_count_lines', filter: `count_id=eq.${countId}` }, reload)
      .subscribe((status) => { if (status === 'SUBSCRIBED') reload() })
    return () => { void db().removeChannel(channel) }
  },

  async setCountStatus(countId, status) {
    const { data, error } = await db().rpc('set_count_status', { p_count: countId, p_status: status })
    if (error) throw new Error(error.message)
    return data as CountRow
  },

  async postCountSide(countId, side, ref) {
    const { data, error } = await db().rpc('post_count_side', { p_count: countId, p_side: side, p_ref: ref })
    if (error) throw new Error(error.message)
    return data as CountRow
  },

  labelQueue: labelQueueOf,

  subscribeLabelQueue(storeId, onQueue) {
    // Any change from any device reloads the whole queue; only the newest answer is shown. A delete cannot be filtered by store
    // in Realtime, so every delete reloads (Row Level Security still decides what the reload returns).
    let latest = 0
    const reload = () => { const n = ++latest; labelQueueOf(storeId).then((q) => { if (n === latest) onQueue(q) }).catch(() => { /* the next change or reconnect tries again */ }) }
    const channel = db()
      .channel(`label-queue-${storeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'label_queue', filter: `store_id=eq.${storeId}` }, reload)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'label_queue' }, reload)
      .subscribe((status) => { if (status === 'SUBSCRIBED') reload() })
    return () => { latest++; void db().removeChannel(channel) }
  },

  async queueLabel(storeId, item) {
    const { data, error } = await db().rpc('queue_label', { p_store: storeId, p_item: item.code, p_description: item.description, p_price: item.price, p_barcode: item.barcode ?? null, p_qty: item.qty, p_category: item.category ?? '', ...(item.custom ? { p_custom: true } : {}) })
    if (error) throw new Error(error.message)
    return Number(data)
  },
  async setQueuedLabel(storeId, code, { code: to, ...change }, category = '') {
    const { error } = await db().from('label_queue').update(to === undefined ? change : { ...change, item_code: to }).eq('store_id', storeId).eq('item_code', code).eq('category', category)
    if (error) throw new Error(error.message)
  },
  async takeLabels(storeId, taken) {
    const { error } = await db().rpc('take_labels', { p_store: storeId, p_taken: taken })
    if (error) throw new Error(error.message)
  },

  async moveLabels(storeId, code, from, to) {
    const { error } = await db().rpc('move_labels', { p_store: storeId, p_item: code, p_from: from, p_to: to })
    if (error) throw new Error(error.message)
  },

  labelSeparate: labelSeparateOf,
  subscribeLabelSeparate(storeId, onChange) {
    let latest = 0
    const reload = () => { const n = ++latest; labelSeparateOf(storeId).then((on) => { if (n === latest) onChange(on) }).catch(() => { /* the next change or reconnect tries again */ }) }
    const channel = db()
      .channel(`label-prefs-${storeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'label_prefs', filter: `store_id=eq.${storeId}` }, reload)
      .subscribe((status) => { if (status === 'SUBSCRIBED') reload() })
    return () => { latest++; void db().removeChannel(channel) }
  },
  async setLabelSeparate(storeId, separate) {
    const email = (await db().auth.getSession()).data.session?.user.email ?? ''
    const { error } = await db().from('label_prefs').upsert({ store_id: storeId, separate, updated_by: email, updated_at: new Date().toISOString() }, { onConflict: 'store_id' })
    if (error) throw new Error(error.message)
  },

  async listLabelJobs(storeId) {
    const { data, error } = await db().from('label_jobs').select('*').eq('store_id', storeId).order('printed_at', { ascending: false }).limit(100)
    if (error) throw new Error(error.message)
    return (data ?? []) as LabelJob[]
  },
  async saveLabelJob(job) {
    const row = { store_id: job.store_id, template: job.template, start_at: job.start_at, barcode: job.barcode, teal: job.teal, lines: job.lines, label_count: job.label_count }
    const q = job.id ? db().from('label_jobs').update({ ...row, printed_at: new Date().toISOString() }).eq('id', job.id) : db().from('label_jobs').insert(row)
    const { data, error } = await q.select('*').single()
    if (error) throw new Error(error.message)
    return data as LabelJob
  },
  async deleteLabelJob(id) {
    const { error } = await db().from('label_jobs').delete().eq('id', id)
    if (error) throw new Error(error.message)
  },
  async pushPriceLabels(name, storeIds, items) {
    const { data, error } = await db().rpc('push_price_labels', { p_name: name, p_stores: storeIds, p_items: items.map((i) => ({ code: i.code, description: i.description, price: i.price, barcode: i.barcode ?? null })) })
    if (error) throw new Error(error.message)
    return ((data ?? []) as { got_store: string; got_items: number }[]).map((r) => ({ store_id: r.got_store, items: r.got_items }))
  },
  async labelPushes() {
    const { data, error } = await db().from('label_pushes').select('*').order('sent_at', { ascending: false }).limit(100)
    if (error) throw new Error(error.message)
    return (data ?? []) as LabelPush[]
  },
  async priceLabelsWaiting(storeIds) {
    if (!storeIds.length) return []
    const { data, error } = await db().from('label_queue').select('store_id,added_at').eq('category', PRICE).in('store_id', storeIds)
    if (error) throw new Error(error.message)
    return priceLabelRefs((data ?? []) as { store_id: string; added_at: string }[])
  },
  subscribePriceLabels(onChange) {
    // A delete cannot be filtered in Realtime, so every delete the person may see asks for a fresh count.
    const channel = db()
      .channel('price-labels')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'label_queue', filter: `category=eq.${PRICE}` }, onChange)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'label_queue' }, onChange)
      .subscribe()
    return () => { void db().removeChannel(channel) }
  },
  async deleteCount(countId) {
    const { error } = await db().rpc('delete_count', { p_count: countId })
    if (error) throw new Error(error.message)
  },

  async uncounted(countId, limit) {
    const { data, error } = await db().rpc('count_uncounted', { p_count: countId, p_limit: limit })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as (UncountedItem & { total: number | string })[]
    return { items: rows.map(({ total: _t, ...r }) => ({ ...r, inventory: Number(r.inventory), store_cost: Number(r.store_cost) })), total: Number(rows[0]?.total ?? 0) }
  },

  async zeroUncounted(countId) {
    const { data, error } = await db().rpc('count_zero_uncounted', { p_count: countId })
    if (error) throw new Error(error.message)
    return Number(data ?? 0)
  },

  async categories(storeId) {
    const { data, error } = await db().rpc('store_categories', { p_store: storeId })
    if (error) throw new Error(error.message)
    return ((data ?? []) as { category: string; division: string | null; items: number | string }[]).map((r) => ({ category: r.category, division: r.division, items: Number(r.items) }))
  },

  async categoryRange(storeId, category): Promise<Product[]> {
    type Row = StockRow & { items: ItemRow }
    const rows = await readAll<Row>((from, to, count) =>
      db().from('store_stock').select(STOCK_COLUMNS + ',items!inner(' + ITEM_COLUMNS + ')', countOpt(count))
        .eq('store_id', storeId).eq('items.category', category).order('item_code').range(from, to))
    return rows.map(({ items, ...stock }) => ({ item: items, stock }))
  },
}
