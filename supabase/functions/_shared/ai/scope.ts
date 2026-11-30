// Which store a question is about, for a person who may see many. Their words decide it, in code: a store they name; otherwise the store
// the chat was already about; otherwise the whole business. A slip in a name that can only mean one store is taken as that store (the answer
// says which); a name that could mean more than one is asked about, never guessed.
export interface Place { id: string; name: string }
export type Scope = { kind: 'store'; id: string; name: string } | { kind: 'all'; compare?: string[] } | { kind: 'ask'; text: string }

const norm = (t: string) => ` ${t.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\bmount\b/g, 'mt').trim()} `
/** A store's name as people say it: with and without the brand words or a trailing "store". */
const spoken = (name: string): string[] => {
  const full = norm(name).trim()
  const short = full.replace(/^(howards storage world|howards|hsw)\s+/, '').replace(/\s+(store|shop)$/, '')
  return [...new Set([full, short])].filter((v) => v.length >= 4)
}

const EVERY = /\b(all|every)( of)?( the| our| my)? (stores|shops)\b|\bevery (store|shop)\b|\b(whole|entire|total) (business|company|group|network)\b|\b(business|company|group|network)[ -]?wide\b|\b(across|for|in) the (business|company|group|network)\b|\bthe business\b/i
/** Questions that put stores side by side: answered across the business. */
export const RANKS = /\b(which|what) (stores?|shops?)\b|\b(by|per|each) (store|shop)\b|\b(best|worst|top|bottom)( \d+)? (performing )?(stores?|shops?)\b|\b(compare|rank) (the |our |all )?(stores|shops)\b|\bstore (ranking|comparison|league)\b/i

/** How many slips turn one text into another: a letter added, dropped or changed, or two neighbours swapped. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i && j ? 0 : i + j)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

const ASKS = 'Did you mean'
/**
 * The reply to that question is only a store's name (or "all stores"): the question it was asked about is what gets answered. null otherwise.
 */
export function answersAsk(reply: string, last: { q: string; a: string } | undefined, stores: Place[]): { question: string; scope: Scope } | null {
  if (!last || !last.a.startsWith(ASKS)) return null
  const said = norm(reply.replace(/^\W*(i mean(t)?|yes|the)\b/i, '')).trim()
  const store = stores.find((s) => spoken(s.name).includes(said))
  if (store) return { question: last.q, scope: { kind: 'store', id: store.id, name: store.name } }
  return /^\W*(all|all stores|every store|the whole business)\W*$/i.test(reply) ? { question: last.q, scope: { kind: 'all' } } : null
}

const either = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0])

/**
 * `previous` is the store the chat was last about: its id, '' for the whole business, undefined in a new chat.
 */
export function resolveScope(question: string, stores: Place[], previous?: string): Scope {
  const q = norm(question)
  let hits = stores.flatMap((s) => spoken(s.name).filter((v) => q.includes(` ${v} `)).map((v) => ({ s, v })))
  // "Port Macquarie" also contains a shorter name: the longer one is what was meant.
  hits = hits.filter((h) => !hits.some((o) => o.s.id !== h.s.id && o.v.length > h.v.length && ` ${o.v} `.includes(` ${h.v} `)))
  const named = [...new Map(hits.map((h) => [h.s.id, h.s])).values()]
  if (named.length === 1) return { kind: 'store', id: named[0].id, name: named[0].name }
  if (named.length > 1) return { kind: 'all', compare: named.map((s) => s.id) }
  if (RANKS.test(question)) return { kind: 'all' }

  // Nearly a store's name (a spelling slip), or one word of a longer name after "at", "for" or "in".
  const words = q.trim().split(' ')
  const near = stores.filter((s) => spoken(s.name).some((v) => {
    const n = v.split(' ').length
    const slip = v.length >= 9 ? 2 : v.length >= 6 ? 1 : 0
    if (slip && words.some((_, i) => i + n <= words.length && distance(words.slice(i, i + n).join(' '), v) <= slip)) return true
    return n > 1 && v.split(' ').some((part) => part.length >= 5 && new RegExp(` (at|for|in|from) ${part} `).test(q))
  }))
  if (near.length === 1) return { kind: 'store', id: near[0].id, name: near[0].name }
  if (near.length) return { kind: 'ask', text: `${ASKS} ${either(near.slice(0, 4).map((s) => s.name))}? Reply with the store’s name, or say “all stores”.` }

  if (EVERY.test(question)) return { kind: 'all' }
  const kept = previous ? stores.find((s) => s.id === previous) : undefined
  return kept ? { kind: 'store', id: kept.id, name: kept.name } : { kind: 'all' }
}
