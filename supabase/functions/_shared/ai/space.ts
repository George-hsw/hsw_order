// "Will it fit?" Storage-space arithmetic, done by code. The model never calculates: it only picks the tool and the numbers come back worked out.
// This is an ESTIMATE from sizes on record (boxes, no odd shapes, no doors or gaps), not a guarantee. The answer says so.
import type { Tool } from './orchestrator.ts'
import type { Db } from './tools.ts'
import type { ToolResult } from './types.ts'

export interface Box { w: number; d: number; h: number } // millimetres
export interface Sized extends Box { code: string; stackable: boolean; qty: number }

/** Most of one item that fit in the space: a floor grid in either orientation, times the layers when the item may be stacked. */
export function maxCount(space: Box, it: Box & { stackable: boolean }): number {
  if (it.w <= 0 || it.d <= 0 || it.h <= 0 || it.h > space.h) return 0
  const a = Math.floor(space.w / it.w) * Math.floor(space.d / it.d)
  const b = Math.floor(space.w / it.d) * Math.floor(space.d / it.w)
  return Math.max(a, b) * (it.stackable ? Math.floor(space.h / it.h) : 1)
}

const EFFICIENCY = 0.8 // real loads waste space; the estimate only says "fits" when it fits with 20% to spare
const r1 = (n: number) => Math.round(n * 10) / 10

export interface FitRow { code: string; qty: number; max_alone: number; status: 'fits' | 'too many' | 'too big'; floor_pct: number }
export interface FitResult { rows: FitRow[]; all_fit: boolean; floor_used_pct: number; volume_used_pct: number; leave_out: string[] }

/**
 * levels: a shelf unit or cupboard with N shelves is N separate boxes, each as tall as one gap between shelves (height / levels). An item taller than one
 * gap does not fit, however much room there is above it. The floor to fill is the footprint of every level added together.
 */
export function fitSpace(space: Box, items: Sized[], levels = 1): FitResult {
  const n = Math.max(1, Math.floor(levels))
  const gap: Box = { w: space.w, d: space.d, h: space.h / n }
  const floor = space.w * space.d * n, vol = space.w * space.d * space.h
  const rows: FitRow[] = items.map((it) => {
    const max = maxCount(gap, it) * n
    const layers = it.stackable ? Math.max(1, Math.floor(gap.h / it.h)) : 1
    const footprint = Math.ceil(it.qty / layers) * it.w * it.d
    return { code: it.code, qty: it.qty, max_alone: max, status: max === 0 ? 'too big' : it.qty > max ? 'too many' : 'fits', floor_pct: r1((footprint / floor) * 100) }
  })
  const floorUsed = rows.reduce((t, r) => t + r.floor_pct, 0)
  const volUsed = (items.reduce((t, it) => t + it.qty * it.w * it.d * it.h, 0) / vol) * 100
  const each = rows.every((r) => r.status === 'fits')
  const all = each && floorUsed <= EFFICIENCY * 100 && volUsed <= EFFICIENCY * 100
  // If the whole load is too much, suggest leaving out the biggest floor users first until it would fit.
  const leave: string[] = []
  if (!all) {
    let f = floorUsed, v = volUsed
    for (const r of [...rows].sort((a, b) => b.floor_pct - a.floor_pct)) {
      if (f <= EFFICIENCY * 100 && v <= EFFICIENCY * 100 && rows.every((x) => x.status === 'fits' || leave.includes(x.code))) break
      const it = items.find((x) => x.code === r.code)!
      leave.push(r.code); f -= r.floor_pct; v -= ((it.qty * it.w * it.d * it.h) / vol) * 100
    }
  }
  return { rows, all_fit: all, floor_used_pct: r1(floorUsed), volume_used_pct: r1(volUsed), leave_out: leave }
}

/** "CODE:qty,CODE:qty" (qty defaults to 1). At most 8 distinct items. */
export function parseItems(text: string): { code: string; qty: number }[] {
  const out = new Map<string, number>()
  for (const part of text.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8)) {
    const [code, q] = part.split(':').map((s) => s.trim())
    if (!/^[\w-]{1,40}$/.test(code ?? '')) continue
    const qty = Math.min(999, Math.max(1, Math.floor(Number(q ?? 1)) || 1))
    out.set(code.toUpperCase(), (out.get(code.toUpperCase()) ?? 0) + qty)
  }
  return [...out].map(([code, qty]) => ({ code, qty }))
}

export function spaceTools(db: Db, now: () => string = () => new Date().toISOString()): Record<string, Tool> {
  const check_space: Tool = {
    whole: 'none',
    def: {
      name: 'check_space',
      params: { width_mm: { type: 'number', required: true, max: 20000 }, depth_mm: { type: 'number', required: true, max: 20000 }, height_mm: { type: 'number', required: true, max: 6000 }, items: { type: 'string', required: true }, levels: { type: 'number', max: 20 }, uncertainty_pct: { type: 'number', max: 50 } },
      rowCap: 8,
      modelFields: ['code', 'qty', 'max_alone', 'status', 'floor_pct', 'width_mm', 'depth_mm', 'height_mm', 'levels'],
    },
    spec: { name: 'check_space', description: 'Estimate whether items fit a space. width_mm, depth_mm, height_mm in millimetres (convert metres and centimetres first). items is "CODE:qty,CODE:qty". levels is the number of shelves for a shelf unit or cupboard (default 1). uncertainty_pct is how far off a photo measurement could be.', parameters: { type: 'object', properties: { width_mm: { type: 'number' }, depth_mm: { type: 'number' }, height_mm: { type: 'number' }, items: { type: 'string' }, levels: { type: 'number' }, uncertainty_pct: { type: 'number' } }, required: ['width_mm', 'depth_mm', 'height_mm', 'items'] } },
    freshness: 'default',
    templateOnly: true,
    run: async (a): Promise<ToolResult> => {
      const stated: Box = { w: Number(a.width_mm), d: Number(a.depth_mm), h: Number(a.height_mm) }
      if (!(stated.w > 0 && stated.d > 0 && stated.h > 0)) throw new Error('the space needs a width, depth and height')
      const levels = Math.max(1, Math.floor(Number(a.levels) || 1))
      // A size measured from a photo could be a little off: the verdict is worked out on a space that much SMALLER, so an error never turns "no" into "yes".
      const u = Math.min(50, Math.max(0, Number(a.uncertainty_pct) || 0))
      const space: Box = { w: stated.w * (1 - u / 100), d: stated.d * (1 - u / 100), h: stated.h * (1 - u / 100) }
      const wanted = parseItems(String(a.items ?? ''))
      if (!wanted.length) throw new Error('no items given')
      const res = await db.from('ai_item_sizes').select('item_code,width_mm,depth_mm,height_mm,stackable').in('item_code', wanted.map((w) => w.code))
      if (res.error) throw new Error(res.error.message)
      const known = new Map((res.data as { item_code: string; width_mm: number; depth_mm: number; height_mm: number; stackable: boolean }[]).map((r) => [r.item_code, r]))
      const sized: Sized[] = [], missing: string[] = []
      for (const w of wanted) {
        const k = known.get(w.code)
        if (k) sized.push({ code: w.code, qty: w.qty, w: k.width_mm, d: k.depth_mm, h: k.height_mm, stackable: k.stackable })
        else missing.push(w.code)
      }
      const fit = fitSpace(space, sized, levels)
      const dims = { width_mm: stated.w, depth_mm: stated.d, height_mm: stated.h, levels }
      const rows = [...fit.rows.map((r) => ({ ...r, ...dims })), ...missing.map((code) => ({ code, qty: wanted.find((w) => w.code === code)!.qty, max_alone: 0, status: 'no size on record', floor_pct: 0, ...dims }))]
      return { rows, as_of: now(), row_count: rows.length, summary: { all_fit: fit.all_fit ? 1 : 0, spare_pct: Math.round((1 - EFFICIENCY) * 100), levels, ...(u > 0 ? { uncertainty_pct: u } : {}), floor_used_pct: fit.floor_used_pct, volume_used_pct: fit.volume_used_pct, items_unsized: missing.length, items_to_leave_out: fit.leave_out.length } }
    },
    template: (r) => {
      const rows = r.rows as (FitRow & { width_mm: number; depth_mm: number; height_mm: number; status: string })[]
      if (!rows.length) return ''
      const s = r.summary ?? {}
      const lines = rows.map((x) => ((x.status as string) === 'no size on record' ? `${x.code}: no size on record, so I cannot check it.` : x.status === 'too big' ? `${x.code}: too big for this space.` : x.status === 'too many' ? `${x.code}: ${x.qty} asked for, but only ${x.max_alone} fit.` : `${x.code}: ${x.qty} fit (up to ${x.max_alone}).`))
      const verdict = s.items_unsized ? 'I could not check everything.' : s.all_fit === 1 ? 'Everything should fit together.' : 'Everything will not fit together.'
      const use = `Together they use about ${s.floor_used_pct}% of the floor and ${s.volume_used_pct}% of the volume.`
      const lv = (rows[0] as { levels?: number }).levels ?? 1
      const head = `Space ${rows[0].width_mm} x ${rows[0].depth_mm} x ${rows[0].height_mm} mm${lv > 1 ? `, ${lv} levels` : ''}.${s.uncertainty_pct ? ` Measured from a photo, so I allowed ${s.uncertainty_pct}% for error.` : ''}`
      return [head, ...lines, verdict, use, `This is an estimate from the sizes on record (boxes, with ${s.spare_pct}% left spare). Check the layout on site.`].join('\n')
    },
  }
  return { check_space }
}
