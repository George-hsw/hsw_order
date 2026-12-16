import { type LabelJob, type LabelJobInput, type QueueItem, type Category } from './labels'
import type { LabelPush, PushItem, PushResult } from './labelPush'
import type { Counted, PromoCounted, OverdueInvoice, PriceLabelRef } from './notifications'
import type { OrderNeed } from './suggest'
import type { CustomerOrderNeed, Fulfilment } from './customerOrders'
import { applyLine, type LineInput, type Product, type VendorOption } from './order'
import { DEMO, supabase, type BlockedItem, type CountKind, type CountLine, type CountRow, type CountScopeType, type CountSummary, type ItemRow, type OrderLine, type OrderRow, type OrderStatus, type OrderSummary, type StockRow, type SyncRun, type UncountedItem } from './supabase'
import { demoApi } from './demoApi'
import { supabaseApi } from './supabaseApi'

/** The vendors a store orders from. syncedAt: when its stock was last read from NAV (the last successful sync), not when a row last changed. */
export interface VendorList { options: VendorOption[]; syncedAt?: string }
export interface OrderData { order: OrderRow; lines: OrderLine[] }

/** Thrown when someone else changed the same line since this screen loaded it. */
export class ConflictError extends Error {
  constructor(public current: OrderLine | undefined) { super('Someone else changed this line.') }
}

/** Thrown when someone else changed the same counted item since this screen loaded it. */
export class CountConflictError extends Error {
  constructor(public current: CountLine | undefined) { super('Someone else counted this item.') }
}

/** What one count of one item sends: the counted quantity (null removes the line). The database takes the system quantity and cost from the store's stock. */
export interface CountInput { item: ItemRow; stock: StockRow | undefined; counted: number | null }

/**
 * Everything the screens need from the back end. `demoApi` runs it in memory for `npm run demo`; `supabaseApi` talks to
 * Supabase (Row Level Security, the order functions, Realtime). The screens do not know which one they have.
 */
export interface OrdersApi {
  /** The vendors for a store with their item counts: small, so the Order tab can show it straight away. */
  vendors(storeId: string): Promise<VendorList>
  /** The vendor list for ordering: counts only items with a status that can be ordered, and leaves out a vendor with none. */
  orderVendors(storeId: string): Promise<VendorList>
  /** One vendor's whole range at one store, with the store's stock: loaded when the vendor is chosen. */
  range(storeId: string, vendor: string): Promise<Product[]>
  /** Every item at the store whose purchase cost is a promotion still running today (the Promo tab). */
  promoItems(storeId: string): Promise<Product[]>
  /** The store's current order for one vendor if one has been started (open or copied, not yet ordered in NAV). Reading it never creates one. */
  findOrder(storeId: string, vendor: string): Promise<OrderData | null>
  /** Starts the store's order for one vendor, or returns the one already there. Called when the first line is saved, not when a vendor is opened. */
  openOrder(storeId: string, vendor: string, email: string): Promise<OrderData>
  /** Every unfinished order for the store, one per vendor: what is on hold. */
  drafts(storeId: string): Promise<OrderSummary[]>
  /** Set an item's line to an absolute quantity (0 removes it). `baseRevision` is the revision this screen last saw (0 = no line yet). */
  saveLine(orderId: string, email: string, input: LineInput, baseRevision: number): Promise<OrderLine[]>
  /** Called with the full set of lines whenever any device changes them. Returns an unsubscribe. */
  subscribe(orderId: string, onLines: (lines: OrderLine[]) => void): () => void
  setStatus(orderId: string, status: OrderStatus, navRef?: string): Promise<OrderRow>
  /** Deletes an order that has not been ordered in NAV (open or copied). Its lines go with it. */
  deleteOrder(orderId: string): Promise<void>
  /** A store marks an ordered order as received. lines: the quantity that actually arrived per order line (left out = all of it). */
  receiveOrder(orderId: string, lines: { id: string; qty_received: number }[], note: string): Promise<void>
  listOrders(storeIds: string[]): Promise<OrderSummary[]>
  orderLines(orderId: string): Promise<OrderLine[]>
  /** Latest sync result per store (admin). */
  syncRuns(): Promise<SyncRun[]>
  /** Items matching a scanned barcode, an item number, or words from the name, with this store's stock. At most 30. everyItem (Labels, Price check): when no ranged item matches, EX-APL items no store ranges are looked in too. */
  findItems(storeId: string, query: string, everyItem?: boolean): Promise<Product[]>
  /** The item's photo, read from NAV when asked (the item-image function). null when NAV has none or cannot be reached. */
  itemImage(code: string): Promise<Blob | null>
  /** Customer orders still to be ordered from the vendor, for these stores, with each item's vendor at its store. */
  customerOrders(storeIds: string[]): Promise<CustomerOrderNeed[]>
  /** The suppliers each customer order's items come from (the vendor at its store, else the item's own), by document id. For finding customer orders by supplier. */
  orderSuppliers(docs: { id: string; store_id: string; payload: unknown }[]): Promise<Map<string, string[]>>
  /** Move a customer order on (ordered, arrived, collected). */
  setFulfilment(docId: string, to: Fulfilment): Promise<void>
  /** Items running low, counted for each store and vendor (needs 4 weeks of item sales loaded). */
  lowStock(storeIds: string[]): Promise<Counted[]>
  /** What each vendor needs ordering at these stores, by the suggested-order rules. Only vendors with something to order are listed. */
  orderNeeds(storeIds: string[]): Promise<OrderNeed[]>
  /** Items NAV marks as new, counted for each store and vendor. */
  newItems(storeIds: string[]): Promise<Counted[]>
  /** Purchasing promotions that began in the last 7 days, by store and vendor (the bell). */
  newPromos(storeIds: string[]): Promise<PromoCounted[]>
  /** Tax invoices past their due date with a balance. */
  overdueInvoices(storeIds: string[]): Promise<OverdueInvoice[]>
  /** What this person has hidden in the notification bell: notice key to when it comes back (ISO). */
  dismissals(): Promise<Map<string, string>>
  dismiss(keys: string[], until: string): Promise<void>
  /** Weeks of stock the store aims to hold (its preference, or the default). */
  coverTarget(storeId: string): Promise<number>
  /** Weeks of cover head office set for this vendor (its lead time), or null when none is set and the store's own target applies. */
  vendorCover(vendorNo: string): Promise<number | null>
  /** Safety stock: how sure to be of not running out (0 = no buffer, the default), one setting for the whole chain. */
  safetyZ(): Promise<number>
  setCoverTarget(storeId: string, weeks: number, email: string): Promise<void>
  /** Items this store has chosen not to order (its manager's preference). */
  blockedItems(storeId: string): Promise<BlockedItem[]>
  /** Block or unblock an item at one store. Only the store's manager (or the admin) may; the database enforces it. */
  setBlocked(storeId: string, itemCode: string, blocked: boolean, email: string, reason?: string): Promise<void>

  // ---------- Stock take ----------
  /** Every count for these stores, newest first, with line totals. */
  listCounts(storeIds: string[]): Promise<CountSummary[]>
  /** Starts a count. A store has one open full count, so asking for another returns it. */
  openCount(storeId: string, kind: CountKind, name: string, scopeType: CountScopeType, scopeValue: string | null): Promise<CountRow>
  countLines(countId: string): Promise<CountLine[]>
  /** Set an item's counted quantity (null removes it). `baseRevision` is the revision this screen last saw (0 = not counted yet). */
  saveCountLine(countId: string, input: CountInput, baseRevision: number): Promise<CountLine[]>
  /** Called with the full set of lines whenever any device changes them. Returns an unsubscribe. */
  subscribeCount(countId: string, onLines: (lines: CountLine[]) => void): () => void
  /** Finish a count (saved), or take a saved one back to counting while nothing has been entered in NAV. */
  setCountStatus(countId: string, status: 'saved' | 'open'): Promise<CountRow>
  /** Record that one side's journal is entered in NAV. When every side is entered the count is posted. */
  postCountSide(countId: string, side: 'positive' | 'negative', ref: string): Promise<CountRow>
  deleteCount(countId: string): Promise<void>
  /** The labels waiting to be printed at a store, in the order they were added. */
  labelQueue(storeId: string): Promise<QueueItem[]>
  /** Called with the whole queue whenever any device changes it. Returns an unsubscribe. */
  subscribeLabelQueue(storeId: string, onQueue: (queue: QueueItem[]) => void): () => void
  /** Adds labels of an item to the store's queue (more of one already waiting). Returns how many labels are then waiting. */
  queueLabel(storeId: string, item: Omit<QueueItem, 'discount'>): Promise<number>
  /** Changes a waiting line's number of labels or discount, in the normal list or in a Multi category. An item staff typed in themselves can also have its number, description and price changed. */
  setQueuedLabel(storeId: string, code: string, change: { qty?: number; discount?: string; code?: string; description?: string; price?: number }, category?: Category): Promise<void>
  /** Takes printed or cleared quantities off the queue; a line with none left goes. */
  takeLabels(storeId: string, taken: { code: string; qty: number; category?: Category }[]): Promise<void>
  /** Moves a waiting line to another category, joining a line already there. */
  moveLabels(storeId: string, code: string, from: Category, to: Category): Promise<void>
  /** Whether the store keeps a separate list of labels for each type. */
  labelSeparate(storeId: string): Promise<boolean>
  /** Called whenever any device changes that switch. Returns an unsubscribe. */
  subscribeLabelSeparate(storeId: string, onChange: (separate: boolean) => void): () => void
  setLabelSeparate(storeId: string, separate: boolean): Promise<void>
  /** Past label prints at a store, newest first. */
  listLabelJobs(storeId: string): Promise<LabelJob[]>
  /** Keeps a print: a new one, or (with an id) changes one already kept. */
  saveLabelJob(job: LabelJobInput): Promise<LabelJob>
  deleteLabelJob(id: string): Promise<void>
  /** Operations: sends price update labels to these stores. A store gets only the items it has stock of, under Price updates in Labels. Returns the stores that got some. */
  pushPriceLabels(name: string, storeIds: string[], items: PushItem[]): Promise<PushResult[]>
  /** Operations: the price update lists sent before, newest first. */
  labelPushes(): Promise<LabelPush[]>
  /** Price update labels still waiting at these stores, for the bell. A store with none is left out. */
  priceLabelsWaiting(storeIds: string[]): Promise<PriceLabelRef[]>
  /** Called whenever price update labels arrive at, or leave, a store this person can use. Returns an unsubscribe. */
  subscribePriceLabels(onChange: () => void): () => void
  /** Full count: items with stock on the system nobody has scanned, biggest value first (at most `limit`), and how many there are. */
  uncounted(countId: string, limit: number): Promise<{ items: UncountedItem[]; total: number }>
  /** Full count, managers only: counts every unscanned item as zero. Returns how many lines were added. */
  zeroUncounted(countId: string): Promise<number>
  /** The categories this store stocks, for a rolling count. */
  categories(storeId: string): Promise<{ category: string; division: string | null; items: number }[]>
  /** One category's whole range at one store, with stock. */
  categoryRange(storeId: string, category: string): Promise<Product[]>
}

const notConnected = (): never => { throw new Error('The back end is not connected yet.') }
const offline: OrdersApi = {
  vendors: async () => notConnected(), orderVendors: async () => notConnected(), range: async () => notConnected(), promoItems: async () => notConnected(), findOrder: async () => notConnected(), openOrder: async () => notConnected(), drafts: async () => notConnected(), saveLine: async () => notConnected(),
  subscribe: () => notConnected(), setStatus: async () => notConnected(), deleteOrder: async () => notConnected(), listOrders: async () => notConnected(), receiveOrder: async () => notConnected(),
  orderLines: async () => notConnected(), syncRuns: async () => notConnected(), coverTarget: async () => notConnected(), vendorCover: async () => notConnected(), safetyZ: async () => 0, orderNeeds: async () => notConnected(), findItems: async () => notConnected(), customerOrders: async () => notConnected(), orderSuppliers: async () => notConnected(), lowStock: async () => notConnected(), newItems: async () => notConnected(), newPromos: async () => notConnected(), overdueInvoices: async () => notConnected(), dismissals: async () => notConnected(), dismiss: async () => notConnected(), setFulfilment: async () => notConnected(), setCoverTarget: async () => notConnected(), blockedItems: async () => notConnected(), setBlocked: async () => notConnected(),
  listCounts: async () => notConnected(), openCount: async () => notConnected(), countLines: async () => notConnected(), saveCountLine: async () => notConnected(), subscribeCount: () => notConnected(),
  setCountStatus: async () => notConnected(), postCountSide: async () => notConnected(), deleteCount: async () => notConnected(), labelQueue: async () => notConnected(), subscribeLabelQueue: () => notConnected(), queueLabel: async () => notConnected(), setQueuedLabel: async () => notConnected(), takeLabels: async () => notConnected(), moveLabels: async () => notConnected(), labelSeparate: async () => notConnected(), subscribeLabelSeparate: () => notConnected(), setLabelSeparate: async () => notConnected(), listLabelJobs: async () => notConnected(), saveLabelJob: async () => notConnected(), deleteLabelJob: async () => notConnected(), pushPriceLabels: async () => notConnected(), labelPushes: async () => notConnected(), priceLabelsWaiting: async () => notConnected(), subscribePriceLabels: () => notConnected(), uncounted: async () => notConnected(), zeroUncounted: async () => notConnected(),
  categories: async () => notConnected(), categoryRange: async () => notConnected(),
  itemImage: async () => null,
}

export const api: OrdersApi = DEMO ? demoApi : supabase ? supabaseApi : offline

export { applyLine }
