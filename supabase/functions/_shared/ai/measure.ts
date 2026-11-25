// Measuring from the camera. One photo goes to the `spatial` model (a vision model good at sizes), which reads the width, height and, if it can, depth off the
// picture using whatever in it gives a scale: a door, a power point, a sheet of paper, a bank card, a standard shelf. The photo is sent once and never stored.
// Whatever comes back is untrusted: it is parsed, range-checked and rounded here, and the error quoted comes from how sure the model says it is, set by code,
// never a number the model made up. It is an estimate: the screen says so, and the person confirms with a tape before ordering.
import { callModel, modelKey } from './gateway.ts'
import type { GatewayOpts } from './gateway.ts'
import { scrub } from './minimise.ts'

export const MEASURE_SYSTEM = 'You estimate real-world sizes from one photo for a shop worker deciding whether products will fit. Look for things of known size in the photo (a door about 2040 mm high, a power point plate about 85 mm, a sheet of A4 paper 210 x 297 mm, a bank card 85.6 x 54 mm, a standard shelf unit) and use them for scale. Reply with JSON only: {"subject":"what is measured, a few words","width_mm":number,"height_mm":number,"depth_mm":number or null,"reference":"the things in the photo you used for scale, or none","confidence":"low or medium or high"}. Never invent a reference that is not visible. If nothing in the photo gives a reliable scale, say "none" and set confidence to "low".'

export type Confidence = 'low' | 'medium' | 'high'
/** The error quoted for each level of confidence. Set here, so the model cannot talk its way to a small number. */
export const UNCERTAINTY_PCT: Record<Confidence, number> = { high: 10, medium: 15, low: 30 }

export interface MeasureResult {
  subject: string; width_mm: number; height_mm: number; depth_mm: number | null
  confidence: Confidence; uncertainty_pct: number; reference: string; warnings: string[]; model: string
}
export type MeasureOutcome = { ok: true; result: MeasureResult; tokensIn: number; tokensOut: number } | { ok: false; why: string }

const tidy = (v: unknown, max: number) => scrub(String(v ?? '')).replace(/[^\p{L}\p{N} .,'/()x-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const mm = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*(mm)?\s*$/i.test(v) ? Number(v.replace(/mm/i, '')) : NaN
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n / 10) * 10 : null // to the nearest 10 mm: more digits than that would claim a precision a photo does not have
}

/** Turns the model's reply into a checked result, or says why it cannot. */
export function parseMeasure(text: string, model = ''): { ok: true; result: MeasureResult } | { ok: false; why: string } {
  const m = text.match(/\{[\s\S]*\}/)
  const bad = { ok: false as const, why: 'I could not work out a size from that photo. Try again from straight in front, with the whole opening in the picture.' }
  if (!m) return bad
  let j: Record<string, unknown>
  try { j = JSON.parse(m[0]) as Record<string, unknown> } catch { return bad }
  const width = mm(j.width_mm, 20, 6000), height = mm(j.height_mm, 20, 6000)
  if (width === null || height === null) return bad
  const depth = j.depth_mm == null ? null : mm(j.depth_mm, 20, 2000)
  const confidence: Confidence = j.confidence === 'high' || j.confidence === 'medium' ? j.confidence : 'low'
  const reference = tidy(j.reference, 120)
  const noScale = !reference || /^none\b/i.test(reference)
  const warnings = ['This is an estimate from a photo. Check it with a tape measure before you order.']
  if (confidence === 'low' || noScale) warnings.unshift('There was little in the photo to judge the size by, so this is a rough guess.')
  return { ok: true, result: { subject: tidy(j.subject, 60) || 'the space', width_mm: width, height_mm: height, depth_mm: depth, confidence: noScale ? 'low' : confidence, uncertainty_pct: UNCERTAINTY_PCT[noScale ? 'low' : confidence], reference: noScale ? 'none' : reference, warnings, model } }
}

export async function measureFromPhoto(image: string, gw: GatewayOpts): Promise<MeasureOutcome> {
  const res = await callModel('spatial', { messages: [{ role: 'system', content: MEASURE_SYSTEM }, { role: 'user', content: 'Estimate the size of the main space or item in this photo.' }], images: [image], maxTokens: 400 }, gw)
  if (!res.reply || !res.model) return { ok: false, why: 'Measuring is not available right now. Use a tape measure.' }
  const p = parseMeasure(res.reply.content, modelKey(res.model))
  return p.ok ? { ok: true, result: p.result, tokensIn: res.reply.tokensIn, tokensOut: res.reply.tokensOut } : p
}
