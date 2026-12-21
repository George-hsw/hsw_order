// More typed, read-only analytics, each answered by code from figures the database returned and checked: yesterday's sales (or why there is no figure for it), this period against
// the one before it and where the change came from, and the discrepancies of the latest stocktake. None of them guesses a cause: they show where things moved.
import { niceDate } from './calendar.ts'
import { DEFAULT_COVER, RATE_WEEKS, MIN_WEEKS } from './outlook.ts'
import { POLICY } from './constraints.ts'
import { gapText, missingFn, money, oneDp, plural, resolveWindow, units } from './itemTools.ts'
import type { Helpers } from './itemTools.ts'
import type { Tool } from './orchestrator.ts'
import type { Db } from './tools.ts'
import type { Evidence, ToolResult } from './types.ts'

type Row = Record<string, unknown>
const GROUPS = ['category', 'division', 'vendor', 'item']
const noWeeks = (): Evidence['weeks'] => ({ asked: 0, covered: 0, keys: [], from: null, to: null, missing: [] })
const isoWeekday = (d: string): number => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return n === 0 ? 7 : n }
const addDays = (d: string, n: number): string => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const pct = (change: number, prev: number, p: number): string => (prev > 0 ? `${change >= 0 ? 'up' : 'down'} ${p.toFixed(1)}%` : 'no earlier sales to compare')

export function buildInsightTools(db: Db, h: Helpers): Record<string, Tool> {
  const { ok, num, cents } = h
  const ev = (tool: string, filters: Evidence['filters'], weeks: Evidence['weeks'], totals: Evidence['totals'], matched: number, shown: number): Evidence => ({ tool, filters, weeks, matched, shown, totals })

  // ---------- sales_day ----------
  const sales_day: Tool = {
    def: { name: 'sales_day', params: {}, rowCap: 2, modelFields: ['date', 'sales'], modelRows: 2 },
    spec: { name: 'sales_day', description: "The store's sales for yesterday, from the daily figures that come with each weekly upload; if yesterday's are not loaded yet, the latest day that is.", parameters: { type: 'object', properties: {} } },
    freshness: 'sales', templateOnly: true, noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id)
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
      const yesterday = addDays(today, -1)
      const weeks = await ok<Row[]>(db.from('sales_weeks').select('fy,week,week_start,week_end').lte('week_start', yesterday).gte('week_end', yesterday).limit(1))
      const find = async (fy: number, week: number, weekday: number) => (await ok<Row[]>(db.from('store_day').select('ty,ly').eq('store_id', store).eq('fy', fy).eq('week', week).eq('weekday', weekday).limit(1)))[0]
      let row: Row | undefined
      if (weeks.length) row = await find(num(weeks[0].fy), num(weeks[0].week), isoWeekday(yesterday))
      if (row) return { rows: [{ date: yesterday, weekday: WEEKDAY[isoWeekday(yesterday) - 1], sales: cents(num(row.ty)), last_year: cents(num(row.ly)) }], as_of: `${yesterday}T23:59:59Z`, row_count: 1, summary: { found: 1, sales: cents(num(row.ty)) }, evidence: ev('sales_day', [{ field: 'date', op: 'eq', value: yesterday }], noWeeks(), { net_sales: cents(num(row.ty)) }, 1, 1) }
      // Not loaded: say so, and offer the latest day that is loaded, labelled as that day.
      const latest = (await ok<Row[]>(db.from('store_day').select('fy,week,weekday,ty,ly').eq('store_id', store).order('fy', { ascending: false }).order('week', { ascending: false }).order('weekday', { ascending: false }).limit(1)))[0]
      let day: string | null = null
      if (latest) { const wk = (await ok<Row[]>(db.from('sales_weeks').select('week_start').eq('fy', num(latest.fy)).eq('week', num(latest.week)).limit(1)))[0]; if (wk) day = addDays(String(wk.week_start), num(latest.weekday) - isoWeekday(String(wk.week_start))) }
      return { rows: latest && day ? [{ date: day, weekday: WEEKDAY[isoWeekday(day) - 1], sales: cents(num(latest.ty)), last_year: cents(num(latest.ly)) }] : [], as_of: new Date().toISOString(), row_count: latest && day ? 1 : 0, summary: { found: 0, wanted: 1 }, evidence: ev('sales_day', [{ field: 'date', op: 'eq', value: yesterday }], noWeeks(), { net_sales: latest ? cents(num(latest.ty)) : 0 }, 0, latest && day ? 1 : 0) }
    },
    template: (r) => {
      const wanted = r.evidence?.filters.find((x) => x.field === 'date')?.value ?? ''
      const row = (r.rows as Row[])[0]
      if (r.summary?.found && row) return `Yesterday (${row.weekday} ${niceDate(String(row.date))}) the store sold ${money(num(row.sales))}${num(row.last_year) > 0 ? `, against ${money(num(row.last_year))} on the same trading day last year` : ''}.`
      if (row) return `Yesterday's sales (${niceDate(wanted)}) are not loaded: daily figures arrive with each weekly upload. The latest day I have is ${row.weekday} ${niceDate(String(row.date))}, with ${money(num(row.sales))}.`
      return `Yesterday's sales (${niceDate(wanted)}) are not loaded, and there are no daily figures for this store yet. Daily figures arrive with each weekly upload.`
    },
  }

  // ---------- sales_compare ----------
  const sales_compare: Tool = {
    def: { name: 'sales_compare', params: { weeks: { type: 'number', max: 13 }, group_by: { type: 'string' } }, rowCap: 12, modelFields: ['group', 'this_sales', 'prev_sales', 'change'], modelRows: 12 },
    spec: { name: 'sales_compare', description: 'Item sales for the last N completed weeks (default 4) against the N weeks before them, in total and by category, division, vendor or item (group_by; item lists the ten items that fell most), largest fall first, so a change shows WHERE it came from. It does not say why.', parameters: { type: 'object', properties: { weeks: { type: 'number' }, group_by: { type: 'string' } } } },
    freshness: 'sales', templateOnly: true, noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id)
      const n = Math.min(Math.max(Math.trunc(num(a.weeks) || 4), 1), 13)
      const group = GROUPS.includes(String(a.group_by)) ? String(a.group_by) : 'none'
      const filters = [...(group !== 'none' ? [{ field: 'group_by', op: 'eq', value: group }] : []), { field: 'compare_weeks', op: 'eq', value: String(n) }]
      const [cur, all] = await Promise.all([resolveWindow(db, h, store, n), resolveWindow(db, h, store, n * 2)])
      const short = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: all.asOf, row_count: 0, summary: { matched: 0, shown: 0, n, ...extra }, evidence: ev('sales_compare', filters, all.ev, { net_sales: 0, prior_net_sales: 0, change: 0 }, 0, 0) })
      // Half a period set against a whole one would read as a fall that never happened: both periods must be complete, or nothing is compared.
      if (all.ev.covered < n * 2) return short({ incomplete: 1 })
      const curKeys = cur.ev.keys, prevKeys = all.ev.keys.filter((k) => !curKeys.includes(k))
      const series = (keys: number[]) => ok<Row[]>(db.rpc('ai_sales_series', { p_weeks: keys, p_store: store, p_prefix: null, p_description: null, p_stock_below: null, p_stock_at_most: null, p_exclude_on_order: false, p_group: group, p_codes: null })).catch((e) => missingFn(e, 'ai_sales_series'))
      const total = (keys: number[]) => ok<Row[]>(db.rpc('ai_item_sales_filtered', { p_weeks: keys, p_store: store, p_prefix: null, p_description: null, p_stock_below: null, p_stock_at_most: null, p_exclude_on_order: false, p_no_sales: false, p_limit: 1 })).catch((e) => missingFn(e, 'ai_item_sales_filtered'))
      const [dc, dp, tc, tp] = await Promise.all([series(curKeys), series(prevKeys), total(curKeys), total(prevKeys)])
      const sum = (d: Row[]) => cents(d.reduce((t, r) => t + num(r.net_sales), 0))
      const totC = tc.length ? cents(num(tc[0].total_sales)) : 0, totP = tp.length ? cents(num(tp[0].total_sales)) : 0
      if (Math.abs(sum(dc) - totC) > 0.005 || Math.abs(sum(dp) - totP) > 0.005) throw new Error('reconciliation: the periods do not add up to their totals')
      const by = new Map<string, { c: number; p: number }>()
      for (const [d, k] of [[dc, 'c'], [dp, 'p']] as const) for (const r of d) { const g = group === 'none' ? 'All items' : String(r.grp ?? ''); const x = by.get(g) ?? { c: 0, p: 0 }; x[k] += num(r.net_sales); by.set(g, x) }
      let entries = [...by.entries()]
      let itemFalls = 0
      if (group === 'item') { // the ten items that fell most (an item that rose or held is not a decline); how many fell in all is said
        entries = entries.filter(([, v]) => v.c < v.p); itemFalls = entries.length
        entries = entries.sort((x, y) => (x[1].c - x[1].p) - (y[1].c - y[1].p) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).slice(0, 10) // equal falls in code order, so the list is the same every time
      } else if (group !== 'none' && entries.length > 8) { // the largest seven, the rest together: the total does not move
        const top = new Set(entries.sort((x, y) => (y[1].c + y[1].p) - (x[1].c + x[1].p)).slice(0, 7).map((e) => e[0]))
        const other = { c: 0, p: 0 }; for (const [g, v] of entries) if (!top.has(g)) { other.c += v.c; other.p += v.p }
        entries = [...entries.filter(([g]) => top.has(g)), ['Other', other]]
      }
      const rows = entries.map(([g, v]) => ({ group: g, this_sales: cents(v.c), prev_sales: cents(v.p), change: cents(v.c - v.p), change_abs: Math.abs(cents(v.c - v.p)) })).sort((x, y) => x.change - y.change || (x.group < y.group ? -1 : x.group > y.group ? 1 : 0))
      const span = (k: number[]) => { const s = all.spans.filter((w) => k.includes(w.wk)); return { from: s[s.length - 1]?.from ?? null, to: s[0]?.to ?? null } }
      const c = span(curKeys), p = span(prevKeys)
      return { rows, as_of: all.asOf, row_count: rows.length, summary: { n, matched: group === 'item' ? itemFalls : rows.length, shown: rows.length, change_abs: Math.abs(cents(totC - totP)), change_pct: totP > 0 ? Math.round(Math.abs(totC - totP) / totP * 1000) / 10 : 0 }, periods: { current: c, previous: p }, evidence: ev('sales_compare', filters, all.ev, { net_sales: totC, prior_net_sales: totP, change: cents(totC - totP) }, rows.length, rows.length) } as ToolResult & { periods: unknown }
    },
    template: (r) => {
      const e = r.evidence, s = r.summary ?? {}
      if (!e) return ''
      const n = num(s.n)
      if (s.incomplete) return `To compare the last ${plural(n, 'week')} with the ${plural(n, 'week')} before, all ${n * 2} weeks must be loaded, and ${e.weeks.covered} of ${e.weeks.asked} are.${gapText(e.weeks)} I will not compare a full period with a part of one.`
      const per = (r as ToolResult & { periods?: { current: { from: string | null; to: string | null }; previous: { from: string | null; to: string | null } } }).periods
      const t = e.totals, change = num(t.change)
      const group = e.filters.find((x) => x.field === 'group_by')?.value
      const lines = (r.rows as Row[]).filter((x) => num(x.change) !== 0 || num(x.this_sales) !== 0).map((x) => `- ${x.group}: ${money(num(x.this_sales))} against ${money(num(x.prev_sales))}, ${num(x.change) >= 0 ? 'up' : 'down'} ${money(Math.abs(num(x.change)))}`)
      return [
        `Item sales for the last ${plural(n, 'completed week')} (${niceDate(per?.current.from ?? null)} to ${niceDate(per?.current.to ?? null)}) were ${money(num(t.net_sales))}, against ${money(num(t.prior_net_sales))} in the ${plural(n, 'week')} before (${niceDate(per?.previous.from ?? null)} to ${niceDate(per?.previous.to ?? null)}): ${change === 0 ? 'no change' : `${pct(change, num(t.prior_net_sales), num(s.change_pct))}, ${change > 0 ? 'up' : 'down'} ${money(Math.abs(change))}`}.`,
        ...(group ? [group === 'item' ? (lines.length ? 'The items that fell most, largest fall first:' : 'No item sold less than it did in the period before.') : `By ${group}, largest fall first:`, ...lines] : []),
        'This shows where sales moved, not why: promotions, stock-outs and trading days are not in this data.',
      ].join('\n')
    },
  }

  // ---------- stocktake_gaps ----------
  const stocktake_gaps: Tool = {
    def: { name: 'stocktake_gaps', params: {}, rowCap: 200, modelFields: ['item_code', 'description', 'system_qty', 'counted', 'difference'], modelRows: 20 },
    spec: { name: 'stocktake_gaps', description: "The items in this store's most recent stocktake whose counted quantity differs from the system quantity, largest difference first, in units.", parameters: { type: 'object', properties: {} } },
    freshness: 'default', templateOnly: true, noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id)
      const count = (await ok<Row[]>(db.from('stock_counts').select('id,kind,name,status,created_at,saved_at').eq('store_id', store).order('created_at', { ascending: false }).limit(1)))[0]
      const none = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: new Date().toISOString(), row_count: 0, summary: { matched: 0, shown: 0, ...extra }, evidence: ev('stocktake_gaps', [], noWeeks(), { lines: 0, short_units: 0, over_units: 0 }, 0, 0) })
      if (!count) return none({ no_count: 1 })
      const lines: Row[] = []
      for (let from = 0; from < 20000; from += 1000) { const page = await ok<Row[]>(db.from('stock_count_lines').select('item_code,description,counted,system_qty').eq('count_id', String(count.id)).order('item_code').range(from, from + 999)); lines.push(...page); if (page.length < 1000) break }
      const diff = lines.map((l) => ({ item_code: String(l.item_code), description: String(l.description ?? ''), system_qty: num(l.system_qty), counted: num(l.counted), difference: Math.round((num(l.counted) - num(l.system_qty)) * 1000) / 1000 })).filter((l) => l.difference !== 0)
      diff.sort((x, y) => Math.abs(y.difference) - Math.abs(x.difference) || (x.item_code < y.item_code ? -1 : 1))
      const short = diff.filter((d) => d.difference < 0).reduce((t, d) => t - d.difference, 0), over = diff.filter((d) => d.difference > 0).reduce((t, d) => t + d.difference, 0)
      const rows = diff.slice(0, 200)
      return { rows, as_of: String(count.saved_at ?? count.created_at), row_count: rows.length, summary: { matched: diff.length, shown: rows.length, lines: lines.length, short_units: short, over_units: over, open: count.status === 'open' ? 1 : 0 }, name: String(count.name || (count.kind === 'full' ? 'Full count' : 'Rolling count')), status: String(count.status), evidence: ev('stocktake_gaps', [{ field: 'stock_count', op: 'eq', value: String(count.id) }], noWeeks(), { lines: lines.length, short_units: short, over_units: over }, diff.length, rows.length) } as ToolResult & { name: string; status: string }
    },
    template: (r) => {
      const s = r.summary ?? {}
      if (s.no_count) return 'There is no stocktake for this store yet.'
      const x = r as ToolResult & { name?: string; status?: string }
      const head = `The latest stocktake (${x.name}, ${x.status === 'open' ? 'still being counted' : x.status}) has ${plural(num(s.lines), 'counted line')}.`
      if (!num(s.matched)) return `${head} Every counted line matches the system quantity.`
      const lines = (r.rows as Row[]).slice(0, 10).map((l) => `- ${l.item_code} ${l.description}: system ${units(num(l.system_qty))}, counted ${units(num(l.counted))} (${num(l.difference) > 0 ? '+' : ''}${units(num(l.difference))})`)
      return [`${head} ${plural(num(s.matched), 'line')} differ: ${units(num(s.short_units))} units short and ${units(num(s.over_units))} over in all.`, ...lines, num(s.matched) > lines.length ? `Showing ${lines.length} of ${num(s.matched)}, largest differences first.` : '', x.status === 'open' ? 'The count is still open, so lines not yet counted are not in this list.' : ''].filter(Boolean).join('\n')
    },
  }
  // ---------- transfer_options ----------
  // What this store needs to order that another store the person may see holds too much of. Only stores the caller's own session may read are looked at (and the database checks again);
  // a person who sees one store is told that, not shown a guess.
  const transfer_options: Tool = {
    def: { name: 'transfer_options', params: {}, rowCap: 40, modelFields: ['item_code', 'description', 'from_store', 'units'], modelRows: 20 },
    spec: { name: 'transfer_options', description: 'Items this store is short of that another store you can see has too much of, with how many units could move. Nothing is moved or ordered.', parameters: { type: 'object', properties: {} } },
    freshness: 'stock', templateOnly: true, noCache: true,
    run: async (a, s): Promise<ToolResult> => {
      const store = String(a.store_id)
      const others = s.storeIds.filter((x) => x !== store)
      const empty = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: new Date().toISOString(), row_count: 0, summary: { matched: 0, shown: 0, ...extra }, evidence: ev('transfer_options', [], noWeeks(), { units: 0 }, 0, 0) })
      if (!others.length) return empty({ one_store: 1 })
      const rate = await resolveWindow(db, h, store, RATE_WEEKS)
      if (rate.ev.covered < MIN_WEEKS) return empty({ history_short: 1 })
      const assort = (st: string, keys: number[], extra: Record<string, unknown>) => ok<Row[]>(db.rpc('ai_item_assortment', { p_store: st, p_weeks: keys, p_rate_weeks: keys, p_prefix: null, p_description: null, p_vendor: null, p_stock_below: null, p_stock_at_most: null, p_exclude_on_order: false, p_on_order_only: false, p_in_stock_only: false, p_sold_only: false, p_no_sales: false, p_cover_below: null, p_cover_above: null, p_codes: null, p_sort: 'cover', p_limit: 200, ...extra })).catch((e) => missingFn(e, 'ai_item_assortment'))
      const short = (await assort(store, rate.ev.keys, { p_cover_below: 4, p_sold_only: true })).filter((r) => num(r.rate) > 0)
      const need = new Map(short.map((r): [string, { description: string; units: number }] => [String(r.item_code), { description: String(r.description ?? ''), units: Math.ceil(DEFAULT_COVER * num(r.rate) - num(r.inventory) - num(r.qty_on_po)) }]).filter(([, v]) => v.units > 0))
      const names = new Map((await ok<Row[]>(db.from('stores').select('id,name').in('id', others))).map((r) => [String(r.id), String(r.name)]))
      const out: { item_code: string; description: string; from_store: string; units: number }[] = []
      for (const o of others) {
        const w = await resolveWindow(db, h, o, RATE_WEEKS)
        if (w.ev.covered < MIN_WEEKS) continue
        for (const r of await assort(o, w.ev.keys, { p_codes: [...need.keys()].slice(0, 200) })) {
          const n = need.get(String(r.item_code)); if (!n) continue
          const keep = Math.ceil(DEFAULT_COVER * num(r.rate)), over = r.cover_weeks === null || r.cover_weeks === undefined ? num(r.rate) === 0 : num(r.cover_weeks) > POLICY.overstockWeeks
          const spare = over ? Math.floor(num(r.inventory) - keep) : 0
          if (spare > 0) out.push({ item_code: String(r.item_code), description: n.description, from_store: names.get(o) ?? 'another store', units: Math.min(n.units, spare) })
        }
      }
      out.sort((x, y) => y.units - x.units || (x.item_code < y.item_code ? -1 : 1))
      const rows = out.slice(0, 40)
      return { rows, as_of: new Date().toISOString(), row_count: rows.length, summary: { matched: out.length, shown: rows.length, short_items: need.size, stores_checked: others.length, units: out.reduce((t, r) => t + r.units, 0), short_below_weeks: 4, target_weeks: DEFAULT_COVER, overstock_weeks: POLICY.overstockWeeks }, evidence: ev('transfer_options', [], noWeeks(), { units: out.reduce((t, r) => t + r.units, 0) }, out.length, rows.length) }
    },
    template: (r) => {
      const s = r.summary ?? {}
      if (s.one_store) return 'I can only see this store, so I cannot say where stock could come from. Transfers need a view of more than one store: ask your area manager, or use the Order screen to see what to buy.'
      if (s.history_short) return `Fewer than ${MIN_WEEKS} weeks of sales are loaded, so I cannot say what this store is short of.`
      if (!num(s.matched)) return `Of ${plural(num(s.short_items), 'item')} this store is short of (under 4 weeks of cover and selling), none is held in excess (over ${POLICY.overstockWeeks} weeks of cover) by the ${plural(num(s.stores_checked), 'other store')} you can see. Nothing to move instead of ordering.`
      const lines = (r.rows as Row[]).slice(0, 10).map((x) => `- ${x.item_code} ${x.description}: move ${units(num(x.units))} from ${x.from_store}`)
      return [`${plural(num(s.matched), 'transfer')} could replace an order, ${units(num(s.units))} units in all:`, ...lines, num(s.matched) > lines.length ? `Showing ${lines.length} of ${num(s.matched)}.` : '', `Shortage is worked out to ${DEFAULT_COVER} weeks of cover; a store only gives up stock it holds over ${POLICY.overstockWeeks} weeks of. Nothing has been moved or ordered.`].filter(Boolean).join('\n')
    },
  }
  // ---------- promo_risk ----------
  // Items whose purchase cost is on promotion now and that are selling faster than their stock lasts. The data holds purchase-cost promotions only (not which sales were promotional),
  // so "promotional" here means that, and the answer says so.
  const RISK_WEEKS = 4
  const promo_risk: Tool = {
    def: { name: 'promo_risk', params: {}, rowCap: 40, modelFields: ['item_code', 'description', 'inventory', 'qty_on_po', 'cover_weeks'], modelRows: 20 },
    spec: { name: 'promo_risk', description: 'Items on a promotional purchase cost that are selling and have under 4 weeks of cover (stock plus on order), lowest cover first. Read only.', parameters: { type: 'object', properties: {} } },
    freshness: 'stock', templateOnly: true, noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id)
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
      const empty = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: new Date().toISOString(), row_count: 0, summary: { matched: 0, shown: 0, risk_weeks: RISK_WEEKS, ...extra }, evidence: ev('promo_risk', [{ field: 'cost_promo', op: 'active', value: today }], noWeeks(), { on_promotion: 0 }, 0, 0) })
      const promo = await ok<Row[]>(db.from('store_stock').select('item_code,cost_promo_until').eq('store_id', store).gte('cost_promo_until', today).gt('store_cost', 0).order('item_code', { ascending: true }).limit(1000))
      if (!promo.length) return empty({ on_promotion: 0 })
      const rate = await resolveWindow(db, h, store, RATE_WEEKS)
      if (rate.ev.covered < MIN_WEEKS) return empty({ on_promotion: promo.length, history_short: 1, rate_weeks: rate.ev.covered })
      const until = new Map(promo.map((r) => [String(r.item_code), String(r.cost_promo_until)]))
      const codes = [...until.keys()], found: Row[] = []
      for (let i = 0; i < codes.length; i += 200) found.push(...await ok<Row[]>(db.rpc('ai_item_assortment', { p_store: store, p_weeks: rate.ev.keys, p_rate_weeks: rate.ev.keys, p_prefix: null, p_description: null, p_vendor: null, p_stock_below: null, p_stock_at_most: null, p_exclude_on_order: false, p_on_order_only: false, p_in_stock_only: false, p_sold_only: true, p_no_sales: false, p_cover_below: RISK_WEEKS, p_cover_above: null, p_codes: codes.slice(i, i + 200), p_sort: 'cover', p_limit: 200 })).catch((e) => missingFn(e, 'ai_item_assortment')))
      const all = found.filter((r) => until.has(String(r.item_code))).sort((x, y) => num(x.cover_weeks) - num(y.cover_weeks) || (String(x.item_code) < String(y.item_code) ? -1 : 1))
      const rows = all.slice(0, 40).map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), inventory: num(r.inventory), qty_on_po: num(r.qty_on_po), cover_weeks: Math.round(num(r.cover_weeks) * 10) / 10, promo_until: until.get(String(r.item_code)) ?? null }))
      return { rows, as_of: new Date().toISOString(), row_count: rows.length, summary: { matched: all.length, shown: rows.length, on_promotion: promo.length, risk_weeks: RISK_WEEKS, rate_weeks: rate.ev.covered }, evidence: ev('promo_risk', [{ field: 'cost_promo', op: 'active', value: today }, { field: 'cover_weeks', op: 'lt', value: String(RISK_WEEKS) }], rate.ev, { on_promotion: promo.length }, all.length, rows.length) }
    },
    template: (r) => {
      const s = r.summary ?? {}
      const note = ' "Promotional" here means a promotional purchase cost: the sales data does not say which sales were on promotion.'
      if (!num(s.on_promotion)) return `No items are on a promotional purchase cost for this store right now.${note}`
      if (s.history_short) return `Only ${plural(num(s.rate_weeks), 'week')} of sales ${num(s.rate_weeks) === 1 ? 'is' : 'are'} loaded, and ${MIN_WEEKS} are needed to say how fast anything sells, so I cannot say which promotional items might run out.${note}`
      if (!num(s.matched)) return `Of ${plural(num(s.on_promotion), 'item')} on a promotional purchase cost, none that sells has under ${s.risk_weeks} weeks of cover (stock plus on order, at the last ${s.rate_weeks} weeks' rate).${note}`
      const lines = (r.rows as Row[]).slice(0, 10).map((x) => `- ${x.item_code} ${x.description}: ${units(num(x.inventory))} on hand, ${units(num(x.qty_on_po))} on order, about ${oneDp(num(x.cover_weeks))} weeks of cover, promotion until ${niceDate(String(x.promo_until))}`)
      return [`${plural(num(s.matched), 'item')} on a promotional purchase cost may run out, with under ${s.risk_weeks} weeks of cover (of ${num(s.on_promotion)} on promotion):`, ...lines, num(s.matched) > lines.length ? `Showing ${lines.length} of ${num(s.matched)}, lowest cover first.` : '', `Cover is stock plus what is on order, divided by the average weekly units over the last ${s.rate_weeks} loaded weeks.${note}`].filter(Boolean).join('\n')
    },
  }
  // ---------- sales_breakdown ----------
  const DIMS = ['category', 'division', 'vendor', 'status', 'range', 'item']
  const SORTS = ['sales', 'units', 'change', 'share']
  const sales_breakdown: Tool = {
    def: { name: 'sales_breakdown', params: { by: { type: 'string' }, then_by: { type: 'string' }, weeks: { type: 'number', max: 13 }, periods: { type: 'number', max: 4 }, sort: { type: 'string' }, top: { type: 'number', max: 20 }, ranges: { type: 'string' }, ascending: { type: 'number', max: 1 } }, rowCap: 60, modelFields: ['group', 'sales', 'units', 'share', 'change'], modelRows: 20 },
    spec: { name: 'sales_breakdown', description: 'Item sales for the last N completed weeks (default 4) broken down by category, division, vendor (supplier), status, range (the letters an item code starts with, such as ELF) or item, optionally by two at once (then_by), with up to 4 consecutive periods side by side (periods, newest first), ranked by sales, units, change against the period before, or share of the total (sort; ascending=1 for smallest first), showing the top N (default 10). ranges = comma-separated code prefixes to compare only those product ranges (for example ELF,ABC). All periods must be completely loaded or nothing is compared. It shows where sales are, not why.',
      parameters: { type: 'object', properties: { by: { type: 'string', description: 'category, division, vendor, status, range or item' }, then_by: { type: 'string', description: 'an optional second dimension, different from by' }, weeks: { type: 'number' }, periods: { type: 'number' }, sort: { type: 'string', description: 'sales, units, change or share' }, top: { type: 'number' }, ranges: { type: 'string' }, ascending: { type: 'number' } } } },
    freshness: 'sales', templateOnly: true, noCache: true,
    whole: 'sales', // the whole business (admins and people who see all sales) adds up every store they may read
    run: async (a): Promise<ToolResult> => {
      const store = a.store_id ? String(a.store_id) : null
      const n = Math.min(Math.max(Math.trunc(num(a.weeks) || 4), 1), 13)
      const periods = Math.min(Math.max(Math.trunc(num(a.periods) || 1), 1), 4)
      const by = DIMS.includes(String(a.by)) ? String(a.by) : 'category'
      const then = DIMS.includes(String(a.then_by)) && String(a.then_by) !== by ? String(a.then_by) : ''
      const sort = SORTS.includes(String(a.sort)) ? String(a.sort) : 'sales'
      const top = Math.min(Math.max(Math.trunc(num(a.top) || 10), 1), 20)
      const asc = num(a.ascending) === 1
      const ranges = String(a.ranges ?? '').split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{1,8}$/.test(x)).slice(0, 6).filter((x, _i, all) => !all.some((o) => o !== x && x.startsWith(o)))
      const filters = [{ field: 'by', op: 'eq', value: then ? `${by} then ${then}` : by }, { field: 'periods', op: 'eq', value: `${periods} x ${n} weeks` }, { field: 'sort', op: 'eq', value: `${sort}${asc ? ' ascending' : ''}` }, ...(ranges.length ? [{ field: 'ranges', op: 'in', value: ranges.join(',') }] : [])]
      const win = await resolveWindow(db, h, store, n * periods)
      const short = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: win.asOf, row_count: 0, summary: { matched: 0, shown: 0, n, periods, ...extra }, evidence: ev('sales_breakdown', filters, win.ev, { net_sales: 0 }, 0, 0) })
      if (win.ev.covered < n * periods) return short({ incomplete: 1 })
      const keys = win.ev.keys // newest first
      const periodKeys = Array.from({ length: periods }, (_, i) => keys.slice(i * n, (i + 1) * n))
      const data = await ok<Row[]>(db.rpc('ai_sales_breakdown', { p_weeks: keys, p_store: store, p_by: by, p_then: then || null, p_ranges: ranges.length ? ranges : null })).catch((e) => missingFn(e, 'ai_sales_breakdown'))
      // The same weeks through the other query: the breakdown must add up to the filtered-sales total (for a set of ranges, the sum over those ranges).
      const checks = await Promise.all((ranges.length ? ranges : [null]).map((r) => ok<Row[]>(db.rpc('ai_item_sales_filtered', { p_weeks: keys, p_store: store, p_prefix: r, p_description: null, p_stock_below: null, p_stock_at_most: null, p_exclude_on_order: false, p_no_sales: false, p_limit: 1 })).catch((e) => missingFn(e, 'ai_item_sales_filtered'))))
      // Compared before rounding: live sales carry fractions of a cent, and a total on a half cent could round either way on each side.
      const totalSales = checks.reduce((t, c) => t + (c.length ? num(c[0].total_sales) : 0), 0)
      const sumSales = data.reduce((t, r) => t + num(r.net_sales), 0)
      if (Math.abs(sumSales - totalSales) > 0.005) throw new Error('reconciliation: the breakdown does not add up to its total')
      const periodOf = new Map<number, number>(); periodKeys.forEach((ks, i) => ks.forEach((k) => periodOf.set(k, i)))
      const cell = new Map<string, { label: string; s: number[]; q: number[]; i: number }>()
      for (const r of data) {
        const g = then ? `${r.k1} / ${r.k2}` : String(r.k1)
        const c = cell.get(g) ?? { label: g, s: Array(periods).fill(0), q: Array(periods).fill(0), i: 0 }
        const pi = periodOf.get(num(r.wk)); if (pi === undefined) continue
        c.s[pi] += num(r.net_sales); c.q[pi] += num(r.qty); c.i = Math.max(c.i, num(r.items)); cell.set(g, c)
      }
      const grand = cents([...cell.values()].reduce((t, c) => t + c.s[0], 0))
      const all = [...cell.values()].map((c) => ({ group: c.label, sales: cents(c.s[0]), units: c.q[0], items: c.i, share: grand > 0 ? Math.round(c.s[0] / grand * 1000) / 10 : 0, by_period: c.s.map((x) => cents(x)), change: periods > 1 ? cents(c.s[0] - c.s[1]) : 0 }))
      const key = (x: typeof all[number]) => sort === 'units' ? x.units : sort === 'change' ? x.change : sort === 'share' ? x.share : x.sales
      const rows = all.sort((x, y) => (asc ? key(x) - key(y) : key(y) - key(x)) || (x.group < y.group ? -1 : x.group > y.group ? 1 : 0)).slice(0, top)
      const span = (ks: number[]) => { const sp = win.spans.filter((w) => ks.includes(w.wk)); return { from: sp[sp.length - 1]?.from ?? null, to: sp[0]?.to ?? null } }
      return { rows, as_of: win.asOf, row_count: rows.length, summary: { n, periods, matched: all.length, shown: rows.length, ...(sort === 'change' && periods < 2 ? { change_needs_periods: 1 } : {}) }, periods_span: periodKeys.map(span), evidence: ev('sales_breakdown', filters, win.ev, { net_sales: grand }, all.length, rows.length) } as ToolResult
    },
    template: (r) => {
      const e = r.evidence, s = r.summary ?? {}
      if (!e) return ''
      const n = num(s.n), periods = num(s.periods)
      if (s.incomplete) return `To break sales down over ${plural(periods, 'period')} of ${plural(n, 'week')}, all ${n * periods} weeks must be loaded, and ${e.weeks.covered} of ${e.weeks.asked} are.${gapText(e.weeks)} I will not compare a full period with a part of one.`
      if (s.change_needs_periods) return 'To rank by change I need at least two periods to compare. Ask me for two periods, for example this month against the one before.'
      const spans = (r as ToolResult & { periods_span?: { from: string | null; to: string | null }[] }).periods_span ?? []
      const by = e.filters.find((x) => x.field === 'by')?.value ?? '', sort = e.filters.find((x) => x.field === 'sort')?.value ?? 'sales'
      const rng = e.filters.find((x) => x.field === 'ranges')?.value
      if (!e.matched) return `I found no sales to break down by ${by}${rng ? ` for the ranges ${rng}` : ''} in ${niceDate(spans[0]?.from ?? null)} to ${niceDate(spans[0]?.to ?? null)}.`
      const lines = (r.rows as Row[]).map((x) => `- ${x.group}: ${money(num(x.sales))} (${num(x.share).toFixed(1)}% of the total, ${units(num(x.units))} units${periods > 1 ? `; ${(x.by_period as number[]).map((v, i) => `${i === 0 ? 'latest' : `${i} before`} ${money(num(v))}`).join(', ')}; ${num(x.change) >= 0 ? 'up' : 'down'} ${money(Math.abs(num(x.change)))} on the period before` : ''})`)
      return [
        `Item sales for the last ${plural(n, 'completed week')} (${niceDate(spans[0]?.from ?? null)} to ${niceDate(spans[0]?.to ?? null)}) were ${money(num(e.totals.net_sales))}${rng ? ` across the ranges ${rng}` : ''}, by ${by}, ranked by ${sort}, ${num(s.shown)} of ${num(s.matched)} shown:`,
        ...lines,
        'This shows where sales are, not why.',
      ].join('\n')
    },
  }

  return { sales_day, sales_compare, sales_breakdown, stocktake_gaps, transfer_options, promo_risk }
}
