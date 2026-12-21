// "That one", "the top one", "the second one": a pointer to what George just showed, resolved by CODE from the chat's own stored result (the item codes of the last typed answer, in
// the order shown), never guessed by a model. One item named: it is written into the question. Several and the pointer does not say which: the person is asked, with the choices.
// Pure: no model, no database.
export type Resolved = { text: string; code: string } | { ask: string } | null

const ORD: Record<string, number> = { first: 0, top: 0, second: 1, third: 2, fourth: 3, fifth: 4 }
const POINTER = /\b(?:the\s+)?(first|top|second|third|fourth|fifth|last|bottom)\s+(?:one|item|product|line)\b|\bthe\s+(first|second|third|fourth|fifth|last)\b(?!\s+(?:week|month|year|time))|\b(that|this|which)\s+(?:one|item|product)\b|\bthe\s+(?:biggest|best|worst|lowest|highest)\s+one\b/i

// "put 6 of that on the order", "add it to the order": a bare pronoun in an order request, meaning the one item the conversation is on.
const PRONOUN = /\b(?:of|add|put|order)\s+(that|it|this)\b|\b(that|it|this)\s+(?:on|to|in|into)\s+(?:the|my|our)\s+order\b/i

/** focus: the one item the last lookup was about (its own code), when it was about exactly one. */
export function resolveReference(message: string, codes: string[] | undefined, focus?: string): Resolved {
  if (!codes?.length && !focus) return null
  codes = codes ?? []
  if (/\b[A-Za-z]{2,5}\d{3,6}\b/.test(message)) return null // it names its own item
  // "the XELF one": the one item shown whose code starts with those letters (asked about when several do).
  const named = message.match(/\bthe\s+([A-Z]{2,6})\s+(?:one|item|product|line)\b/)
  if (named) {
    const fits = codes.filter((c) => c.startsWith(named[1]))
    if (fits.length === 1) return { text: message.replace(named[0], fits[0]), code: fits[0] }
    if (fits.length > 1) return { ask: `Which one do you mean: ${fits.slice(0, 6).join(', ')}? Say its code.` }
    return null
  }
  const m = message.match(POINTER)
  if (!m) {
    const p = message.match(PRONOUN)
    const one = focus ?? (codes.length === 1 ? codes[0] : undefined)
    return p && one ? { text: message.replace(p[0], p[0].replace(/\b(?:that|it|this)\b/i, one)), code: one } : null
  }
  if (!codes.length) return null
  const word = (m[1] ?? m[2] ?? m[3] ?? '').toLowerCase()
  let code: string | undefined
  if (word in ORD) code = codes[ORD[word]]
  else if (word === 'last' || word === 'bottom') code = codes[codes.length - 1]
  else if (focus && (word === 'that' || word === 'this')) code = focus // the item the conversation is on, over a list shown earlier
  else if (codes.length === 1) code = codes[0]
  else if (/^(?:biggest|best|highest)/i.test(m[0].replace(/^the\s+/i, ''))) code = codes[0]
  if (!code) return { ask: `Which one do you mean: ${codes.slice(0, 6).join(', ')}${codes.length > 6 ? ' or another' : ''}? Say its code.` }
  return { text: message.replace(POINTER, code), code }
}
