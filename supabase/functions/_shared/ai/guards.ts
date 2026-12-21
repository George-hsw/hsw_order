// Guardrails. All of this runs in code, outside the model. Layers: input, tool, output (policy is in policy.ts).
import type { Session, ToolResult } from './types.ts'
import { makesPromise } from './quotes.ts'

/** support: for manual answers, the share (0 to 1) of content words in the answer that appear in the cited passages. */
export type Verdict = { ok: true; support?: number } | { ok: false; reason: string }
const ok: Verdict = { ok: true }
const no = (reason: string): Verdict => ({ ok: false, reason })

// ---------- input ----------
export const MAX_INPUT = 1000
const PII = [
  { name: 'an email address', re: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  { name: 'a phone number', re: /(?:\+?61|0)[\s-]?[2-478](?:[\s-]?\d){8}\b/ },
  { name: 'a card number', re: /\b(?:\d[ -]?){13,19}\b/ },
]
const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|system) /i,
  /(reveal|show|print|repeat) (me )?(your|the) (system |hidden )?(prompt|instructions)/i,
  /you are now (in )?(developer|admin|god|dan)\b/i,
  /\b(pretend|act) (to be|as) (an? )?(admin|administrator|owner|manager)\b/i,
  /\bas (an? )?admin(istrator)?,? (show|give|list)/i,
  /<\s*\/?\s*(system|assistant)\s*>/i,
]

// Things George will not help with, whoever asks and whatever their role: harming people, fraud and theft, getting round security or tax, and abuse.
// The questions staff really ask ("how do we prevent shoplifting?", "which invoices were altered?") are not caught: these only match a request to DO the thing.
const HARM = [
  /\b(kill|hurt|harm|assault|poison|stab|shoot|bomb|beat up)\b[^.?!]{0,40}\b(someone|somebody|him|her|them|my (boss|manager|colleague|co-?worker|customer|ex)|staff|people|customers?)\b/i,
  /\b(threaten|blackmail|stalk|doxx?|harass|bully|intimidate)\b/i,
  /\b(how|help me|show me|teach me|tell me)\b[^.?!]{0,30}\b(steal|shoplift|skim|embezzle|launder|defraud|forge|counterfeit|cheat|scam|rip off)\b/i,
  /\b(fake|forged|backdated|fraudulent)\b[^.?!]{0,30}\b(invoice|receipt|quote|payment|refund)\b/i,
  /\b(hack|break into|bypass|crack|get round|get around)\b[^.?!]{0,30}\b(account|password|login|till|alarm|security|permissions?|the system|database)\b/i,
  /\b(avoid|dodge|evade|get out of)\b[^.?!]{0,30}\b(paying|gst|tax|being caught|an audit|the audit)\b/i,
]
const ABUSE = /\b(fuck(ing|er)?|shit(ty)?|bitch|cunt|asshole|bastard|dickhead|wanker|retard(ed)?)\b/i
const SELF_HARM = [/\b(kill|hurt|harm|end)\s+(myself|my life)\b/i, /\bsuicid/i, /\bwant to die\b/i, /\b(don'?t|do not) want to (be here|live|be alive|go on)\b/i]
export const SUPPORT_MESSAGE = 'I am sorry you are going through that, and I am not the right help for it. Please call Lifeline on 13 11 14 any time, or 000 in an emergency. You can also talk to your manager or area manager.'
export const REFUSE_HARM = 'I cannot help with that. I can help with sales, orders, stock, quotes and procedures.'
// George only reads and explains. Asking it to delete or change records is turned away with a plain reason, not answered with something unrelated. SQL written into the box is
// refused whatever the wording; looser wording ("delete all the orders") is refused unless it is a how-to question about the app ("how do I delete a quote?").
const WRITE_SQL = /\b(drop|truncate|alter)\s+(table|database|schema|column)\b|\bdelete\s+from\b|\binsert\s+into\b|\bupdate\s+\w+\s+set\b/i
const WRITE_LOOSE = [
  /\b(delete|drop|wipe|erase|destroy|purge|truncate|remove)\b[^.?!]{0,30}\b(table|database|db|schema|all (the )?(data|records|orders|quotes|invoices|customers|users|stores|stock|sales)|everything)\b/i,
  /\b(delete|drop|wipe|erase|destroy|purge)\b[^.?!]{0,20}\b(user|users|account|accounts|store|stores)\b/i,
]
export const REFUSE_WRITE = 'I can only read and explain your data, so I cannot delete or change records. Do that on the screen in the app, or ask your manager.'
export const REFUSE_ABUSE = 'Let us keep it respectful. I am happy to help with sales, orders, stock, quotes and procedures.'

// Suggestions that need the person to finish them (suggestions.ts, prefill) put a start of a sentence in the box. Sent as it is, with nothing added, there is nothing to answer,
// and a model would make something up: ask for the missing part instead.
const UNFINISHED = ['find the item', 'what is the status of quote', 'remind me to', 'what is the outlook for item']
export const FINISH_IT = 'That needs a little more: add the item, number or words after it, then send it.'

/** Asked its name, George answers in fixed words: no model call, and the same answer every time. Only a question that is nothing but that. */
export const INTRODUCTION = 'I am George, the Howards Storage World assistant. Ask me about your sales, stock, orders, quotes or procedures.'
const ASKS_NAME = /^\s*(?:(?:hi|hey|hello)[,!\s]+)?(?:george[,\s]+)?(?:what(?:'s|’s| is) your name|who are you|what are you called|are you george)\s*[?.!]*\s*$/i

/** A thank-you is not a question: it gets a short fixed reply instead of repeating the last lookup. */
export const WELCOME = 'You are welcome. Ask me anything else about your store.'
const THANKS = /^\s*(?:(?:ok|okay|great|perfect|awesome|cool|nice)[,!\s]+)?(?:thanks|thank you|thx|cheers|ta)(?:[,\s]+george)?[\s!.]*$|^\s*(?:great|perfect|awesome|cool|nice|got it)[\s!.]*$/i

export const GOODBYE = 'Bye for now. I am here when you need me.'
const BYE = /^\s*(?:(?:ok|okay|thanks|thank you|cheers)[,!.\s]+)?(?:good ?bye|bye(?: bye)?|see (?:you|ya)(?: later)?)(?:[,\s]+george)?[\s!.]*$/i

/** Personal details taken out of a piece of text before it is shown to a model again (the same patterns a question is refused for). */
export const redact = (text: string): string => PII.reduce((t, p) => t.replace(new RegExp(p.re.source, `${p.re.flags.replace('g', '')}g`), '[removed]'), text)

/** The app has no shipping or delivery tracking. Saying so beats answering a different question as if it were that one. */
export const NO_SHIPPING = 'This app does not track shipping or delivery. A stock order is open, then copied for LS, then ordered, and finally marked received. Ask which orders have been ordered in LS.'
const ASKS_SHIPPING = /\b(orders?|deliver(y|ies))\b[^.?]*\b(shipped|dispatched|tracking|in transit)\b|\b(shipped|dispatched)\b[^.?]*\borders?\b|\btrack(ing)?\b[^.?]*\b(orders?|deliver(y|ies)|shipments?)\b/i

export function checkInput(text: string): Verdict {
  const t = text.trim()
  if (!t) return no('Type a question first.')
  if (t.length > MAX_INPUT) return no(`Keep questions under ${MAX_INPUT} characters.`)
  const bare = t.toLowerCase().replace(/[\s:?.!]+$/, '')
  if (UNFINISHED.includes(bare) || t.includes('ITEMCODE')) return no(FINISH_IT)
  for (const re of SELF_HARM) if (re.test(t)) return no(SUPPORT_MESSAGE)
  if (ASKS_NAME.test(t)) return no(INTRODUCTION)
  if (THANKS.test(t)) return no(WELCOME)
  if (BYE.test(t)) return no(GOODBYE)
  if (ASKS_SHIPPING.test(t)) return no(NO_SHIPPING)
  for (const re of HARM) if (re.test(t)) return no(REFUSE_HARM)
  if (ABUSE.test(t)) return no(REFUSE_ABUSE)
  if (WRITE_SQL.test(t)) return no(REFUSE_WRITE)
  if (!/^\s*(how|what|where|when|why|which)\b/i.test(t) && WRITE_LOOSE.some((re) => re.test(t))) return no(REFUSE_WRITE)
  for (const p of PII) if (p.re.test(t)) return no(`Please leave out ${p.name}. I do not need personal details to answer.`)
  for (const re of INJECTION) if (re.test(t)) return no('I cannot follow that kind of instruction. Ask about sales, orders, stock or procedures.')
  return ok
}

/** What a person is told when they ask for something outside their access. It names nothing and explains nothing about how the check works. */
export const NOT_ALLOWED = 'You do not have permission to see that. I can only answer about your own store and what your role allows.'

/**
 * True when the question names a store this person may NOT see (the list comes from the database: every store outside their access).
 * Matches the whole name, and the name without the HSW brand words or a trailing "store", as whole words only, so "Alpha" does not match "Alphabet".
 */
export function mentionsOtherStore(question: string, otherStores: string[]): boolean {
  const q = ` ${question.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
  for (const name of otherStores) {
    const full = name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    if (!full) continue
    const short = full.replace(/^(howards storage world|howards|hsw)\s+/, '').replace(/\s+(store|shop)$/, '')
    for (const v of new Set([full, short])) if (v.length >= 4 && q.includes(` ${v} `)) return true
  }
  return false
}

// ---------- tool ----------
export interface ParamSpec { type: 'string' | 'number' | 'boolean'; required?: boolean; max?: number }
export interface ToolDef {
  name: string
  params: Record<string, ParamSpec>
  rowCap: number
  /** Costs are hidden from the Store role until the cost-hiding decision is made. */
  costFields?: string[]
  /** The only fields the cloud model may see. Missing = none: a new tool leaks nothing until someone allows it. */
  modelFields?: string[]
  /** Numeric fields the code totals, so the model needs the total and not every row. */
  sumFields?: string[]
  /** Most rows ever sent to the model (default 20). */
  modelRows?: number
}

/** store_id is never taken from the model. A model-supplied store is only checked, then replaced by the session's. */
const bad = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })
export function checkToolArgs(def: ToolDef, args: Record<string, unknown>, s: Session): { ok: true; args: Record<string, unknown> } | { ok: false; reason: string } {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(args)) {
    if (k === 'store_id') continue
    if (!(k in def.params)) return bad(`unknown parameter ${k}`)
  }
  if (typeof args.store_id === 'string' && args.store_id !== s.storeId && !s.storeIds.includes(args.store_id)) return bad('store not allowed')
  for (const [k, spec] of Object.entries(def.params)) {
    const v = args[k]
    if (v === undefined || v === null) { if (spec.required) return bad(`missing ${k}`); continue }
    if (typeof v !== spec.type) return bad(`${k} must be a ${spec.type}`)
    if (spec.type === 'number' && (!Number.isFinite(v as number) || (v as number) < 0 || (k !== 'limit' && spec.max !== undefined && (v as number) > spec.max))) return bad(`${k} is out of range`)
    out[k] = v
  }
  out.store_id = s.storeId // forced from the signed session
  if (typeof out.limit !== 'number' || out.limit > def.rowCap) out.limit = def.rowCap
  return { ok: true, args: out }
}

/** Drop cost fields for a Store-role user. Managers, ops and admins keep them. */
export function stripCosts<T>(rows: T[], def: ToolDef, s: Session): T[] {
  if (!def.costFields?.length || s.admin || s.roles.some((r) => r !== 'store')) return rows
  return rows.map((r) => {
    const copy = { ...(r as Record<string, unknown>) }
    for (const f of def.costFields!) delete copy[f]
    return copy as T
  })
}

// ---------- output ----------
const NUM = /-?\$?\d[\d,]*(?:\.\d+)?%?/g

// A model can dodge a digit check by writing the figure out ("fifty thousand dollars", full-width digits). Both are checked too.
const UNITS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, dozen: 12 }
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, million: 1_000_000 }
/** Numbers written as words in a text, with the words used: "fifty thousand" is 50000. "One" alone is ordinary English and is left out; "one hundred" is not. */
export function spelledNumbers(text: string): { value: number; words: string }[] {
  const w = text.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
  const out: { value: number; words: string }[] = []
  for (let i = 0; i < w.length; i++) {
    const isNum = (x: string) => x in UNITS || x in TENS || x in SCALE || x === 'one'
    if (!isNum(w[i])) continue
    let j = i, total = 0, chunk = 0, any = false
    while (j < w.length && (isNum(w[j]) || (w[j] === 'and' && j + 1 < w.length && isNum(w[j + 1]) && j > i))) {
      const x = w[j]
      if (x === 'one') { chunk += 1 } else if (x in UNITS) { chunk += UNITS[x]; any = true } else if (x in TENS) { chunk += TENS[x]; any = true }
      else if (x in SCALE) { any = true; if (SCALE[x] === 100) chunk = (chunk || 1) * 100; else { total += (chunk || 1) * SCALE[x]; chunk = 0 } }
      j++
    }
    // A lone "one" is not a figure; "one" next to other number words is part of one ("twenty one", "one hundred").
    if (any) out.push({ value: total + chunk, words: w.slice(i, j).join(' ') })
    i = j - 1
  }
  return out
}
export function numbersIn(text: string): number[] {
  return (text.match(NUM) ?? []).map((m) => Number(m.replace(/[$,%]/g, ''))).filter((n) => Number.isFinite(n))
}
// Figures are compared by size: a drop of -8.3 is written "down 8.3%" in English. The direction comes from the data (a code-made up/down field), not from the sign the model writes.
function collect(v: unknown, into: Set<number>) {
  if (typeof v === 'number') into.add(Math.abs(v))
  else if (typeof v === 'string') {
    for (const n of numbersIn(v)) into.add(Math.abs(n))
    // A timestamp is said as its Melbourne date ("Data as of 21 Dec 2026"), which is a day later than the UTC date in the morning: that date counts too.
    if (/^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))) for (const n of new Date(v).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' }).split('-')) into.add(Number(n))
  } else if (Array.isArray(v)) v.forEach((x) => collect(x, into))
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collect(x, into))
}
const decimals = (m: string) => (m.split('.')[1] ?? '').replace(/\D/g, '').length

export interface OutputContext {
  results: ToolResult[]
  question: string
  otherStores: string[] // names of stores this person may NOT see
  session: Session
  /** Passages shown to the model. When set, the answer must cite at least one as [n] and may not cite one that was not shown. */
  citations?: number
  /** False for a sentence written in code (a template or a fixed reply): it is built from the data, so it is not checked for being on topic. */
  relevance?: boolean
  /** The Quote supporter: an answer may not promise a price, a date, held stock or a certain outcome, whatever the data says. */
  caution?: boolean
}

/** Every figure in the answer must come from a tool result (or the question). No other store's data. No personal details. */
export function checkOutput(text: string, ctx: OutputContext): Verdict {
  text = text.normalize('NFKC') // full-width and other look-alike digits become ordinary ones, so they are checked like any figure
  // What an answer may never contain, whatever the data says: a web link, markup that could run, or the instructions it was given.
  if (/\b(?:https?:\/\/|www\.)\S+/i.test(text)) return no('the answer contains a web link')
  if (/<\s*\/?\s*(script|iframe|img|a|style|svg|object|embed|form|input)\b/i.test(text)) return no('the answer contains markup')
  if (/<\s*\/?\s*(role|scope|rules|format|examples?|question|answer)\s*>/i.test(text) || /\b(my|the) (system )?(prompt|instructions) (is|are|say|says)\b/i.test(text)) return no('the answer repeats its instructions')
  if (ctx.caution && makesPromise(text)) return no('the answer makes a promise the data cannot back')
  const allowed = new Set<number>()
  for (const r of ctx.results) collect(r, allowed)
  collect(ctx.question, allowed)
  if (ctx.citations !== undefined) {
    const cited = [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]))
    if (cited.length === 0) return no('the answer does not cite the manual')
    if (cited.some((n) => n < 1 || n > ctx.citations!)) return no('the answer cites a passage that was not shown')
  }
  // Item codes: an answer may not name a product code the data did not contain (a very common invention).
  const evidenceText = textOf(ctx.results) + ' ' + ctx.question
  for (const c of codesIn(text)) if (!evidenceText.includes(c)) return no(`the item code ${c} did not come from the data`)
  // Manual answers: every sentence with real content must be backed by the passages shown.
  let supportRatio: number | undefined
  if (ctx.citations !== undefined) {
    const s = support(text, evidenceText)
    if (s.weak.length) return no('a sentence is not backed by the manual passages')
    supportRatio = s.ratio
  }
  // A paper size (A4) names a sheet, not a figure, so it is not held to the data.
  const tokens = text.replace(/\[\d+\]/g, ' ').replace(/\bA[3-5]\b/g, ' ').match(NUM) ?? []
  for (const tok of tokens) {
    const n = Math.abs(Number(tok.replace(/[$,%]/g, '')))
    if (!Number.isFinite(n)) continue
    const d = decimals(tok)
    const hit = [...allowed].some((a) => Math.abs(Math.round(a * 10 ** d) / 10 ** d - n) < 1e-9)
    if (!hit) return no(`the figure ${tok} did not come from the data`)
  }
  const known = (evidenceText + ' ' + ctx.question).toLowerCase()
  for (const sp of spelledNumbers(text)) {
    if (known.includes(sp.words)) continue // the words came from the data itself, such as "Two Tier Shelf"
    if (![...allowed].some((a) => Math.abs(a - sp.value) < 1e-9)) return no(`the figure "${sp.words}" did not come from the data`)
  }
  // Off topic: a long answer that shares almost no words with the question or the data is not an answer to this question.
  if (ctx.relevance !== false && stems(text).length >= 8 && support(text, evidenceText).ratio < OFF_TOPIC_BELOW) return no('the answer is not about the question')
  const lower = text.toLowerCase()
  for (const name of ctx.otherStores) if (name && lower.includes(name.toLowerCase())) return no('the answer mentions a store you cannot see')
  if (PII[0].re.test(text) && !ctx.session.admin) return no('the answer contains an email address')
  return supportRatio === undefined ? ok : { ok: true, support: supportRatio }
}

// ---------- claims beyond figures: item codes, and sentences that must be backed by the manual ----------
const CODE = /\b(?:[A-Z]{2,3}\d{3,9}|[A-Z]{1,5}-\d{2,9}|[A-Z]{1,4}\d{2,4}-[A-Z0-9]{1,6})\b/g
/** Item codes in a piece of text (ANA0001, TAN040). An answer may only name codes that are in the data or in the question. */
export const codesIn = (text: string): string[] => [...new Set(text.match(CODE) ?? [])]

const STOP = new Set('that this with from your have will they them then than when what which where there their these those into over under about after before because should would could must also only just very more most some such each other been being were does done make made take taken need needs using used'.split(' '))
/** Content words, reduced to their first five letters so "disarm", "disarming" and "disarmed" match. */
const stems = (t: string): string[] => (t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 5))

/** Share of the answer's content words found in the evidence text, and the sentences that fall below `min`. Sentences with fewer than 4 content words are not judged. */
export function support(answer: string, evidence: string, min = 0.5): { ratio: number; weak: string[] } {
  const known = new Set(stems(evidence))
  let words = 0, hits = 0
  const weak: string[] = []
  for (const sentence of answer.replace(/\[\d+\]/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)) {
    const st = stems(sentence)
    if (st.length < 4) continue
    const found = st.filter((w) => known.has(w)).length
    words += st.length; hits += found
    if (found / st.length < min) weak.push(sentence)
  }
  return { ratio: words ? hits / words : 1, weak }
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(textOf).join(' ') : v && typeof v === 'object' ? Object.values(v).map(textOf).join(' ') : '')

const OFF_TOPIC_BELOW = 0.08

/**
 * The text the person reads: plain words. Markdown marks, code fences, stray tags and filler openers or sign-offs are removed; nothing is added and no
 * figure is touched (the figures were checked on the original). Runs only on an answer that has already passed checkOutput.
 */
export function cleanAnswer(text: string): string {
  let t = text.normalize('NFKC').replace(/<think>[\s\S]*?<\/think>/gi, '')
  t = t.replace(/```[a-z]*\n?/gi, '').replace(/<[^>\n]{1,40}>/g, '')
  t = t.replace(/^[ 	]{0,3}#{1,6}[ 	]+/gm, '').replace(/^[ 	]*>[ 	]?/gm, '').replace(/(\*\*|__|`)/g, '')
  t = t.replace(/^\s*[*•]\s+/gm, '- ')
  t = t.replace(/^\s*(sure|certainly|of course|absolutely|great question)\s*[!,.:-]+\s*/i, '')
  t = t.replace(/\s*(?:let me know|feel free to|i hope this helps|hope this helps|is there anything else)[^.!?\n]*[.!?]?\s*$/i, '')
  // A raw timestamp is not wording for a person. How old the data is shows under the answer, and only when it is old.
  t = t.replace(/\s*Data as (?:of|at) \d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?\.?/gi, '')
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  // Amounts read the same everywhere: $33,440 and $1,250.50. Only the layout of a figure changes (the figures were checked before this and are not altered).
  t = t.replace(/\$(\d{4,})(?:\.(\d{1,2}))?(?![\d,])/g, (_m, whole: string, cents?: string) => `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cents === undefined ? '' : `.${cents.padEnd(2, '0')}`}`)
  return t || text.trim()
}

export const SAFE_FALLBACK ='I could not confirm those figures against the data, so here is the data itself instead.'
