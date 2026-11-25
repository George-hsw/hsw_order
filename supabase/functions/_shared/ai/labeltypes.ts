// The Label maker's rules. A custom label type is one of the four business-standard label designs at a different size, laid out on the same A4 sheet.
// It never changes a design, a colour or a price rule. The size is read from the request and the grid is worked out HERE, in code; nothing is guessed:
// what is missing or does not fit is asked about. Pure and tested on its own (a test also checks these four designs equal the app's own).

export type Base = 'shelf' | 'hook' | 'clearance' | 'strip'
/** The four standard designs: their name, the size they are drawn at, and how they sit on A4 today. */
export const BASES: Record<Base, { name: string; w: number; h: number; cols: number; rows: number }> = {
  shelf: { name: 'Shelf strip', w: 58, h: 25, cols: 3, rows: 11 },
  hook: { name: 'Hook', w: 45, h: 30, cols: 4, rows: 9 },
  clearance: { name: 'Clearance', w: 52, h: 74, cols: 3, rows: 3 },
  strip: { name: 'Clearance strip', w: 70, h: 28, cols: 2, rows: 9 },
}
export const A4 = { w: 210, h: 297 }
/** Printers cannot print to the paper edge: the whole grid stays this far inside A4 on every side (mm). */
export const MARGIN = 8
/** A design can be shrunk or grown from its standard size only this far: smaller and its text is unreadable, larger and it is no longer that label. */
export const MIN_SCALE = 0.6
export const MAX_SCALE = 2.5
export const LIMITS = { w: [20, 200], h: [12, 280] } as const
export const MAX_TYPES_PER_STORE = 10

export const scaleFor = (base: Base, w: number, h: number) => Math.min(w / BASES[base].w, h / BASES[base].h)
/** How many fit across and down inside the margins. */
export const fitGrid = (w: number, h: number) => ({ cols: Math.floor((A4.w - 2 * MARGIN) / w), rows: Math.floor((A4.h - 2 * MARGIN) / h) })
const trim = (n: number) => String(Math.round(n * 10) / 10)

export interface LabelTypeDraft { name: string; base: Base; design: string; w: number; h: number; cols: number; rows: number; per_sheet: number; notes: string[] }
export type Drafted = { ok: true; draft: LabelTypeDraft } | { ok: false; ask: string }

const NUM = '(\\d+(?:\\.\\d+)?)'
const UNIT = '(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?)?'
const toMm = (v: number, unit: string | undefined, fallbackCm: boolean) => (unit ? (unit.toLowerCase().startsWith('c') ? v * 10 : v) : fallbackCm ? v * 10 : v)

/** Width and height in millimetres from "40 x 20 mm", "4cm by 2cm", "40mm wide and 20mm high". null when no size is there. */
export function sizeIn(text: string): { w: number; h: number } | null {
  const by = text.match(new RegExp(`${NUM}\\s*${UNIT}\\s*(?:x|×|by)\\s*${NUM}\\s*${UNIT}`, 'i'))
  if (by) {
    const a = Number(by[1]), b = Number(by[3])
    const cm = (by[2] ?? by[4] ?? '').toLowerCase().startsWith('c')
    const noUnit = !by[2] && !by[4]
    const small = noUnit && a <= 25 && b <= 25 // "4 x 2" can only be centimetres on a label
    return { w: toMm(a, by[2] ?? by[4], cm || small), h: toMm(b, by[4] ?? by[2], cm || small) }
  }
  const w = text.match(new RegExp(`${NUM}\\s*${UNIT}\\s*wide`, 'i')), h = text.match(new RegExp(`${NUM}\\s*${UNIT}\\s*(?:high|tall)`, 'i'))
  if (w && h) return { w: toMm(Number(w[1]), w[2], false), h: toMm(Number(h[1]), h[2], false) }
  return null
}

export function baseIn(text: string): Base | null {
  if (/clearance\s+strip|strip\s+clearance/i.test(text)) return 'strip'
  if (/clearance/i.test(text)) return 'clearance'
  if (/\bhook\b/i.test(text)) return 'hook'
  if (/\bshelf\b|\bstrip\b/i.test(text)) return 'shelf'
  return null
}

export function nameIn(text: string): string | null {
  const m = text.match(/(?:called|named|name it|name)\s+["“‘']?([A-Za-z0-9][A-Za-z0-9 \-]{1,38}[A-Za-z0-9])["”’']?(?=\s+(?:with|that|for|and|at|in)\b|[,.]|$)/i)
  return m ? m[1].trim().replace(/\s+/g, ' ') : null
}

const ASK_BASE = 'Which design should it use: Shelf strip, Hook, Clearance or Clearance strip? The design stays the standard one; only the size changes.'
const ASK_SIZE = 'What size should it be? For example: "a shelf label 40 x 20 mm".'

export function draftLabelType(text: string, taken: string[]): Drafted {
  const base = baseIn(text)
  const size = sizeIn(text)
  if (!size) return { ok: false, ask: base ? ASK_SIZE : `${ASK_BASE} ${ASK_SIZE}` }
  if (!base) return { ok: false, ask: ASK_BASE }
  const w = Math.round(size.w * 10) / 10, h = Math.round(size.h * 10) / 10
  if (w < LIMITS.w[0] || w > LIMITS.w[1] || h < LIMITS.h[0] || h > LIMITS.h[1]) return { ok: false, ask: `A label must be between ${LIMITS.w[0]} and ${LIMITS.w[1]} mm wide and ${LIMITS.h[0]} and ${LIMITS.h[1]} mm high. Try another size.` }
  const b = BASES[base]
  const s = scaleFor(base, w, h)
  if (s < MIN_SCALE) return { ok: false, ask: `That is too small for the ${b.name} design: its text would be unreadable. The smallest is ${trim(b.w * MIN_SCALE)} x ${trim(b.h * MIN_SCALE)} mm. Try a bigger size.` }
  if (s > MAX_SCALE) return { ok: false, ask: `That is too big for the ${b.name} design to stay that label. The largest is ${trim(b.w * MAX_SCALE)} x ${trim(b.h * MAX_SCALE)} mm. Try a smaller size.` }
  const { cols, rows } = fitGrid(w, h)
  if (cols < 1 || rows < 1) return { ok: false, ask: `That does not fit on an A4 sheet with a ${MARGIN} mm margin. Try a smaller size.` }
  const name = nameIn(text) ?? `${b.name} ${trim(w)}×${trim(h)}`
  if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) return { ok: false, ask: `You already have a label type called "${name}". Choose another name, for example: "called ${name} 2".` }
  const notes: string[] = []
  const shape = (w / h) / (b.w / b.h)
  if (shape > 1.5 || shape < 1 / 1.5) notes.push(`This shape is quite different from the standard ${b.name}, so the design is centred with empty space ${shape > 1 ? 'above and below' : 'at the sides'}.`)
  if (s < 0.8) notes.push('Small sizes print the barcode number very small, or you can leave it off.')
  return { ok: true, draft: { name, base, design: b.name, w, h, cols, rows, per_sheet: cols * rows, notes } }
}

/** How a type reads in a list: "40 x 20 mm". */
export const sizeText = (w: number, h: number) => `${trim(w)} x ${trim(h)} mm`
