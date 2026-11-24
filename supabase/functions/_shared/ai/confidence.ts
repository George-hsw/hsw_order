// Confidence: a score worked out by CODE from how an answer was produced and checked. It is never the model's own opinion of itself
// (models are bad at that). It is a ranking, not yet a probability: the evaluation suite measures how often each level was right
// (calibration), and the level names below are only trustworthy to the extent those measurements say so.
//
// How to read it:
//   high    the figures came straight from the data (usually worked out by code), fresh, and every check passed
//   medium  a model wrote the wording, or the data is getting old, or the match to the manual is only fair
//   low     weak evidence: the answer is held back (abstain) when it falls under the agent's minimum
export interface Signals {
  /** template: worked out and worded by code. model: a model wrote it from checked data. fixed: a sentence written in code (a refusal). */
  path: 'template' | 'model' | 'fixed'
  /** How the tool was chosen: a rule, the small model, or the answering model's own tool loop. */
  planBy: 'rule' | 'model' | 'loop'
  /** Age of the oldest data used divided by its freshness limit (1 = right at the limit). */
  freshness?: number
  /** Manuals: best similarity of the passages used, and how many. */
  retrieval?: { top: number; passages: number }
  /** Manuals: share of the answer's content words found in the cited passages (0 to 1). */
  support?: number
  /** Measurements: the estimated error of the space size, as a percent. */
  uncertaintyPct?: number
}
export interface Confidence { value: number; level: 'high' | 'medium' | 'low'; reasons: string[] }

export const LEVELS = { high: 0.85, medium: 0.65 }
/** Below this an answer is not given (unless it is a fixed refusal). Per-agent override: ai_agents.limits.min_confidence. */
export const DEFAULT_MIN_CONFIDENCE = 0.55

const round = (n: number) => Math.round(n * 100) / 100
export const levelOf = (v: number): Confidence['level'] => (v >= LEVELS.high ? 'high' : v >= LEVELS.medium ? 'medium' : 'low')

export function score(s: Signals): Confidence {
  const reasons: string[] = []
  if (s.path === 'fixed') return { value: 1, level: 'high', reasons: ['A fixed reply written in code, not a claim from data.'] }
  let v: number
  if (s.path === 'template') { v = 0.97; reasons.push('Worked out and worded by code from the data.') }
  else { v = 0.8; reasons.push('A model wrote the wording; every figure was checked against the data.') }

  if (s.planBy === 'model') { v -= 0.04; reasons.push('The small model chose which data to look up.') }
  if (s.planBy === 'loop') { v -= 0.08; reasons.push('The answering model chose which data to look up.') }

  if (s.freshness !== undefined && s.freshness > 0.6) {
    const cut = s.freshness > 0.9 ? 0.12 : 0.05
    v -= cut; reasons.push(s.freshness > 0.9 ? 'The data is close to its age limit.' : 'The data is getting old.')
  }
  if (s.retrieval) {
    if (s.retrieval.top < 0.65) { v -= 0.15; reasons.push('The manual match is only fair.') }
    else if (s.retrieval.top < 0.7) { v -= 0.1; reasons.push('The manual match is good, not strong.') }
    else reasons.push('The manual match is strong.')
  }
  if (s.support !== undefined) {
    if (s.support < 0.65) { v -= 0.25; reasons.push('Parts of the answer are only loosely backed by the cited text.') }
    else if (s.support < 0.8) { v -= 0.15; reasons.push('Most of the answer is backed by the cited text.') }
  }
  if (s.uncertaintyPct !== undefined) {
    if (s.uncertaintyPct > 10) { v -= 0.3; reasons.push(`The measurement could be off by about ${Math.round(s.uncertaintyPct)}%.`) }
    else if (s.uncertaintyPct > 5) { v -= 0.15; reasons.push(`The measurement could be off by about ${Math.round(s.uncertaintyPct)}%.`) }
    else if (s.uncertaintyPct > 2) { v -= 0.05; reasons.push(`The measurement could be off by about ${Math.round(s.uncertaintyPct)}%.`) }
  }
  v = round(Math.min(1, Math.max(0, v)))
  return { value: v, level: levelOf(v), reasons }
}

export const abstains = (c: Confidence, min = DEFAULT_MIN_CONFIDENCE) => c.value < min

export const ABSTAIN_TEXT = 'I am not confident enough in that answer to give it. Try asking in a different way, or check the data screen directly.'
