// Custom label types: one of the standard designs drawn at another size. The art itself is the standard design; these tests prove the custom one is
// that same drawing, moved and scaled, and that every mark lands inside its own cell (they cannot show how it looks: print one and look before relying on it).
import { jsPDF } from 'jspdf'
import { describe, expect, it } from 'vitest'
import { TEMPLATES, buildLabelsPdf, customTemplate, drawLabel, drawScaled, perSheet, setCustomTemplates, templateOf, type BuiltinId, type PrintOptions, type QueueItem } from './labels'

const label = (over: Partial<QueueItem> = {}): QueueItem => ({ code: 'ANA0001', description: 'A very long description of a storage tub that goes on and on and on and on and on', price: 129.95, barcode: '9300000000008', qty: 1, discount: '25', ...over })
const OPT: PrintOptions = { startAt: 1, barcode: true, teal: false }

interface Mark { kind: 'text' | 'rect' | 'line'; text?: string; x: number; y: number; w?: number; h?: number; x2?: number; y2?: number; fs?: number; align?: string; style?: string }
/** Records what is drawn (positions, sizes, text) while still drawing it. */
function recorder() {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const marks: Mark[] = []
  const text = doc.text.bind(doc), rect = doc.rect.bind(doc), line = doc.line.bind(doc)
  doc.text = ((s: string, x: number, y: number, o?: { align?: string }) => { marks.push({ kind: 'text', text: String(s), x, y, w: doc.getTextWidth(String(s)), fs: doc.getFontSize(), align: o?.align }); return text(s as never, x, y, o as never) }) as typeof doc.text
  doc.rect = ((x: number, y: number, w: number, h: number, st?: string) => { marks.push({ kind: 'rect', x, y, w, h, style: st }); return rect(x, y, w, h, st as never) }) as typeof doc.rect
  doc.line = ((x1: number, y1: number, x2: number, y2: number) => { marks.push({ kind: 'line', x: x1, y: y1, x2, y2 }); return line(x1, y1, x2, y2) }) as typeof doc.line
  return { doc, marks }
}
const PT = 0.3528 // millimetres in a point
const bounds = (m: Mark) => {
  if (m.kind === 'text') { const w = m.w ?? 0, fs = (m.fs ?? 0) * PT; const l = m.align === 'right' ? m.x - w : m.align === 'center' ? m.x - w / 2 : m.x; return { l, r: l + w, t: m.y - fs * 0.8, b: m.y + fs * 0.2 } }
  if (m.kind === 'rect') return { l: m.x, r: m.x + (m.w ?? 0), t: m.y, b: m.y + (m.h ?? 0) }
  return { l: Math.min(m.x, m.x2 ?? m.x), r: Math.max(m.x, m.x2 ?? m.x), t: Math.min(m.y, m.y2 ?? m.y), b: Math.max(m.y, m.y2 ?? m.y) }
}
const round = (n: number | undefined) => (n === undefined ? n : Math.round(n * 1000) / 1000)

describe('a custom type at exactly its standard size is the standard design', () => {
  for (const id of ['shelf', 'hook', 'clearance', 'strip'] as BuiltinId[]) it(id, () => {
    const t = templateOf(id)
    const a = recorder(); drawLabel(a.doc, t, 0, 0, label(), OPT)
    const b = recorder(); drawScaled(b.doc, id, { x: 0, y: 0, w: t.w, h: t.h }, label(), OPT)
    // the same marks, in the same order; the only difference allowed is that the whole-label outline is left to the caller
    const strip = (ms: Mark[]) => ms.filter((m) => !(m.kind === 'rect' && m.style === undefined && m.w === t.w && m.h === t.h)).map((m) => ({ ...m, x: round(m.x), y: round(m.y), w: round(m.w), h: round(m.h), x2: round(m.x2), y2: round(m.y2), fs: round(m.fs) }))
    expect(strip(b.marks)).toEqual(strip(a.marks))
  })
})

describe('a custom type draws inside its cell', () => {
  const cases: [BuiltinId, number, number][] = [
    ['shelf', 40, 24], ['shelf', 35, 15], ['shelf', 90, 35], ['shelf', 58, 25], ['shelf', 100, 62],
    ['hook', 36, 24], ['hook', 30, 20], ['hook', 60, 40],
    ['clearance', 40, 58], ['clearance', 52, 74], ['clearance', 80, 110], ['clearance', 70, 60],
    ['strip', 50, 20], ['strip', 70, 28], ['strip', 100, 40], ['strip', 45, 30],
  ]
  for (const [base, w, h] of cases) for (const teal of [false, true]) it(`${base} at ${w} x ${h} mm${teal ? ' (teal)' : ''}`, () => {
    const { doc, marks } = recorder()
    const cell = { x: 20, y: 30, w, h }
    drawScaled(doc, base, cell, label(), { ...OPT, teal })
    const tol = 0.8
    for (const m of marks) {
      const b = bounds(m)
      expect(b.l, JSON.stringify(m)).toBeGreaterThanOrEqual(cell.x - tol); expect(b.r, JSON.stringify(m)).toBeLessThanOrEqual(cell.x + cell.w + tol)
      expect(b.t, JSON.stringify(m)).toBeGreaterThanOrEqual(cell.y - tol); expect(b.b, JSON.stringify(m)).toBeLessThanOrEqual(cell.y + cell.h + tol)
    }
  })
  it('the fill of a clearance label covers the whole cell, whatever its shape', () => {
    const { doc, marks } = recorder()
    drawScaled(doc, 'clearance', { x: 20, y: 30, w: 80, h: 70 }, label(), OPT)
    expect(marks.find((m) => m.kind === 'rect' && m.style === 'F')).toMatchObject({ x: 20, y: 30, w: 80, h: 70 })
  })
  it('text stays readable: the smallest type drawn at the smallest allowed size is not below 3.5 pt', () => {
    const { doc, marks } = recorder()
    drawScaled(doc, 'shelf', { x: 0, y: 0, w: 34.8, h: 15 }, label(), OPT)
    expect(Math.min(...marks.filter((m) => m.kind === 'text').map((m) => m.fs ?? 99))).toBeGreaterThanOrEqual(3.5)
  })
})

describe('printing with a custom type', () => {
  const row = { id: '11111111-1111-4111-8111-111111111111', store_id: 's1', name: 'Small tag', base: 'shelf' as const, w: 40, h: 20, cols: 4, rows: 14 }
  it('turns a saved type into a template that carries its design, its size and its grid', () => {
    const t = customTemplate(row)
    expect(t).toMatchObject({ id: `c:${row.id}`, name: 'Small tag', base: 'shelf', custom: true, w: 40, h: 20, cols: 4, rows: 14, clearance: false, hint: '40 × 20 mm' })
    expect(perSheet(t)).toBe(56)
    expect(customTemplate({ ...row, base: 'clearance' }).clearance).toBe(true) // the discount rule is its design's
  })
  it('a kept print finds its type again by id, and falls back to the shelf design if the type is gone', () => {
    setCustomTemplates([customTemplate(row)])
    expect(templateOf(`c:${row.id}`).name).toBe('Small tag')
    setCustomTemplates([])
    expect(templateOf(`c:${row.id}`)).toBe(TEMPLATES[0])
  })
  it('builds a real PDF with the right number of pages for the grid', () => {
    const t = customTemplate(row)
    const many = Array.from({ length: 60 }, () => label({ description: 'Tub', discount: '' }))
    expect(buildLabelsPdf(many, t, OPT).getNumberOfPages()).toBe(2) // 56 a sheet
    expect(buildLabelsPdf(many.slice(0, 56), t, OPT).getNumberOfPages()).toBe(1)
  })
  it('the grid is centred on the sheet and stays inside the printable margin', () => {
    const t = customTemplate(row)
    expect((210 - t.cols * t.w) / 2).toBeGreaterThanOrEqual(8); expect((297 - t.rows * t.h) / 2).toBeGreaterThanOrEqual(8)
  })
})
