// Measuring from the camera. The photo is read by a model on the server (supabase/functions/_shared/ai/measure.ts), which checks and rounds what comes back;
// this file holds the shape of that answer and the wording that carries the numbers into George's "Will it fit?" tool.
export interface Measured {
  subject: string; width_mm: number; height_mm: number; depth_mm: number | null
  confidence: 'low' | 'medium' | 'high'; uncertainty_pct: number; reference: string; warnings: string[]
}

/** The wording that goes into George so the "Will it fit?" tool gets the numbers, the shelves and the allowance for error. */
export function spaceQuestion(s: { width_mm: number; height_mm: number; uncertainty_pct: number }, depthMm: number, levels: number): string {
  const lv = levels > 1 ? `, ${levels} shelves` : ''
  return `Will these fit in a space ${s.width_mm} wide, ${depthMm} deep and ${s.height_mm} high${lv} (measured from a photo, about ${Math.ceil(s.uncertainty_pct)}% off): ITEMCODE:1?`
}
