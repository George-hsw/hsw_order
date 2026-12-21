import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OrderNeed } from './suggest'
import { api } from './api'
import { findings, type AppEvent } from './analytics/model'
import { loadEvents } from './analytics/api'
import { badge, buildNotices, hideUntil, reminderNotices, visible, type Notice, type OpsRequestRef, type PriceLabelRef, type TransferRef } from './notifications'
import { closuresApi, type RequestLineRow, type RequestRow } from './closures/api'
import { salesApi } from './sales/api'
import { DEMO, supabase, type StoreRow } from './supabase'
import { dueReminders, finishReminder } from './ai/reminders'

const EVERY_MS = 5 * 60 * 1000 // look again every five minutes while the app is open
const SLOW_MS = 12000 // a check that takes longer than this is left out rather than holding the bell up
const FEW_STORES = 5 // low stock and new items are counted for people who order for a few stores; the admin sees the admin checks instead
const EVENT_DAYS = 8 // far enough back to tell a new device from a known one

const within = <T,>(p: Promise<T>): Promise<T> => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('too slow')), SLOW_MS); p.then((v) => { clearTimeout(t); ok(v) }, (e) => { clearTimeout(t); no(e) }) })

/**
 * Everything the notification bell shows, for the stores a person can use. Each check loads on its own: if one fails (or is slow) the rest still
 * show, and `partial` says so. Dismissals are remembered per person.
 */
/** The requests still waiting for a store's answer, with how many items and units each holds. */
function waitingTransfers(r: { requests: RequestRow[]; lines: RequestLineRow[] }): TransferRef[] {
  return r.requests.filter((x) => x.status === 'sent').map((x) => {
    const mine = r.lines.filter((l) => l.request_id === x.id)
    return { id: x.id, store_id: x.to_store_id, from_store_name: x.from_store_name, lines: mine.length, units: mine.reduce((n, l) => n + l.qty_requested, 0) }
  })
}

export function useNotices({ isAdmin, isOps = false, stores, inbox = stores, refreshKey }: { isAdmin: boolean; isOps?: boolean; stores: StoreRow[]; inbox?: StoreRow[]; refreshKey: number }) { // inbox (the managed stores) also limits the order notices; it is the stores whose transfers this person receives
  const [all, setAll] = useState<Notice[]>([])
  const [hidden, setHidden] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [partial, setPartial] = useState(false)
  const [tick, setTick] = useState(0)
  const ids = useMemo(() => stores.map((s) => s.id), [stores])
  const idKey = ids.join(',')
  const inboxKey = inbox.map((s) => s.id).join(',')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }, EVERY_MS)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!ids.length) { setAll([]); setLoading(false); return }
    let live = true
    const orderIds = inboxKey ? inboxKey.split(',') : [] // order notices: only for the stores this person orders for
    const few = orderIds.length > 0 && orderIds.length <= FEW_STORES
    const since = new Date(Date.now() - EVENT_DAYS * 864e5)
    setLoading(true)
    Promise.allSettled([
      within(api.customerOrders(ids)),
      few ? within(api.lowStock(orderIds)) : Promise.resolve([]),
      few ? within(api.newItems(orderIds)) : Promise.resolve([]),
      orderIds.length ? within(api.listOrders(orderIds)) : Promise.resolve([]),
      within(api.overdueInvoices(ids)),
      within(api.syncRuns()),
      within(api.dismissals()),
      isAdmin ? within(salesApi.weeks()) : Promise.resolve([]),
      isAdmin ? within(loadEvents(since)) : Promise.resolve({ events: [] as AppEvent[], truncated: false }),
      few ? within(api.orderNeeds(orderIds)) : Promise.resolve(null),
      within(closuresApi.incoming(orderIds)),
      few ? within(api.newPromos(orderIds)) : Promise.resolve([]),
    ]).then((r) => {
      if (!live) return
      const val = <T,>(i: number, fallback: T): T => (r[i].status === 'fulfilled' ? (r[i] as PromiseFulfilledResult<T>).value : fallback)
      const failed = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11].filter((i) => r[i].status === 'rejected').length
      const now = new Date()
      const weeks = val<{ week_end: string }[]>(7, [])
      const events = val<{ events: AppEvent[] }>(8, { events: [] }).events
      setAll(buildNotices({
        now, isAdmin, summary: isAdmin || isOps, stores: stores.map((s) => ({ id: s.id, name: s.name })),
        customerOrders: val(0, []), lowStock: val(1, []), orderNeeds: val<OrderNeed[] | null>(9, null), newItems: val(2, []), newPromos: val(11, []),
        orders: val(3, []), overdue: val(4, []), syncs: val(5, []),
        transfers: waitingTransfers(val<{ requests: RequestRow[]; lines: RequestLineRow[] }>(10, { requests: [], lines: [] })),
        salesWeekEnds: isAdmin && r[7].status === 'fulfilled' ? weeks.map((w) => w.week_end) : undefined,
        findings: isAdmin ? findings(events, now) : undefined,
      }))
      setHidden(val<Map<string, string>>(6, new Map()))
      setPartial(failed > 0)
      setLoading(false)
    })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey, inboxKey, isAdmin, isOps, refreshKey, tick])

  // Reminders the person set with George that are now due. They load on their own (a store is not needed), and again when George saves one.
  const [reminders, setReminders] = useState<Notice[]>([])
  useEffect(() => {
    if (DEMO || !supabase) return
    let live = true
    const load = () => { dueReminders(supabase as unknown as Parameters<typeof dueReminders>[0]).then((list) => { if (live) setReminders(reminderNotices(list, new Date())) }) }
    load()
    window.addEventListener('hsw:reminders', load)
    return () => { live = false; window.removeEventListener('hsw:reminders', load) }
  }, [refreshKey, tick])
  const done = useCallback(async (id: string) => { if (await finishReminder(supabase as unknown as Parameters<typeof finishReminder>[0], id)) setReminders((r) => r.filter((n) => n.done !== id)) }, [])

  // Operations hears of each store's answer and of stock arriving. It loads on its own, and again whenever a request changes.
  const [opsAll, setOpsAll] = useState<Notice[]>([])
  const [opsHidden, setOpsHidden] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    if (!isOps) { setOpsAll([]); return }
    let live = true
    const load = () => {
      Promise.all([within(closuresApi.opsRequests()), within(closuresApi.list()), within(closuresApi.opsStores()), within(api.dismissals())]).then(([reqs, closures, stores, dismissed]) => {
        if (!live) return
        const closureName = new Map(closures.map((c) => [c.id, c.name]))
        const storeName = new Map(stores.map((s) => [s.id, s.name]))
        const refs: OpsRequestRef[] = reqs.map((r) => ({ id: r.id, closure_name: closureName.get(r.closure_id) ?? 'A transfer', from_store_name: r.from_store_name, to_store_name: storeName.get(r.to_store_id) ?? '', status: r.status, decline_reason: r.decline_reason, at: r.status === 'received' ? r.received_at : r.responded_at }))
        setOpsAll(buildNotices({ now: new Date(), isAdmin: false, stores: [], customerOrders: [], lowStock: [], newItems: [], orders: [], overdue: [], syncs: [], opsRequests: refs }))
        setOpsHidden(dismissed)
      }).catch(() => undefined) // the bell simply has nothing for operations this time
    }
    load()
    const off = closuresApi.subscribe(load)
    return () => { live = false; off() }
  }, [isOps, refreshKey, tick])

  // Price update labels operations sent to this person's stores. They load on their own, and again the moment some arrive or are dealt with.
  // Operations and the admin sent them, so they are not told.
  const [priceAll, setPriceAll] = useState<Notice[]>([])
  useEffect(() => {
    if (isAdmin || isOps || !ids.length) { setPriceAll([]); return }
    let live = true
    const load = () => {
      within(api.priceLabelsWaiting(ids)).then((priceLabels: PriceLabelRef[]) => {
        if (live) setPriceAll(buildNotices({ now: new Date(), isAdmin: false, stores: stores.map((s) => ({ id: s.id, name: s.name })), customerOrders: [], lowStock: [], newItems: [], orders: [], overdue: [], syncs: [], priceLabels }))
      }).catch(() => undefined) // the bell simply has nothing about labels this time
    }
    load()
    const off = api.subscribePriceLabels(load)
    return () => { live = false; off() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey, isAdmin, isOps, refreshKey, tick])

  const shown = useMemo(() => visible([...all, ...priceAll, ...opsAll, ...reminders], new Map([...hidden, ...opsHidden]), new Date()), [all, priceAll, opsAll, reminders, hidden, opsHidden])

  /** Hide these for a while: a day, or a week for information. They come back if the problem is still there. */
  const hide = useCallback((list: Notice[]) => {
    if (!list.length) return
    const now = new Date()
    setHidden((h) => { const m = new Map(h); for (const n of list) m.set(n.key, hideUntil(n.level, now)); return m })
    // One call per hiding time: day-long and week-long hides differ.
    const byUntil = new Map<string, string[]>()
    for (const n of list) { const u = hideUntil(n.level, now); byUntil.set(u, [...(byUntil.get(u) ?? []), n.key]) }
    for (const [until, keys] of byUntil) api.dismiss(keys, until).catch(() => { /* hidden on this screen; it comes back after a reload */ })
  }, [])

  return { all, shown, hide, done, loading, partial, reload: () => setTick((n) => n + 1), ...badge(shown) }
}
