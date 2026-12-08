// Making a quote or a customer order by chatting with George. Plain code asks one thing at a time and fills the same form the Quote screen fills (QuoteInput, saved
// as the document's JSON payload). No model is involved at any step, so a customer's name, phone, email and address never leave the app for a model, prices come only
// from the price list, and nothing is saved until the person taps Save on the review card.
import { findByScan, indexBarcodes, indexItems, searchItems } from '../items'
import { MAX_LINES, compute, emptyLine, emptyQuote, money, type DocType, type Item, type QuoteInput, type Settings, type Store } from '../quote'
import { dayOf, offerOn, priceOn } from '../offers'

export type Step = 'type' | 'store' | 'name' | 'phone' | 'email' | 'address' | 'item' | 'pick' | 'qty' | 'delivery' | 'install' | 'review' | 'cancelled'

export interface QuoteContext { items: Item[]; stores: Store[]; settings: (storeName: string) => Settings }
export interface Option { label: string; value: string }
export interface Flow {
  step: Step
  quote: QuoteInput
  /** Items offered to choose from (step 'pick'), or the item waiting for its quantity (step 'qty'). */
  choices: Item[]
  /** Set while changing one detail from the review card: go back to review afterwards. */
  returning: boolean
}
export interface Reply { flow: Flow; say: string; options?: Option[]; review?: boolean }

const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/
const CANCEL = /^\s*(cancel|stop|quit|exit|never ?mind|forget it|start over)\s*[.!]*\s*$/i
const SKIP = /^\s*(skip|no|none|nope|n\/a|not needed|-)\s*[.!]*\s*$/i
const DONE = /^\s*(done|finished?|that'?s (all|it)|no more|next|nothing else)\s*[.!]*\s*$/i

/** A request to start a document ("I want to make a quote", "new customer order"). Questions about existing ones are left for George to answer. */
export function startIntent(text: string): { docType: DocType | null } | null {
  const t = text.trim()
  if (t.length > 120 || /\d/.test(t)) return null
  if (/^\s*(how|what|where|when|why|which|who|is|are|did|does|has|have|show|find|list|open)\b/i.test(t)) return null
  if (/\b(status|overdue|summary|expired|unpaid|search|look ?up|check|delete|cancel|void|pay(ment)?)\b/i.test(t)) return null
  const noun = /\b(quote|quotation|customer order)\b/i.exec(t)
  if (!noun) return null
  const verb = /\b(make|create|new|start|raise|write|prepare|do|build|need|want|add|set ?up)\b/i.test(t) || /^\s*(a\s+)?(new\s+)?(quote|quotation|customer order)\s*[.!]*$/i.test(t)
  if (!verb) return null
  return { docType: /customer order/i.test(noun[0]) ? 'Customer Order' : 'Quote' }
}

const noun = (t: DocType) => (t === 'Customer Order' ? 'customer order' : 'quote')
const QUESTION: Record<'name' | 'phone' | 'email' | 'address' | 'item' | 'delivery' | 'install', string> = {
  name: 'What is the customer’s name?',
  phone: 'Their phone number?',
  email: 'Their email address?',
  address: 'Their address? Type it, or say skip.',
  item: 'Which item? Type its code, barcode or name.',
  delivery: 'Any delivery fee, including GST? Type an amount, or say skip.',
  install: 'Any installation fee, including GST? Type an amount, or say skip.',
}
const skippable: Option[] = [{ label: 'Skip', value: 'skip' }]

export function startFlow(docType: DocType | null, ctx: QuoteContext, storeName?: string): Reply {
  const quote = emptyQuote()
  if (docType) quote.docType = docType
  const flow: Flow = { step: 'type', quote, choices: [], returning: false }
  if (!ctx.stores.length) return { flow: { ...flow, step: 'cancelled' }, say: 'I cannot find a store you can write documents for. Ask your admin to check your access.' }
  const only = ctx.stores.length === 1 ? ctx.stores[0].name : ctx.stores.find((s) => s.name === storeName)?.name
  if (only) quote.storeName = only
  const intro = `I will ask a few things, then show it to you to check. Nothing is saved until you tap Save, and you can say cancel at any time.`
  if (!docType) return { flow, say: `${intro} Is this a quote or a customer order?`, options: [{ label: 'Quote', value: 'Quote' }, { label: 'Customer order', value: 'Customer Order' }] }
  return advance(flow, ctx, `New ${noun(docType)}. ${intro}`)
}

/** The next thing that is still missing, in order. Reaching the end shows the review. */
function advance(flow: Flow, ctx: QuoteContext, lead = ''): Reply {
  const q = flow.quote, say = (s: string) => (lead ? `${lead} ${s}` : s)
  const to = (step: Step, text: string, options?: Option[]): Reply => ({ flow: { ...flow, step }, say: say(text), ...(options ? { options } : {}) })
  if (!q.storeName) return to('store', ctx.stores.length > 12 ? 'Which store is it for? Pick one, or type its name.' : 'Which store is it for?', ctx.stores.slice(0, 12).map((s) => ({ label: s.name, value: s.name })))
  if (!q.customer.name) return to('name', QUESTION.name)
  if (!q.customer.phone) return to('phone', QUESTION.phone)
  if (!q.customer.email) return to('email', QUESTION.email)
  if (flow.step === 'email') return to('address', QUESTION.address, skippable)
  if (!q.lines.some((l) => l.code)) return to('item', QUESTION.item)
  return review(flow, ctx, lead)
}

export function summary(flow: Flow, ctx: QuoteContext) {
  const index = indexItems(ctx.items)
  return compute(flow.quote, index, ctx.stores, ctx.settings(flow.quote.storeName), ctx.items.length)
}

function review(flow: Flow, ctx: QuoteContext, lead = ''): Reply {
  const c = summary(flow, ctx)
  const next: Flow = { ...flow, step: 'review', choices: [], returning: false }
  const text = c.problems.length ? `Before this can be saved: ${c.problems.join('. ')}.` : `Here is the ${noun(flow.quote.docType)}, ${money(c.totalCents)} including GST. Check it, then tap Save.`
  return { flow: next, say: lead ? `${lead} ${text}` : text, review: true, options: [
    { label: 'Add an item', value: 'add item' }, { label: 'Delivery fee', value: 'delivery' }, { label: 'Installation fee', value: 'installation' }, { label: 'Cancel', value: 'cancel' }] }
}

const money2 = (v: string): string | null => {
  const t = v.replace(/[$,\s]/g, '')
  return /^\d{1,6}(\.\d{1,2})?$/.test(t) ? t : null
}

function addLine(q: QuoteInput, item: Item, qty: number): QuoteInput | null {
  const at = q.lines.findIndex((l) => l.code === item.code && !l.ownDescription && !l.ownPrice)
  if (at >= 0) return { ...q, lines: q.lines.map((l, i) => (i === at ? { ...l, qty: String((Number(l.qty) || 1) + qty) } : l)) }
  const free = q.lines.findIndex((l) => !l.code && !l.ownDescription)
  if (free < 0) return null
  return { ...q, lines: q.lines.map((l, i) => (i === free ? { ...emptyLine(), code: item.code, qty: String(qty) } : l)) }
}

const itemLabel = (i: Item) => {
  const p = priceOn(i, dayOf())
  return `${i.code} ${i.description}${p ? `, $${p.toFixed(2)}` : ''}${offerOn(i.offers, dayOf()) ? ' on offer' : ''}`
}

/** One thing the person typed or tapped. */
export function answerFlow(flow: Flow, input: string, ctx: QuoteContext): Reply {
  const text = input.trim()
  const q = flow.quote
  const stay = (say: string, options?: Option[]): Reply => ({ flow, say, ...(options ? { options } : {}), ...(flow.step === 'review' ? { review: true } : {}) })
  if (CANCEL.test(text)) return { flow: { ...flow, step: 'cancelled' }, say: `Cancelled. Nothing was saved.` }
  const set = (patch: Partial<QuoteInput['customer']>): Flow => ({ ...flow, quote: { ...q, customer: { ...q.customer, ...patch } } })
  const onward = (f: Flow) => (f.returning ? review(f, ctx) : advance(f, ctx))

  switch (flow.step) {
    case 'type': {
      const docType: DocType | null = /order/i.test(text) ? 'Customer Order' : /quot/i.test(text) ? 'Quote' : null
      return docType ? advance({ ...flow, quote: { ...q, docType } }, ctx) : stay('Say quote or customer order.', [{ label: 'Quote', value: 'Quote' }, { label: 'Customer order', value: 'Customer Order' }])
    }
    case 'store': {
      const found = ctx.stores.filter((s) => s.name.toLowerCase().includes(text.toLowerCase()))
      const store = ctx.stores.find((s) => s.name.toLowerCase() === text.toLowerCase()) ?? (found.length === 1 ? found[0] : undefined)
      return store ? advance({ ...flow, quote: { ...q, storeName: store.name } }, ctx) : stay('I do not know that store. Pick one.', (found.length ? found : ctx.stores).slice(0, 12).map((s) => ({ label: s.name, value: s.name })))
    }
    case 'name':
      return text.length >= 2 && text.length <= 80 ? onward(set({ name: text })) : stay('Type the customer’s name.')
    case 'phone':
      return (text.replace(/\D/g, '').length >= 8 && /^[+\d()\s-]{8,20}$/.test(text)) ? onward(set({ phone: text })) : stay('That does not look like a phone number. Type it with at least 8 digits.')
    case 'email':
      return EMAIL.test(text) ? onward(set({ email: text.toLowerCase() })) : stay('That email address is not complete. For example name@example.com.')
    case 'address': {
      const f = SKIP.test(text) ? flow : set({ address: text.slice(0, 160) })
      return f.returning ? review(f, ctx) : advance({ ...f, step: 'address' }, ctx)
    }
    case 'item': {
      if (DONE.test(text)) return q.lines.some((l) => l.code) ? review(flow, ctx) : stay('Add at least one item first.')
      const exact = findByScan(text, indexItems(ctx.items), indexBarcodes(ctx.items))
      if (exact) return { flow: { ...flow, step: 'qty', choices: [exact] }, say: `${itemLabel(exact)}. How many?`, options: [1, 2, 3, 4, 6].map((n) => ({ label: String(n), value: String(n) })) }
      const found = searchItems(ctx.items, text, 6)
      if (!found.length) return stay('I cannot find that in the price list. Try the code, the barcode or fewer words.')
      return { flow: { ...flow, step: 'pick', choices: found }, say: 'Which one?', options: found.map((i) => ({ label: itemLabel(i), value: i.code })) }
    }
    case 'pick': {
      const n = /^\d$/.test(text) ? flow.choices[Number(text) - 1] : undefined
      const picked = n ?? flow.choices.find((i) => i.code.toLowerCase() === text.toLowerCase())
      if (picked) return { flow: { ...flow, step: 'qty', choices: [picked] }, say: `${itemLabel(picked)}. How many?`, options: [1, 2, 3, 4, 6].map((x) => ({ label: String(x), value: String(x) })) }
      return answerFlow({ ...flow, step: 'item', choices: [] }, text, ctx) // typed something else: search again
    }
    case 'qty': {
      const n = /^\d{1,3}$/.test(text) ? Number(text) : NaN
      if (!(n >= 1)) return stay('How many? Type a whole number from 1 to 999.')
      const next = addLine(q, flow.choices[0], n)
      if (!next) return review({ ...flow, step: 'review' }, ctx, `All ${MAX_LINES} lines are in use.`)
      return { flow: { ...flow, quote: next, step: 'item', choices: [] }, say: `Added ${n} × ${flow.choices[0].description}. Another item? Type it, or say done.`, options: [{ label: 'Done', value: 'done' }] }
    }
    case 'delivery':
    case 'install': {
      const amount = SKIP.test(text) ? '' : money2(text)
      if (amount === null) return stay('Type an amount such as 55 or 120.50, or say skip.', skippable)
      return review({ ...flow, quote: { ...q, ...(flow.step === 'delivery' ? { deliveryFee: amount } : { installFee: amount }) } }, ctx)
    }
    case 'review': {
      if (/^\s*add( an?)?( item)?\b/i.test(text)) return { flow: { ...flow, step: 'item' }, say: QUESTION.item }
      const remove = /^\s*remove\s+(?:line\s+)?(\d{1,2})\s*$/i.exec(text)
      if (remove) {
        const used = summary(flow, ctx).lines
        const line = used[Number(remove[1]) - 1]
        if (!line) return stay(`There is no line ${remove[1]}.`)
        const lines = q.lines.filter((_, i) => i !== line.index).concat(emptyLine())
        return review({ ...flow, quote: { ...q, lines } }, ctx, `Removed ${line.description}.`)
      }
      if (/\bdelivery\b/i.test(text)) return { flow: { ...flow, step: 'delivery' }, say: QUESTION.delivery, options: skippable }
      if (/\binstall(ation)?\b/i.test(text)) return { flow: { ...flow, step: 'install' }, say: QUESTION.install, options: skippable }
      const change = /\b(name|phone|email|address)\b/i.exec(text)
      if (change) { const step = change[1].toLowerCase() as 'name' | 'phone' | 'email' | 'address'; return { flow: { ...flow, step, returning: true }, say: QUESTION[step], ...(step === 'address' ? { options: skippable } : {}) } }
      return stay('Tap Save when it is right. Or say: add item, remove 1, delivery, installation, or change name, phone, email or address.')
    }
    default:
      return stay('This one is finished. Say new quote to start another.')
  }
}
