// Entity resolution: what a word the person typed means in THEIR authorised data. A word that could be a code, the start of a range of codes, a description word or a
// supplier is looked up (counts only, as the caller, through one parameterised function) and then:
//   one clear reading      -> used, and said in one short line so it can be corrected;
//   readings that differ   -> one targeted question that names the choices;
//   nothing matches        -> said plainly, with a way forward. A code is never guessed.
// Pure except for `lookup`, which the caller supplies (the database function ai_resolve_term, or a fake in tests).

export interface TermCounts { n_exact: number; exact_code: string | null; n_prefix: number; sample: string[] | null; n_desc: number; n_desc_outside: number; n_vendor: number }
export type Resolution =
  | { kind: 'prefix'; term: string; n: number; sample: string[] }
  | { kind: 'code'; term: string; code: string }
  | { kind: 'description'; term: string; n: number }
  | { kind: 'vendor'; term: string }
  | { kind: 'ambiguous'; term: string; options: { kind: 'prefix' | 'description' | 'vendor'; label: string; n: number }[] }
  | { kind: 'none'; term: string }

/** Words that are ordinary English or about the business itself, never an item range: probing them would be noise (and a request per word). */
const COMMON = new Set(('a an and any are as at be been but by can could do does for from get got had has have how i if in is it its me my of on one or our out over per please pls so some than that the their them then these this those to up us was we were what whats when where which who why will with would you your '
  + 'sale sales sold sell selling stock stocks hand order orders ordered on-order units unit items item products product range ranges stores store week weeks day days month months year years last next this more less most least best worst top bottom low high new old '
  + 'much many left show tell give list check find remind reminder draft quote quotes invoice invoices label labels supplier suppliers vendor vendors price prices cost cover total totals average compare comparison versus against between per each all both just only also '
  + 'alpha bravo charlie sls sles wk wks oh po eta moq gp').split(/\s+/))

const LOOKS_LIKE_TERM = /^[A-Za-z][A-Za-z0-9-]{1,11}$/

/** Counts -> what the word most plausibly is. Prefix wins over a description hit on the same word (item codes are what staff abbreviate); a real clash is left for a question. */
export function interpret(term: string, c: TermCounts): Resolution {
  const exact = c.n_exact > 0 && c.exact_code ? c.exact_code : null
  const prefix = c.n_prefix, descOutside = c.n_desc_outside, vendor = c.n_vendor > 0
  if (exact && prefix <= 1) return { kind: 'code', term, code: exact }
  const kinds: { kind: 'prefix' | 'description' | 'vendor'; label: string; n: number }[] = []
  if (prefix > 0) kinds.push({ kind: 'prefix', label: `items whose code starts with ${term.toUpperCase()}`, n: prefix })
  if (vendor) kinds.push({ kind: 'vendor', label: `supplier ${term.toUpperCase()}`, n: c.n_vendor })
  // A description match matters on its own only when no code range explains the word.
  if (prefix === 0 && c.n_desc > 0) kinds.push({ kind: 'description', label: `items with “${term.toLowerCase()}” in the description`, n: c.n_desc })
  void descOutside
  if (kinds.length === 0) return { kind: 'none', term }
  if (kinds.length === 1) {
    const k = kinds[0]
    return k.kind === 'prefix' ? { kind: 'prefix', term, n: k.n, sample: c.sample ?? [] } : k.kind === 'vendor' ? { kind: 'vendor', term } : { kind: 'description', term, n: k.n }
  }
  return { kind: 'ambiguous', term, options: kinds }
}

/** The words of a message worth looking up: a capitalised code-like word the planner could not use, a short code ("X1"), or a lowercase word after a stock/sales preposition. At most three. */
export interface Candidate { term: string; /** The person clearly meant an item range (a capitalised code-like word, a short code): when nothing matches, say so. A weak one (a lowercase word after "on", "of") is only used when it matches something. */ strong: boolean }
export function candidateTerms(message: string, ambiguous: string[]): Candidate[] {
  const out: Candidate[] = []
  const add = (w: string, strong: boolean) => { const t = w.replace(/[^A-Za-z0-9-]/g, ''); if (LOOKS_LIKE_TERM.test(t) && !COMMON.has(t.toLowerCase()) && !out.some((x) => x.term.toLowerCase() === t.toLowerCase())) out.push({ term: t, strong }) }
  for (const a of ambiguous) add(a, true)
  // A short code the item-code pattern does not take (X1, ZZ9): letters then one or two digits, standing alone.
  for (const m of message.matchAll(/\b([A-Za-z]{1,5}\d{1,2})\b(?!\d)/g)) if (!/^(?:q|b|inv|wk|w|fy)\d+$/i.test(m[1])) add(m[1], true)
  // A bare lowercase range word after "on", "of", "for", "about", "from" or "like on" ("stock like on elf", "sales of crt").
  for (const m of message.matchAll(/\b(?:on|of|for|about|from|in)\s+([a-z][a-z0-9-]{1,11})\b/g)) add(m[1], false)
  return out.slice(0, 3)
}

export type Lookup = (term: string) => Promise<TermCounts | null>

export async function resolveTerms(terms: Candidate[], lookup: Lookup): Promise<(Resolution & { strong: boolean })[]> {
  const out: (Resolution & { strong: boolean })[] = []
  for (const t of terms) {
    const c = await lookup(t.term).catch(() => null)
    if (c) out.push({ ...interpret(t.term, c), strong: t.strong })
  }
  return out
}

/** The one line that says how a word was read, so the person can correct it. No figures other than how many items matched (counted by the database). */
export const readAs = (r: Resolution): string =>
  r.kind === 'prefix' ? `I read “${r.term}” as items whose code starts with ${r.term.toUpperCase()}.`
  : r.kind === 'code' ? `I read “${r.term}” as item ${r.code}.`
  : r.kind === 'description' ? `I read “${r.term}” as items with that word in the description.`
  : r.kind === 'vendor' ? `I read “${r.term}” as supplier ${r.term.toUpperCase()}.` : ''

/** The single question when readings differ, or the plain statement when nothing matches. */
export function askAbout(r: Resolution): string {
  if (r.kind === 'ambiguous') return `“${r.term}” could mean ${r.options.map((o) => o.label).join(' or ')}. Which one do you want?`
  if (r.kind === 'none') return `I could not find anything in your stock called “${r.term}”: no item code, code range, description or supplier matches. Check the spelling, give me an item code, or describe the item (for example “blue storage tubs”).`
  return ''
}

/** The question rewritten so the existing typed rules read the resolved word as intended. Null when the word was not resolved to something rules can read. */
export function rewrite(message: string, r: Resolution): string | null {
  const esc = r.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`\\b${esc}\\b`, 'i')
  if (!re.test(message)) return null
  if (r.kind === 'prefix') return message.replace(re, `items starting with ${r.term.toUpperCase()}`)
  if (r.kind === 'code') return message.replace(re, /^[A-Za-z]{2,5}\d{3,7}$/.test(r.code) ? r.code : `items starting with ${r.code.toUpperCase()}`)
  if (r.kind === 'description') return message.replace(re, `items with ${r.term.toLowerCase()} in the description`)
  if (r.kind === 'vendor') return message.replace(re, `supplier ${r.term.toUpperCase()}`)
  return null
}
