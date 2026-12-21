// Follow-ups made whole from what the chat already holds, and the limits a follow-up adds or takes away. Pure: no model, no database.
import { describe, expect, it } from 'vitest'
import { carry } from './carry'
import type { CarryContext } from './carry'
import { extractConstraints, foldConstraints, typedPlan } from './constraints'
import { keywordRoute } from './router'
import { resolveReference } from './reference'
import { expandShorthand } from './lingo'
import { unclearFor, WHICH_ORDER } from './clarify'
import type { WorkingState } from './workingState'

const NOW = Date.parse('2026-10-21T02:00:00Z')
const state = (p?: WorkingState['p'], c: Partial<WorkingState['c']> = {}): WorkingState => ({ v: 1, c: { ...extractConstraints(''), ...c }, ...(p ? { p } : {}), at: new Date(NOW).toISOString() })
const ctx = (o: Partial<CarryContext>): CarryContext => ({ history: [], storeNames: [], now: NOW, ...o })
const follow = () => true

describe('carry: a follow-up made into a whole question', () => {
  it('reuses the quote this chat just looked up', () => {
    const c = ctx({ state: state({ tool: 'get_quote', args: { doc_number: '1042' } }), history: ["what's the status of quote 1042?"] })
    expect(carry('has the customer paid anything on it?', c)).toMatchObject({ text: 'what is the status of quote 1042' })
    expect(carry('is there enough stock to fill it?', c)).toMatchObject({ text: 'is there enough stock for quote 1042' })
    expect(carry('what about quote 2001', c)).toBeNull() // names its own number
  })
  it('reuses the vendor this chat used, and re-asks the last question for another vendor', () => {
    const c = ctx({ state: state({ tool: 'promo_buys', args: { vendor_no: 'ELFV01' } }), history: ['any promo buys worth making?'] })
    expect(carry('which items does that supplier give us?', c)).toMatchObject({ text: 'which items does supplier ELFV01 give us?' })
    expect(carry('what about for supplier V100', ctx({ history: ['any promo buys worth making?'] }))).toMatchObject({ text: 'any promo buys worth making for vendor V100' })
  })
  it('a bare vendor number answers George\'s question about which vendor', () => {
    const c = ctx({ history: ['draft an order'], lastReply: 'I draft orders one supplier at a time. Give me its vendor number, for example “draft an order for vendor ELFV01”. Which supplier is it for?' })
    expect(carry('ELFV01', c)).toMatchObject({ text: 'draft an order for vendor ELFV01' })
    expect(carry('ELFV01', ctx({ history: ['draft an order'], lastReply: 'Here are your sales.' }))).toBeNull() // nobody asked
  })
  it('a budget after a vendor draft is that draft within the budget', () => {
    const c = ctx({ state: state({ tool: 'draft_order', args: { vendor_no: 'ELFV01' } }), history: ['ELFV01'] })
    expect(carry('keep it under $200', c)).toMatchObject({ text: 'draft an order for vendor ELFV01 within a budget of $200' })
    expect(carry('keep it under $200', ctx({ history: ['hi'] }))).toBeNull()
  })
  it('a time after a reminder request, and a change of time, make the same reminder at that time', () => {
    const asked = ctx({ history: ['remind me to check the ELF stock'], lastReply: 'What should I remind you about, and when?' })
    expect(carry('friday morning', asked)).toMatchObject({ text: 'remind me to check the ELF stock friday morning' })
    const drafted = ctx({ history: ['remind me to check the ELF stock', 'friday morning'], lastReply: 'I have drafted a reminder for Friday 23 Oct at 9:00 am: check the ELF stock. Tap Save to keep it.' })
    expect(carry('actually make it monday', drafted)).toMatchObject({ text: 'remind me to check the ELF stock monday' })
    expect(carry('what were sales last week', drafted)).toBeNull()
  })
  it('a store name alone re-asks the last question about that store, with the store swapped', () => {
    const c = ctx({ history: ['what stock does Bravo hold of ELF001?'], storeNames: ['Alpha Store', 'Bravo Store'] })
    expect(carry('and Alpha?', c)).toMatchObject({ text: 'what stock does Alpha Store hold of ELF001' })
    expect(carry('just Alpha', ctx({ history: ['how are the stores going?'], storeNames: ['Alpha Store', 'Bravo Store'] }))).toMatchObject({ text: 'how are the stores going' })
    expect(carry('and Charlie?', c)).toBeNull() // not a store this person sees
  })
  it('"which weeks were those sales in" is the weekly view of the range being discussed', () => {
    const c = ctx({ state: state(undefined, { items: [{ op: 'starts_with', value: 'ELF', implicit: true }], weeks: 8 }), history: ['ELF sales last 8 weeks please'] })
    expect(carry('which weeks were those sales in?', c)).toMatchObject({ text: 'weekly sales of items starting with ELF over the last 8 weeks' })
  })
  it('"say that again shorter" repeats George\'s own last reply, cut down, with no lookup', () => {
    const c = ctx({ lastReply: 'Sales of items with a code starting with ELF, 8 of 8 completed weeks: $2,400.00 net sales.\n- ELF001 Elfa shelf: $1,200.00\n- ELF002 Elfa basket: $800.00' })
    expect(carry('say that again shorter', c)).toEqual({ say: 'Sales of items with a code starting with ELF, 8 of 8 completed weeks: $2,400.00 net sales. 2 lines in all; ask for the list again to see them.', why: 'shorter' })
    expect(carry('repeat that', c)).toMatchObject({ say: c.lastReply })
    expect(carry('say that again shorter', ctx({}))).toBeNull()
  })
  it('changes nothing when there is nothing to carry', () => {
    for (const q of ['what were sales last week', 'ELF items with less than 3 weeks of cover', 'thanks']) expect(carry(q, ctx({ history: ['hi'] })), q).toBeNull()
  })
})

describe('limits a follow-up adds or takes away', () => {
  const start = ['ELF sales for 8 weeks', 'only those with fewer than 5 in stock', 'over 12 weeks instead']
  it('"not the ones on order" adds the exclusion and keeps the rest', () => {
    const c = foldConstraints([...start, 'not the ones on order'], follow)
    expect(c).toMatchObject({ weeks: 12, stock: { op: 'lt', n: 5 }, excludeOnOrder: true })
    expect(c.items[0]).toMatchObject({ op: 'starts_with', value: 'ELF' })
  })
  it('"drop the stock limit but keep leaving out what\'s on order" takes the stock limit away only', () => {
    const c = foldConstraints([...start, 'not the ones on order', "drop the stock limit but keep leaving out what's on order"], follow)
    expect(c.stock).toBeUndefined(); expect(c.excludeOnOrder).toBe(true); expect(c.weeks).toBe(12)
    expect(foldConstraints([...start, 'not the ones on order', 'include the ones on order'], follow).excludeOnOrder).toBe(false)
  })
  it('"which of those are on order" and "which of those are low" filter the range shown', () => {
    expect(foldConstraints(['stock levels for ELF products', 'which of those are on order?'], follow)).toMatchObject({ onOrderOnly: true })
    const low = foldConstraints(['ELF sales over 8 weeks', 'and which of those are low'], follow)
    expect(low.coverBelow).toBe(3); expect(typedPlan(low)?.tool).toBe('stock_by_items')
  })
  it('"just the ones under 3 weeks" after a cover question is cover below 3 weeks, not a 3-week period', () => {
    expect(typedPlan(foldConstraints(['how many weeks of cover do the ELF items have', 'just the ones under 3 weeks'], follow))).toEqual({ tool: 'stock_by_items', args: { prefix: 'ELF', cover_below: 3 } })
    expect(extractConstraints('sales over 3 weeks').weeks).toBe(3)
  })
  it('named codes: their sales over a given period, or the stock of several at once', () => {
    expect(typedPlan(extractConstraints('XELF004 sales last twelve weeks'))).toEqual({ tool: 'stock_by_items', args: { codes: 'XELF004', weeks: 12 } })
    expect(typedPlan(extractConstraints('on hand for ELF001, ELF002 and ELF003 please'))).toEqual({ tool: 'stock_by_items', args: { codes: 'ELF001,ELF002,ELF003' } })
    expect(typedPlan(extractConstraints('how is ELF001 selling'))).toBeNull() // one code and no period: the item tools, as before
  })
  it('a lower-case word in front of "sales" is asked about, never guessed', () => {
    expect(extractConstraints(expandShorthand('elf sls 8 wk')).ambiguous).toEqual(['elf'])
    for (const q of ['total sales last week', 'store sales this week', 'net sales over 8 weeks', 'weekly sales']) expect(extractConstraints(q).ambiguous, q).toEqual([])
  })
})

describe('routing and wording', () => {
  it('sends reminders and item stock to the right agent', () => {
    expect(keywordRoute('remind me to check the ELF stock')).toBe('planner')
    expect(keywordRoute('how much of ELF001 is left')).toBe('orders')
    expect(keywordRoute('how much X1 do I have')).toBe('orders')
  })
  it('"the XELF one" is the one item shown whose code starts with XELF', () => {
    expect(resolveReference('how long will the XELF one last?', ['XELF004', 'ABC001', 'ELF001'])).toEqual({ text: 'how long will XELF004 last?', code: 'XELF004' })
    expect(resolveReference('how long will the ELF one last?', ['ELF001', 'ELF003'])).toEqual({ ask: 'Which one do you mean: ELF001, ELF003? Say its code.' })
  })
  it('spoken and misspelt words', () => {
    expect(expandShorthand('E L F, how many units in the last eight weeks')).toBe('ELF, how many units in the last eight weeks')
    expect(expandShorthand('any on po')).toBe('any on order')
    expect(expandShorthand('elf sles last 8 wks pls')).toBe('elf sales last 8 weeks please')
  })
  it('an order with no item and no supplier asks for one', () => {
    for (const q of ['put 6 on order', 'order the usual']) expect(unclearFor(q, false), q).toBe(WHICH_ORDER)
  })
})
