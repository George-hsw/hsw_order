// A short follow-up made into a whole question by CODE, from what this chat already holds: the last lookup and its arguments (the stored working state), the last
// question asked, and George's last reply. It only ever fills in a document number, a vendor number, a store name, a time or a range that this chat itself already
// used; it never invents one, never widens access (the store a question is about is still decided by the session), and with nothing to carry it changes nothing.
// Pure: no model, no database.
import { parseWhen } from './when.ts'
import type { WorkingState } from './workingState.ts'

export interface CarryContext {
  state?: WorkingState
  /** The person's earlier questions in this chat, oldest first. */
  history: string[]
  /** George's last reply in this chat, as it was shown. */
  lastReply?: string
  /** Names of the stores this person may see (a follow-up that is only a store name re-asks the last question about it). */
  storeNames: string[]
  now: number
}
export type Carried = { text: string; why: string } | { say: string; why: string } | null

const QUOTE_TOOLS = ['get_quote', 'check_quote_stock']
const VENDOR_CODE = /^[A-Za-z]{0,6}\d{1,6}[A-Za-z]?$/
const strip = (q: string) => q.trim().replace(/[?.!\s]+$/, '')

/** The range the chat is on, in words a rule reads: "items starting with ELF", "items with shelf in the description". */
function rangeWords(state?: WorkingState): string | null {
  const f = state?.c.items[0]
  if (!f) return null
  return f.op === 'starts_with' ? `items starting with ${f.value.toUpperCase()}` : `items with ${f.value} in the description`
}

export function carry(message: string, ctx: CarryContext): Carried {
  const q = message.trim()
  const last = ctx.history.length ? ctx.history[ctx.history.length - 1] : undefined
  const p = ctx.state?.p

  // "say that again", "shorter please": George's own last reply, again or cut to its first sentence. No lookup, and nothing new is said.
  if (ctx.lastReply && /^\W*(?:(?:can you |could you |please )?(?:say|put|give)\s+(?:that|it)\s+(?:again\s*)?(?:shorter|more briefly|in short|briefly|simpler)?|repeat(?: that)?|shorter(?: please)?|(?:in )?short version|tl;?dr|sum (?:it|that) up)\W*$/i.test(q)) {
    const shorter = /\b(?:shorter|briefly|brief|short|simpler|tl;?dr|sum)\b/i.test(q)
    if (!shorter) return { say: ctx.lastReply, why: 'repeat' }
    const first = ctx.lastReply.split('\n')[0].trim()
    const sentence = first.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? first
    const lines = ctx.lastReply.split('\n').filter((l) => /^\s*-\s/.test(l)).length
    return { say: lines ? `${sentence.replace(/:$/, '.')} ${lines === 1 ? 'One line' : `${lines} lines`} in all; ask for the list again to see ${lines === 1 ? 'it' : 'them'}.` : sentence, why: 'shorter' }
  }

  // A bare vendor number right after George asked which vendor: the request it answers, with the number in it.
  const bareVendor = q.match(/^\s*(?:(?:it'?s|for|vendor|supplier)\s+)?([A-Za-z]{0,6}\d{1,6}[A-Za-z]?)\s*[.!]?\s*$/i)
  if (bareVendor && VENDOR_CODE.test(bareVendor[1]) && ctx.lastReply && /\b(?:vendor|supplier)\b[^.?]*\b(?:number|which)\b|\bwhich (?:vendor|supplier)\b|\bneed its number\b/i.test(ctx.lastReply) && last) {
    const v = bareVendor[1].toUpperCase()
    if (/\b(?:draft|order)\b/i.test(last)) return { text: `draft an order for vendor ${v}`, why: 'vendor for a draft' }
    return { text: `${strip(last)} for supplier ${v}`, why: 'vendor answered' }
  }

  // A money limit on the draft just asked for ("keep it under $200"): the same vendor's draft, made within that budget.
  const budget = q.match(/^\W*(?:(?:ok(?:ay)?|and|but|actually|just)[,\s]+)*(?:keep (?:it|that|the order)|make (?:it|that)|(?:only|just) spend|no more than|under|within|max(?:imum)?|budget(?: of)?)\b[^$\d]{0,20}\$\s?(\d[\d,]*(?:\.\d{1,2})?)/i)
  const draftVendor = p && (p.tool === 'draft_order' || p.tool === 'reorder_for_items') && typeof p.args.vendor_no === 'string' ? p.args.vendor_no : undefined
  if (budget && draftVendor) return { text: `draft an order for vendor ${draftVendor} within a budget of $${budget[1]}`, why: 'budget for the draft' }

  // A reminder's time given (or changed) after the reminder was asked for: the same reminder, at that time.
  const reminder = [...ctx.history].reverse().find((h) => /\bremind me\b|\b(?:set|add|create|make)\s+(?:me\s+)?(?:a\s+|an\s+)?reminder\b/i.test(h))
  if (reminder && !/\bremind\b/i.test(q)) {
    const when = q.replace(/^\W*(?:(?:no|ok(?:ay)?|actually|sorry|oh|and|but)[,.]?\s+)*(?:(?:make|change|move|set|put)\s+(?:it|that)\s+(?:to|for|on|at)?\s*|(?:can you\s+)?(?:do|make)\s+(?:it|that)\s+)?/i, '').replace(/\s+instead\b/i, '').replace(/[?.!\s]+$/, '').trim()
    const lastWasReminder = last !== undefined && (last === reminder || parseWhen(last, ctx.now).due !== null) && /\bremind|\bwhen\b/i.test(ctx.lastReply ?? '')
    if (when && when.split(/\s+/).length <= 6 && lastWasReminder && parseWhen(`remind me ${when}`, ctx.now).due !== null) {
      const base = reminder.replace(/\s+(?:on|at|by|this|next|tomorrow|today|tonight)\b.*$/i, '').replace(/[?.!\s]+$/, '')
      return { text: `${base} ${when}`, why: 'reminder time' }
    }
  }

  // "has the customer paid anything on it?", "is there enough stock to fill it?": the quote or invoice this chat just looked up, by its number.
  const doc = p && QUOTE_TOOLS.includes(p.tool) && (typeof p.args.doc_number === 'string' || typeof p.args.doc_number === 'number') ? String(p.args.doc_number) : undefined
  if (doc && !/\b\d{3,}\b/.test(q) && /\b(?:it|that|this|the (?:quote|invoice|order|customer|document))\b/i.test(q)) {
    if (/\b(?:enough|stock|fill|cover|supply|in stock|available)\b/i.test(q)) return { text: `is there enough stock for quote ${doc}`, why: 'quote stock' }
    if (/\b(?:paid|pay|owing|owe|balance|deposit|status|due|expire|expir\w*|total|customer|reference|items?)\b/i.test(q)) return { text: `what is the status of quote ${doc}`, why: 'quote again' }
  }

  // "that supplier", "the same vendor": the vendor this chat last used.
  const vendor = ctx.state?.c.vendor ?? (p && typeof p.args.vendor_no === 'string' ? p.args.vendor_no : undefined)
  if (vendor && /\b(?:that|this|the same|the|those)\s+(?:supplier|vendor)\b/i.test(q) && !/\b(?:supplier|vendor)\s+[A-Za-z]{0,6}\d/i.test(q)) return { text: q.replace(/\b(?:that|this|the same|the|those)\s+(supplier|vendor)\b/i, `$1 ${vendor}`), why: 'same vendor' }

  // "what about for supplier ELFV01", "and vendor V100?": the last question again, for that vendor.
  const forVendor = q.match(/^\W*(?:and|what about|how about|now|ok(?:ay)?|same)\b[^.?]*?\b(?:supplier|vendor)\s+([A-Za-z]{0,6}\d{1,6}[A-Za-z]?)\W*$/i)
  if (forVendor && last) return { text: `${strip(last).replace(/\b(?:for|from)\s+(?:supplier|vendor)\s+\S+/i, '')} for vendor ${forVendor[1].toUpperCase()}`, why: 'other vendor' }

  // "just Alpha", "and Bravo?": the last question again, about that store (the session has already been pointed at it; access is checked there, not here).
  const words = q.replace(/[?.!,]/g, ' ').replace(/\b(?:and|just|only|now|what about|how about|for|the|then|ok(?:ay)?|same for|store|shop)\b/gi, ' ').trim()
  const store = words && ctx.storeNames.find((n) => { const first = n.split(/\s+/)[0]; return new RegExp(`^(?:${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})$`, 'i').test(words) })
  if (store && last) {
    let before = strip(last)
    for (const n of ctx.storeNames) before = before.replace(new RegExp(`\\b(?:${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${n.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'gi'), store)
    return { text: before, why: 'same question, another store' }
  }

  // "which weeks were those sales in?", "week by week": the sales of the range being discussed, a week at a time.
  const range = rangeWords(ctx.state)
  if (range && /\b(?:which|what)\s+weeks?\b|\bweek by week\b|\beach week\b|\bby week\b/i.test(q) && /\b(?:those|these|that|the|them)\b/i.test(q)) return { text: `weekly sales of ${range} over the last ${ctx.state?.c.weeks ?? 8} weeks`, why: 'weekly view of the range' }

  return null
}
