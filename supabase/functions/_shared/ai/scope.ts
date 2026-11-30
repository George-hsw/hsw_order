// Which store a question is about, for a person who may see many. Their words decide it, in code: a store they name; otherwise the store
// the chat was already about; otherwise the whole business. A name that is unclear is asked about, never guessed.
export interface Place { id: string; name: string }
export type Scope = { kind: 'store'; id: string; name: string } | { kind: 'all' } | { kind: 'ask'; text: string }

const norm = (t: string) => ` ${t.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\bmount\b/g, 'mt').trim()} `
/** A store's name as people say it: with and without the brand words or a trailing "store". */
const spoken = (name: string): string[] => {
  const full = norm(name).trim()
  const short = full.replace(/^(howards storage world|howards|hsw)\s+/, '').replace(/\s+(store|shop)$/, '')
  return [...new Set([full, short])].filter((v) => v.length >= 4)
}

const EVERY = /\b(all|every)( of)?( the| our| my)? (stores|shops)\b|\bevery (store|shop)\b|\b(whole|entire|total) (business|company|group|network)\b|\b(business|company|group|network)[ -]?wide\b|\b(across|for|in) the (business|company|group|network)\b|\bthe business\b/i
/** Questions that put stores side by side. Whole-business totals cannot answer them. (App-usage questions have their own lookup.) */
const RANKS = /\b(which|what) (stores?|shops?)\b|\b(by|per|each) (store|shop)\b|\b(best|worst|top|bottom)( \d+)? (performing )?(stores?|shops?)\b|\b(compare|rank) (the |our |all )?(stores|shops)\b/i
const USAGE = /\b(usage|using the app|logins?|log ?ins?|sign.?ins?)\b/i

/** How many single-letter changes turn one text into another. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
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
  if (named.length > 1) return { kind: 'ask', text: `I can answer about one store or the whole business at a time. Ask again naming ${either(named.map((s) => s.name))}, or say “all stores”.` }

  if (RANKS.test(question) && !USAGE.test(question)) return { kind: 'ask', text: 'I cannot rank or compare stores yet. Ask about the whole business, or name one store.' }

  // Nearly a store's name (a spelling slip), or one word of a longer name after "at", "for" or "in": ask.
  const words = q.trim().split(' ')
  const near = stores.filter((s) => spoken(s.name).some((v) => {
    const n = v.split(' ').length
    const slip = v.length >= 9 ? 2 : v.length >= 6 ? 1 : 0
    if (slip && words.some((_, i) => i + n <= words.length && distance(words.slice(i, i + n).join(' '), v) <= slip)) return true
    return n > 1 && v.split(' ').some((part) => part.length >= 5 && new RegExp(` (at|for|in|from) ${part} `).test(q))
  }))
  if (near.length) return { kind: 'ask', text: `Did you mean ${either(near.slice(0, 4).map((s) => s.name))}? Ask again with the store’s full name, or say “all stores”.` }

  if (EVERY.test(question)) return { kind: 'all' }
  const kept = previous ? stores.find((s) => s.id === previous) : undefined
  return kept ? { kind: 'store', id: kept.id, name: kept.name } : { kind: 'all' }
}
