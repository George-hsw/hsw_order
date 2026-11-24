// Measuring a flat opening (a shelf unit front, a cupboard door frame, a wall) from one photo.
// A rectangle of KNOWN size lying in the same plane (an A4 sheet, a bank card, a product with a known front face) gives the scale and the
// perspective: four tapped corners define a homography from the picture to millimetres on that plane, and any two points tapped on the plane
// then have a real distance. Plain arithmetic, no model, so it is exact for the maths and honest about its limits:
//  - it measures ONLY things lying in the reference's plane (depth cannot be read from a front-on photo; it must be typed in)
//  - tap error is amplified by a tilted view or a small reference, so the error is ESTIMATED by re-measuring with slightly shifted taps
export interface Pt { x: number; y: number }
export type Quad = [Pt, Pt, Pt, Pt] // reference corners in the order top-left, top-right, bottom-right, bottom-left, as they appear in the photo
export interface Img { w: number; h: number }

export type Matrix = number[] // 3x3, row-major, 9 numbers

/** Solves the 8 unknowns of a projective map from four point pairs (Gaussian elimination with pivoting). Returns null for a degenerate set. */
export function homography(src: Pt[], dst: Pt[]): Matrix | null {
  const A: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-9) return null
    ;[A[c], A[p]] = [A[p], A[c]]
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]
    }
  }
  return [...Array.from({ length: 8 }, (_, i) => A[i][8] / A[i][i]), 1]
}

export function project(H: Matrix, p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w }
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
const area = (q: Pt[]) => Math.abs(q.reduce((s, p, i) => s + (p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y), 0)) / 2

/** A usable reference is a convex four-sided shape that is not a sliver and not nearly edge-on. */
export function checkQuad(q: Quad): string | null {
  const signs = q.map((_, i) => Math.sign(cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4])))
  if (signs.some((s) => s === 0) || new Set(signs).size > 1) return 'The four corners of the reference do not make a four-sided shape. Tap them in order: top left, top right, bottom right, bottom left.'
  return null
}

// A small seeded random generator, so the same taps always give the same error estimate.
function mulberry32(seed: number) { let a = seed >>> 0; return () => { a += 0x6d2b79f5; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const gauss = (rnd: () => number) => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd())

export interface RefSize { w: number; h: number } // millimetres: top edge length, left edge length
export const PRESETS: { id: string; label: string; w: number; h: number }[] = [
  { id: 'a4-landscape', label: 'A4 sheet, long side across (297 x 210 mm)', w: 297, h: 210 },
  { id: 'a4-portrait', label: 'A4 sheet, long side up (210 x 297 mm)', w: 210, h: 297 },
  { id: 'card', label: 'Bank card (86 x 54 mm)', w: 86, h: 54 },
]

export interface Options { tapPx?: number; refErrorPct?: number; runs?: number }
/** Above this estimated error a measurement is not offered: "Will it fit?" would have to allow so much that its answer would mean nothing. */
export const MAX_UNCERTAINTY_PCT = 15
export interface Length { mm: number; uncertaintyPct: number; uncertaintyMm: number; usable: boolean; warnings: string[] }

function lengthOnce(H: Matrix, a: Pt, b: Pt) { return dist(project(H, a), project(H, b)) }
function refHomography(ref: Quad, size: RefSize): Matrix | null { return homography(ref, [{ x: 0, y: 0 }, { x: size.w, y: 0 }, { x: size.w, y: size.h }, { x: 0, y: size.h }]) }

/**
 * Real length between two taps on the reference's plane, with an estimated error. The error is the spread (about 95%) of the length when every
 * tapped point is nudged by a typical tap error, plus the reference's own size error. Throws a plain-words message when the reference is unusable.
 */
export function measureLength(ref: Quad, size: RefSize, a: Pt, b: Pt, img: Img, o: Options = {}): Length {
  const bad = checkQuad(ref)
  if (bad) throw new Error(bad)
  const H = refHomography(ref, size)
  if (!H) throw new Error('The reference corners are too close to a straight line to measure from.')
  const mm = lengthOnce(H, a, b)
  if (!Number.isFinite(mm) || mm <= 0) throw new Error('Those two points give no length. Tap two different points.')

  const long = Math.max(img.w, img.h)
  const tap = o.tapPx ?? Math.max(2, long * 0.004) // about 4 px on a 1000 px photo: a careful finger tap
  const rnd = mulberry32(Math.round(ref.reduce((s, p) => s + p.x * 7 + p.y, 0) + a.x * 13 + a.y * 3 + b.x * 5 + b.y))
  const runs = o.runs ?? 300
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const n = (p: Pt) => ({ x: p.x + gauss(rnd) * tap, y: p.y + gauss(rnd) * tap })
    const Hn = refHomography(ref.map(n) as Quad, size)
    if (!Hn) continue
    const v = lengthOnce(Hn, n(a), n(b))
    if (Number.isFinite(v)) samples.push(v)
  }
  if (samples.length < runs * 0.8) throw new Error('This reference is too small or too tilted to measure from reliably. Use a larger reference, or photograph the opening more squarely.')
  const mean = samples.reduce((s, v) => s + v, 0) / samples.length
  const sd = Math.sqrt(samples.reduce((s, v) => s + (v - mean) ** 2, 0) / samples.length)
  const refErr = (o.refErrorPct ?? 1) / 100 // a printed sheet or a card is not exactly its stated size
  const rel = Math.hypot((2 * sd) / mm, refErr)
  const uncertaintyPct = Math.round(rel * 1000) / 10

  const warnings: string[] = []
  const refShort = Math.min(dist(ref[0], ref[1]), dist(ref[1], ref[2]))
  if (area(ref) < 0.01 * img.w * img.h) warnings.push('The reference is small in the photo. A bigger sheet, or moving closer, gives a better measurement.')
  if (dist(a, b) > 8 * Math.max(refShort, 1) * 3) warnings.push('The opening is much bigger than the reference, so small tapping errors count for more.')
  const edges = [dist(ref[0], ref[1]), dist(ref[3], ref[2]), dist(ref[0], ref[3]), dist(ref[1], ref[2])]
  if (Math.max(edges[0] / edges[1], edges[1] / edges[0], edges[2] / edges[3], edges[3] / edges[2]) > 1.5) warnings.push('The photo was taken at a steep angle. Standing square to the opening is more accurate.')
  if (uncertaintyPct > MAX_UNCERTAINTY_PCT) warnings.push(`The measurement could be off by about ${Math.round(uncertaintyPct)}%, which is too much to use. Try a larger reference, place it near the middle of what you are measuring, move closer, and zoom in when tapping.`)
  return { mm: Math.round(mm), uncertaintyPct, uncertaintyMm: Math.round(mm * rel), usable: uncertaintyPct <= MAX_UNCERTAINTY_PCT, warnings }
}

export interface Space { width_mm: number; height_mm: number; uncertaintyPct: number; usable: boolean; warnings: string[] }

/** Width and height of an opening from four taps and a reference. The error quoted is the larger of the two. */
export function measureOpening(ref: Quad, size: RefSize, width: [Pt, Pt], height: [Pt, Pt], img: Img, o: Options = {}): Space {
  const w = measureLength(ref, size, width[0], width[1], img, o)
  const h = measureLength(ref, size, height[0], height[1], img, o)
  // Both sides can say "could be off by N%": keep only the larger one so the screen does not show two different figures for one result.
  const tooMuch = (s: string) => s.startsWith('The measurement could be off')
  const worse = h.uncertaintyPct > w.uncertaintyPct ? h : w
  const warnings = [...new Set([...w.warnings, ...h.warnings].filter((s) => !tooMuch(s)))]
  warnings.push(...worse.warnings.filter(tooMuch))
  return { width_mm: w.mm, height_mm: h.mm, uncertaintyPct: Math.max(w.uncertaintyPct, h.uncertaintyPct), usable: w.usable && h.usable, warnings }
}

/** The wording that goes into Alex so the "Will it fit?" tool gets the numbers, the shelves and the allowance for error. */
export function spaceQuestion(s: Space, depthMm: number, levels: number): string {
  const lv = levels > 1 ? `, ${levels} shelves` : ''
  return `Will these fit in a space ${s.width_mm} wide, ${depthMm} deep and ${s.height_mm} high${lv} (measured from a photo, about ${Math.ceil(s.uncertaintyPct)}% off): ITEMCODE:1?`
}
