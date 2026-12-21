// The notification bell: what needs attention, worked out from live data each time. Pure rules over plain inputs, so they are tested
// and nothing can be made up: a notice exists only while its condition is true, and goes when the problem is fixed.

import type { CustomerOrderNeed } from './customerOrders'
import { money } from './order'
import type { Tab } from './sections'
import type { Finding } from './analytics/model'
import type { OrderNeed } from './suggest'
import { movCheck } from './mov'

export type Level = 'bad' | 'warn' | 'info'
/** Where a notice's button goes. `vendor` and `show` open the Order tab on that vendor, filtered. */
export interface Target { view: Tab; storeId?: string; vendor?: string; show?: 'low' | 'new' | 'promo' }
/** done: set on a reminder notice, the reminder's id, so the bell can offer "Done" (which marks the reminder done, instead of hiding the notice for a day). */
export interface Notice { key: string; level: Level; title: string; detail?: string; go?: Target; group: string; done?: string }

export const COPIED_DAYS = 2 // an order copied for NAV this long ago and not marked ordered is flagged
/** How long a notice stays hidden once dismissed. Information comes back after a week; anything that needs action, tomorrow. */
export const HIDE_HOURS: Record<Level, number> = { bad: 24, warn: 24, info: 24 * 7 }
export const MAX_FINDINGS = 3
export const OPS_DAYS = 7 // how long operations hears of a store's answer
export const LOW_CAP = 4 // vendors listed one by one for low stock; the rest are summed into one line
export const NEW_CAP = 2

export interface StoreRef { id: string; name: string }
export interface Counted { store_id: string; vendor_no: string; items: number }
/** A purchasing promotion that began in the last 7 days (new_promos_by_vendor, migration 108): the vendor's items on a promotional cost. */
export interface PromoCounted { store_id: string; vendor_no: string; items: number; starts: string; ends: string }
export interface OrderRef { store_id: string; vendor_no: string; status: string; copied_at: string | null; cost?: number }
export interface OverdueInvoice { store_id: string; doc_number: string; customer_name: string; balance_cents: number; due_date: string }
/** A transfer request from a closing store that is still waiting for this store's answer. */
export interface TransferRef { id: string; store_id: string; from_store_name: string; lines: number; units: number }
/** A request that a store has answered or received, as operations hears of it. */
export interface OpsRequestRef { id: string; closure_name: string; from_store_name: string; to_store_name: string; status: string; decline_reason: string; at: string | null }
/** Price update labels operations sent that still wait at a store. `latest` is when the newest was sent, so a new send is heard of even after an earlier one was hidden. */
export interface PriceLabelRef { store_id: string; items: number; latest: string }
/** One per store from its waiting price update lines. */
export function priceLabelRefs(rows: { store_id: string; added_at: string }[]): PriceLabelRef[] {
  const by = new Map<string, PriceLabelRef>()
  for (const r of rows) {
    const p = by.get(r.store_id) ?? { store_id: r.store_id, items: 0, latest: '' }
    by.set(r.store_id, { store_id: r.store_id, items: p.items + 1, latest: r.added_at > p.latest ? r.added_at : p.latest })
  }
  return [...by.values()]
}
export interface SyncRef { store_id: string; finished_at: string; ok: boolean; message: string | null }

export interface NoticeInput {
  now: Date
  isAdmin: boolean
  stores: StoreRef[] // the stores the person can use
  customerOrders: CustomerOrderNeed[]
  lowStock: Counted[]
  orderNeeds?: OrderNeed[] | null // what each vendor needs ordering; when it is there, it replaces the low-stock lines
  newItems: Counted[]
  newPromos?: PromoCounted[] // purchasing promotions just opened, for the stores this person orders for
  orders: OrderRef[]
  overdue: OverdueInvoice[]
  syncs: SyncRef[]
  transfers?: TransferRef[] // requests waiting for an answer
  opsRequests?: OpsRequestRef[] // for operations: every request, so a store's answer is heard of
  priceLabels?: PriceLabelRef[] // price update labels waiting at the person's stores
  staleAfterHours?: number
  summary?: boolean // operations and admin: counts instead of one line per order, invoice or vendor
  // admin extras
  salesWeekEnds?: string[] // week_end (yyyy-mm-dd) of every loaded Sales week
  findings?: Finding[]
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const dayCount = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / 864e5)

/** The most recent Sunday before today (a Sales week ends on a Sunday), as yyyy-mm-dd in local time. */
export function lastSunday(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  d.setDate(d.getDate() - (d.getDay() === 0 ? 7 : d.getDay()))
  return d.toLocaleDateString('en-CA')
}

/** The week that just ended is not loaded yet. Reports go out on Monday, so Monday itself is not flagged. */
export function salesWeekMissing(weekEnds: string[], now: Date): string | null {
  if (!weekEnds.length) return null // nothing has ever been loaded: that is a setup matter, not a late report
  const expected = lastSunday(now)
  const latest = [...weekEnds].sort().at(-1)!
  if (latest >= expected) return null
  if (now.getDay() === 1) return null
  return expected
}

export function buildNotices(i: NoticeInput): Notice[] {
  const out: Notice[] = []
  const name = new Map(i.stores.map((s) => [s.id, s.name]))
  const multi = i.stores.length > 1
  const at = (storeId: string) => (multi ? ` at ${name.get(storeId) ?? 'a store'}` : '')

  // Operations and admin read a short summary of counts, not one line for every order, invoice or vendor.
  // Each line opens the screen that holds the detail. Transfers, NAV sync and the Sales report notices stay as they are.
  if (i.summary) {
    const storesOf = (ids: string[]) => new Set(ids).size
    const ofStores = (ids: string[]) => { const n = storesOf(ids); return n > 1 ? ` across ${n} stores` : '' }
    if (i.customerOrders.length) out.push({ key: 'sum:customers', level: 'bad', group: 'Customers', title: `${plural(i.customerOrders.length, 'customer order')} waiting${ofStores(i.customerOrders.map((c) => c.store_id))}`, detail: 'Each needs ordering, then marking as ordered.', go: { view: 'order' } })
    if (i.overdue.length) out.push({ key: 'sum:overdue', level: 'bad', group: 'Money', title: `${plural(i.overdue.length, 'invoice')} overdue${ofStores(i.overdue.map((o) => o.store_id))}`, detail: `${money(i.overdue.reduce((a, o) => a + o.balance_cents, 0) / 100)} is past its due date.`, go: { view: 'docs' } })
    const toOrder = i.orderNeeds?.filter((n) => n.items > 0) ?? []
    if (toOrder.length) out.push({ key: 'sum:toorder', level: toOrder.some((n) => n.customers > 0) ? 'bad' : 'warn', group: 'Orders', title: `${plural(toOrder.reduce((a, n) => a + n.items, 0), 'item')} to order from ${plural(storesOf(toOrder.map((n) => n.vendor_no)), 'vendor')}${ofStores(toOrder.map((n) => n.store_id))}`, detail: `About ${money(toOrder.reduce((a, n) => a + n.cost, 0))} at cost. Open Order to review the prepared orders.`, go: { view: 'order' } })
    const copied = i.orders.filter((o) => o.status === 'copied' && o.copied_at && dayCount(new Date(o.copied_at), i.now) >= COPIED_DAYS)
    if (copied.length) out.push({ key: 'sum:copied', level: 'warn', group: 'Orders', title: `${plural(copied.length, 'order')} copied ${COPIED_DAYS}+ days ago, not marked ordered${ofStores(copied.map((o) => o.store_id))}`, detail: 'The store should enter the LS order number, or delete the order.', go: { view: 'order' } })
    const open = i.orders.filter((o) => o.status === 'open')
    if (open.length) out.push({ key: 'sum:open', level: 'info', group: 'Orders', title: `${plural(open.length, 'order')} being prepared${ofStores(open.map((o) => o.store_id))}`, go: { view: 'order' } })
    const fresh = i.newItems.reduce((a, l) => a + l.items, 0)
    if (fresh) out.push({ key: 'sum:new', level: 'info', group: 'Stock', title: `${plural(fresh, 'new item')} from LS`, go: { view: 'order' } })
    const sus = (i.findings ?? []).filter((x) => x.severity !== 'low')
    if (sus.length) {
      const high = sus.filter((x) => x.severity === 'high').length
      const logins = sus.filter((x) => /sign/i.test(x.title)).length
      out.push({ key: `sum:security:${sus.length}:${high}`, level: high ? 'bad' : 'warn', group: 'Security', title: `${plural(sus.length, 'thing')} to review in Analytics`, detail: `${plural(logins, 'suspicious sign-in')}, ${high} high priority. Open Analytics for who and where.`, go: { view: 'analytics' } })
    }
  }

  // Customers waiting: the most urgent thing a store has.
  for (const n of i.summary ? [] : i.customerOrders) {
    const first = n.lines.find((l) => l.vendor)
    out.push({
      key: `co:${n.id}`, level: 'bad', group: 'Customers',
      title: `${n.customer_name} is waiting on an order${at(n.store_id)}`,
      detail: `${n.doc_number}: ${n.lines.map((l) => `${l.qty} × ${l.code ? l.code + " " : ""}${l.description}`).join(', ')}. Order it, then mark it ordered.`,
      go: first ? { view: 'order', storeId: n.store_id, vendor: first.vendor! } : { view: 'docs' },
    })
  }

  // Stock offered by a closing store: waiting for the store to accept, lower or decline it.
  for (const t of i.transfers ?? []) {
    out.push({
      key: `transfer:${t.id}`, level: 'warn', group: 'Transfers',
      title: t.from_store_name ? `Stock transfer from ${t.from_store_name}${at(t.store_id)} to copy` : `Management asks you${at(t.store_id)} to order items`,
      detail: `${plural(t.lines, 'item')}, ${plural(t.units, 'unit')} ${t.from_store_name ? 'to receive' : 'to order'}. Copy it into LS, then mark it done.`,
      go: { view: 'transfers', storeId: t.store_id },
    })
  }

  // Price update labels from operations: there until the store has given every item a label type, or removed it.
  for (const p of i.priceLabels ?? []) {
    if (p.items < 1) continue
    out.push({
      key: `pricelabels:${p.store_id}:${p.latest}`, level: 'warn', group: 'Labels',
      title: `Price update: ${plural(p.items, 'item')}${at(p.store_id)} ${p.items === 1 ? 'needs a new label' : 'need new labels'}`,
      detail: 'Sent by operations for a price change. Open Labels, choose Price updates, then print.',
      go: { view: 'labels', storeId: p.store_id },
    })
  }

  // For operations: a store's answer, and the stock arriving, for a week after it happens.
  for (const r of i.opsRequests ?? []) {
    if (!r.at || (r.status !== 'accepted' && r.status !== 'declined' && r.status !== 'received')) continue
    if (dayCount(new Date(r.at), i.now) >= OPS_DAYS) continue
    out.push({
      key: `closure:${r.id}:${r.status}`, level: r.status === 'declined' ? 'warn' : 'info', group: 'Transfers',
      title: r.from_store_name ? `${r.to_store_name || 'A store'} ${r.status} stock from ${r.from_store_name}` : `${r.to_store_name || 'A store'} ${r.status} your request to order items`,
      detail: r.status === 'declined' ? `${r.closure_name}.${r.decline_reason ? ` They said: ${r.decline_reason}.` : ''} Offer it to another store.`
        : r.status === 'accepted' ? `${r.closure_name}. They will copy it into LS and tell you when it is ${r.from_store_name ? 'received' : 'done'}.` : `${r.closure_name}. It is ${r.from_store_name ? 'received' : 'done'}.`,
      go: { view: 'closures' },
    })
  }

  // Money owed.
  const owing = new Map<string, OverdueInvoice[]>()
  for (const o of i.overdue) owing.set(o.store_id, [...(owing.get(o.store_id) ?? []), o])
  for (const [storeId, list] of i.summary ? [] : owing) {
    const total = list.reduce((a, o) => a + o.balance_cents, 0)
    const oldest = list.slice().sort((a, b) => (a.due_date < b.due_date ? -1 : 1))[0]
    out.push({
      key: `overdue:${storeId}`, level: 'bad', group: 'Money',
      title: `${plural(list.length, 'invoice')} overdue${at(storeId)}`,
      detail: `${money(total / 100)} is past its due date. Oldest: ${oldest.doc_number} for ${oldest.customer_name}, due ${oldest.due_date}.`,
      go: { view: 'docs' },
    })
  }

  // Stock.
  const biggest = (list: Counted[]) => [...list].sort((a, b) => b.items - a.items || a.vendor_no.localeCompare(b.vendor_no) || a.store_id.localeCompare(b.store_id))
  const low = biggest(i.orderNeeds || i.summary ? [] : i.lowStock)
  for (const l of low.slice(0, LOW_CAP)) {
    out.push({
      key: `low:${l.store_id}:${l.vendor_no}`, level: 'warn', group: 'Stock',
      title: `${plural(l.items, 'item')} low at ${l.vendor_no}${at(l.store_id)}`,
      detail: 'Under the weeks of stock this store aims to hold, at the pace they sell.',
      go: { view: 'order', storeId: l.store_id, vendor: l.vendor_no, show: 'low' },
    })
  }
  if (low.length > LOW_CAP) out.push({ key: 'low:more', level: 'warn', group: 'Stock', title: `${plural(low.length - LOW_CAP, 'more vendor')} with items running low`, detail: `${low.slice(LOW_CAP).reduce((a, l) => a + l.items, 0)} items in all. Choose a vendor on the Order tab and use its Low stock filter.`, go: { view: 'order' } })
  // What needs ordering, a vendor at a time, biggest first: a customer waiting makes it urgent. The Order page opens on that vendor's prepared order.
  if (i.orderNeeds && !i.summary) {
    // A suggestion under the vendor's minimum order value is not worth an order yet, so it is held back from the bell. It stays on the Order page, marked.
    // What is already in an open order for that vendor counts towards the minimum. A customer waiting is never held back.
    const openCost = new Map<string, number>()
    for (const o of i.orders) if (o.status === 'open') openCost.set(`${o.store_id}:${o.vendor_no}`, (openCost.get(`${o.store_id}:${o.vendor_no}`) ?? 0) + (o.cost ?? 0))
    const heldBack = (n: OrderNeed) => n.customers === 0 && movCheck(n.vendor_no, n.cost + (openCost.get(`${n.store_id}:${n.vendor_no}`) ?? 0))?.met === false
    const needs = [...i.orderNeeds].filter((n) => n.items > 0 && !heldBack(n)).sort((a, b) => b.cost - a.cost || a.vendor_no.localeCompare(b.vendor_no) || a.store_id.localeCompare(b.store_id))
    for (const n of needs.slice(0, LOW_CAP)) {
      out.push({
        key: `need:${n.store_id}:${n.vendor_no}`, level: n.customers > 0 ? 'bad' : 'warn', group: 'Stock',
        title: `${plural(n.items, 'item')} to order from ${n.vendor_no}${at(n.store_id)}`,
        detail: `About ${money(n.cost)} at cost${n.customers > 0 ? `, ${plural(n.customers, 'item')} for waiting customers` : ''}${n.held > 0 ? `, ${plural(n.held, 'item')} for you to decide` : ''}. A prepared order is ready to review.`,
        go: { view: 'order', storeId: n.store_id, vendor: n.vendor_no },
      })
    }
    if (needs.length > LOW_CAP) out.push({ key: 'need:more', level: 'warn', group: 'Stock', title: `${plural(needs.length - LOW_CAP, 'more vendor')} need ordering`, detail: `${needs.slice(LOW_CAP).reduce((a, n) => a + n.items, 0)} items in all. Open Order to see them.`, go: { view: 'order' } })
  }
  // Stock that has not refreshed, or a sync that failed. A person with one or two stores sees each; the admin sees one line for all.
  const staleH = i.staleAfterHours ?? 36
  const lastSync = new Map<string, SyncRef>()
  for (const r of i.syncs) if (!lastSync.has(r.store_id) || r.finished_at > lastSync.get(r.store_id)!.finished_at) lastSync.set(r.store_id, r)
  const failed: StoreRef[] = []
  const stale: StoreRef[] = []
  for (const s of i.stores) {
    const r = lastSync.get(s.id)
    if (!r) continue // never synced: the Stores tab shows that, and it is not news
    if (!r.ok) failed.push(s)
    else if (i.now.getTime() - new Date(r.finished_at).getTime() > staleH * 36e5) stale.push(s)
  }
  if (i.isAdmin) {
    if (failed.length) out.push({ key: 'syncfail', level: 'bad', group: 'Admin', title: `The LS sync failed for ${plural(failed.length, 'store')}`, detail: failed.slice(0, 5).map((s) => s.name).join(', ') + (failed.length > 5 ? ' and more' : '') + '. Stores shows the reason.', go: { view: 'stores' } })
    if (stale.length) out.push({ key: 'stale', level: 'warn', group: 'Admin', title: `${plural(stale.length, 'store')} ${stale.length === 1 ? 'has' : 'have'} not refreshed from LS`, detail: stale.slice(0, 5).map((s) => s.name).join(', ') + (stale.length > 5 ? ' and more' : '') + '.', go: { view: 'stores' } })
  } else {
    for (const s of [...failed, ...stale]) out.push({ key: `stale:${s.id}`, level: 'warn', group: 'Stock', title: `Stock${multi ? ` at ${s.name}` : ''} has not refreshed`, detail: 'Check the figures against LS before you order.' })
  }

  // Orders.
  for (const o of i.summary ? [] : i.orders) {
    if (o.status !== 'copied' || !o.copied_at) continue
    const days = dayCount(new Date(o.copied_at), i.now)
    if (days >= COPIED_DAYS) out.push({ key: `copied:${o.store_id}:${o.vendor_no}`, level: 'warn', group: 'Orders', title: `${o.vendor_no} order${at(o.store_id)} was copied ${days} days ago`, detail: 'Enter the LS order number and mark it ordered, or delete it if it was not used.', go: { view: 'order', storeId: o.store_id, vendor: o.vendor_no } })
  }

  // A purchasing promotion just opened: the managers who order hear of it, one line per vendor, for 7 days. The key matches the push's
  // (push_new_promos), so hiding one here stops the push too.
  for (const p of i.summary ? [] : [...(i.newPromos ?? [])].sort((a, b) => b.items - a.items).slice(0, NEW_CAP + 1)) {
    const [y, m, d] = p.ends.split('-').map(Number)
    const until = new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })
    out.push({ key: `promo:${p.store_id}:${p.vendor_no}:${p.starts}`, level: 'info', group: 'Orders', title: `New promotion buying period open now: ${p.vendor_no}${at(p.store_id)}`, detail: `${plural(p.items, 'item')} on a promotional cost until ${until}. Ask George for the best promo buys.`, go: { view: 'order', storeId: p.store_id, vendor: p.vendor_no, show: 'promo' } })
  }

  // Information.
  const fresh = biggest(i.summary ? [] : i.newItems)
  for (const l of fresh.slice(0, NEW_CAP)) {
    out.push({ key: `new:${l.store_id}:${l.vendor_no}`, level: 'info', group: 'Stock', title: `${plural(l.items, 'new item')} in ${l.vendor_no}${at(l.store_id)}`, detail: 'LS marks them as new. See whether the store wants them.', go: { view: 'order', storeId: l.store_id, vendor: l.vendor_no, show: 'new' } })
  }
  if (fresh.length > NEW_CAP) out.push({ key: 'new:more', level: 'info', group: 'Stock', title: `${plural(fresh.length - NEW_CAP, 'more vendor')} with new items`, detail: `${fresh.slice(NEW_CAP).reduce((a, l) => a + l.items, 0)} new items in all.`, go: { view: 'order' } })

  // Admin.
  if (i.isAdmin) {
    const missing = i.salesWeekEnds ? salesWeekMissing(i.salesWeekEnds, i.now) : null
    if (missing) out.push({ key: `salesweek:${missing}`, level: 'warn', group: 'Admin', title: 'This week’s Sales reports are not loaded', detail: `The newest week loaded ends before ${missing}. Open Sales, Upload to add the three Power BI files.`, go: { view: 'sales' } })
    const f = (i.summary ? [] : i.findings ?? []).filter((x) => x.severity !== 'low')
    const used = new Set<string>()
    f.slice(0, MAX_FINDINGS).forEach((x) => out.push({ key: ((k) => { let u = k; for (let n = 2; used.has(u); n++) u = `${k}#${n}`; used.add(u); return u })(`finding:${x.who}:${x.title}:${x.at}`), level: x.severity === 'high' ? 'bad' : 'warn', group: 'Admin', title: x.title, detail: `${x.who}. ${x.detail}`, go: { view: 'analytics' } }))
    if (f.length > MAX_FINDINGS) out.push({ key: 'findings:more', level: 'info', group: 'Admin', title: `${f.length - MAX_FINDINGS} more to look at in Analytics`, go: { view: 'analytics' } })
  }

  const rank: Record<Level, number> = { bad: 0, warn: 1, info: 2 }
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.group.localeCompare(b.group)) // stable: within a group the biggest come first, as added
}

/** Drop the ones a person has hidden for now. `hidden` maps a notice key to when it comes back (ISO). */
export function visible(all: Notice[], hidden: Map<string, string>, now: Date): Notice[] {
  const t = now.toISOString()
  return all.filter((n) => { const until = hidden.get(n.key); return !until || until <= t })
}

export const hideUntil = (level: Level, now: Date) => new Date(now.getTime() + HIDE_HOURS[level] * 36e5).toISOString()

/** The badge: how many are showing, and whether any is urgent. */
export const badge = (shown: Notice[]) => ({ count: shown.length, urgent: shown.some((n) => n.level === 'bad') })

/** A reminder that is due, as the bell reads it. */
export interface ReminderRef { id: string; text: string; due_at: string }
export const MAX_REMINDER_NOTICES = 5

/** Reminders the person set (with George) that are due now or earlier: one line each, the oldest first, and a count of the rest. In the app only. */
export function reminderNotices(list: ReminderRef[], now: Date): Notice[] {
  const due = list.filter((r) => Date.parse(r.due_at) <= now.getTime()).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))
  const out: Notice[] = due.slice(0, MAX_REMINDER_NOTICES).map((r) => ({
    key: `reminder:${r.id}`, group: 'Reminders', level: now.getTime() - Date.parse(r.due_at) > 864e5 ? 'bad' : 'warn',
    title: `Reminder: ${r.text}`, detail: `Due ${new Date(r.due_at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.`, done: r.id,
  }))
  if (due.length > MAX_REMINDER_NOTICES) out.push({ key: 'reminder:more', group: 'Reminders', level: 'info', title: `${plural(due.length - MAX_REMINDER_NOTICES, 'more reminder')} due`, detail: 'Ask George: "What are my reminders?"' })
  return out
}
