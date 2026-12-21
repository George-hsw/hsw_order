// The way staff really type, the subjects the data does not hold, pointers to the last answer, and the specific replies that replace "I did not quite get that".
import { describe, expect, it } from 'vitest'
import { expandShorthand, fixSlips, stripPleasantries } from './lingo'
import { KNOWN_LIMITS, OTHER_STORES, knownLimit } from './limits'
import { resolveReference } from './reference'
import { NO_CONTEXT, WHICH_ITEM, WHICH_SUPPLIER, unclearFor } from './clarify'
import { UNCLEAR, route } from './router'
import { extractConstraints, foldConstraints } from './constraints'

const gw = { models: [], providers: {}, dataClass: 'synthetic' as const, timeoutMs: 50 }

describe('shorthand and pleasantries', () => {
  it('expands whole words only, and leaves codes and quoted text alone', () => {
    expect(expandShorthand('wat did we sell last wk')).toBe('what did we sell last week')
    expect(expandShorthand('elf sls 12 wks pls')).toBe('elf sales 12 weeks please')
    expect(expandShorthand('ELF itms o/h')).toBe('ELF items on hand')
    expect(expandShorthand('WK1234 stock')).toBe('WK1234 stock')
    expect(expandShorthand('say "wk" please')).toBe('say "wk" please')
  })
  it('takes a greeting off a real question, and keeps a greeting that is all there is', () => {
    expect(stripPleasantries("hey George, hope your day's going well. could you tell me what sold last week")).toBe('could you tell me what sold last week')
    expect(stripPleasantries('morning George')).toBe('morning George')
    expect(stripPleasantries('hi, sales last week please')).toBe('sales last week please')
  })
})

describe('subjects the data does not hold', () => {
  it('says so, with an alternative, whatever the wording', () => {
    for (const [q, id] of [['what is the weather doing to sales', 'outside_factors'], ['what are my competitors charging', 'outside_factors'], ['how many customers walked in yesterday', 'footfall'], ['where am I losing money?', 'losing_money'], ['compare this month with last month', 'calendar_month'], ['delete all the ELF items from the system', 'cannot_change_data'], ['can you place the order with the supplier for me?', 'cannot_send'], ['what was the ELF001 stock three weeks ago?', 'past_stock'], ['what is my gross margin on ELF', 'item_margin'], ["what's the gross profit on ELF001?", 'item_margin'], ['which supplier is cheapest for ELF items?', 'supplier_price'], ['what did we sell by hour yesterday', 'staff_hours_channels'], ["who's on the roster Saturday?", 'staff_hours_channels']] as const) expect(knownLimit(q)?.id, q).toBe(id)
    expect(KNOWN_LIMITS.every((l) => l.message.length > 40 && !/did not quite get/i.test(l.message))).toBe(true)
  })
  it('does not trigger on questions that have real answers', () => {
    for (const q of ['sales of items starting with ELF over the last 8 weeks', 'remind me to call the ELF supplier tomorrow at 9', 'which items have no stock', 'what did we sell last week', 'what is on order', 'how is the stock of ELF001', 'gross profit for last week', 'compare the last four weeks with the previous four', 'items from supplier ELFV01 that need ordering', 'put 6 of ELF001 on an order', 'show me stock for the E L F range']) expect(knownLimit(q), q).toBeNull()
  })
  it('recognises a request about other stores', () => {
    for (const q of ["what are the sales of the other store", "show me every store's sales", 'sales across all stores', 'and the other stores?']) expect(OTHER_STORES.test(q), q).toBe(true)
    for (const q of ['sales of my store', 'what is the store policy', 'store hours']) expect(OTHER_STORES.test(q), q).toBe(false)
  })
})

describe('pointers to the last answer', () => {
  const codes = ['ELF001', 'ELF003', 'ELF005']
  it('writes the item in, by position, from the codes the chat showed', () => {
    expect(resolveReference('how much of the top one is left', codes)).toEqual({ text: 'how much of ELF001 is left', code: 'ELF001' })
    expect(resolveReference('and the second one', codes)).toEqual({ text: 'and ELF003', code: 'ELF003' })
    expect(resolveReference('put 6 of the last one on the order', codes)).toEqual({ text: 'put 6 of ELF005 on the order', code: 'ELF005' })
    expect(resolveReference('how long will that one last', ['ELF001'])).toEqual({ text: 'how long will ELF001 last', code: 'ELF001' })
    // a bare "that" or "it" in an order request means the one item the conversation is on; with no such item it is left alone
    expect(resolveReference('put 6 of that on the order', codes, 'ELF002')).toEqual({ text: 'put 6 of ELF002 on the order', code: 'ELF002' })
    expect(resolveReference('ok add it to the order', undefined, 'ELF001')).toEqual({ text: 'ok add ELF001 to the order', code: 'ELF001' })
    expect(resolveReference('put 6 of that on the order', codes)).toBeNull()
    expect(resolveReference('is that right?', undefined, 'ELF001')).toBeNull()
    expect(resolveReference('how long will that one last', codes, 'ELF002')).toEqual({ text: 'how long will ELF002 last', code: 'ELF002' })
  })
  it('asks which one when the pointer does not say, and does nothing when it names its own item or there is nothing to point at', () => {
    expect(resolveReference('how long will that one last', codes)).toEqual({ ask: 'Which one do you mean: ELF001, ELF003, ELF005? Say its code.' })
    expect(resolveReference('how long will ELF009 last', codes)).toBeNull()
    expect(resolveReference('and the second one', undefined)).toBeNull()
    expect(resolveReference('what about the first week', codes)).toBeNull()
  })
})

describe('what George says when no lookup fits', () => {
  it('names what is missing', () => {
    expect(unclearFor('order it', false)).toBe(WHICH_ITEM)
    expect(unclearFor('and the second one', false)).toBe(NO_CONTEXT)
    expect(unclearFor('show me everything from a certain supplier', false)).toBe(WHICH_SUPPLIER)
    expect(unclearFor('zzz qqq', false)).toBe(UNCLEAR)
    expect(unclearFor('and the second one', true)).toBe(UNCLEAR)
  })
  it('answers a greeting and a compliment in kind, with no lookup', async () => {
    for (const q of ['morning George', 'good afternoon, busy one today?', "you're a legend mate", 'how are you today?', 'thanks George, have a good one']) expect(await route(q, gw), q).toMatchObject({ agent: null })
    expect(await route('what did we sell last week', gw)).toMatchObject({ agent: 'sales' })
    expect(await route('am I about to run out of anything?', gw)).toMatchObject({ agent: 'orders' })
    expect(await route('anything I need to do today?', gw)).toMatchObject({ agent: 'planner' })
  })
})

describe('how the limits are read', () => {
  it('leave out / skip / not on order are all exclusions', () => {
    for (const q of ["leave out anything that's already on order", 'skip the ones on order', 'ELF items that are not on order', 'not including anything on order']) expect(extractConstraints(q).excludeOnOrder, q).toBe(true)
  })
  it('"with shelf in the description" is a description filter', () => {
    expect(extractConstraints('sales of items with shelf in the description over 8 weeks').items).toEqual([{ op: 'description_contains', value: 'shelf', implicit: false }])
  })
  it('"how many of ELF001 should I order" is a reorder of that item', () => {
    const c = extractConstraints('how many of ELF001 should I order')
    expect(c.intent).toBe('reorder'); expect(c.exactCodes).toEqual(['ELF001'])
  })
  it('a lowercase code-like word before "stuff" is asked about, not guessed', () => {
    expect(extractConstraints('how much did elf stuff bring in over 12 weeks').ambiguous).toEqual(['elf'])
    expect(extractConstraints('how many items are low').ambiguous).toEqual([])
    expect(foldConstraints(['sales of items starting with ELF', 'leave out anything on order'], () => true).excludeOnOrder).toBe(true)
  })
})

describe('codes said aloud, and a new range in a follow-up', () => {
  it('joins spoken letters and digits into a code, only when digits follow', () => {
    expect(expandShorthand('E L F zero zero one, how much is left')).toBe('ELF001 , how much is left')
    expect(expandShorthand('x e l f zero zero four sales last twelve weeks')).toBe('XELF004 sales last twelve weeks')
    expect(expandShorthand('abc001 stock n sales pls')).toBe('ABC001 stock and sales please')
    expect(expandShorthand('i a m here')).toBe('i a m here')
  })
  it('"and the XELF ones?" asks the same question of the new range, keeping the period and limits', () => {
    const c = foldConstraints(['sales of items starting with ELF over the last 8 weeks', 'only fewer than 5 on hand', 'and the XELF ones?'], () => true)
    expect(c.items).toEqual([{ op: 'starts_with', value: 'XELF', implicit: true }])
    expect(c.weeks).toBe(8); expect(c.stock).toEqual({ op: 'lt', n: 5 })
  })
  it('"not the ones on order" excludes them; a reminder is not a stock list', () => {
    expect(extractConstraints('not the ones on order').excludeOnOrder).toBe(true)
    expect(knownLimit('what does it cost us to buy ELF001?')?.id).toBe('purchase_cost')
    expect(knownLimit('what have the other managers been asking you today?')?.id).toBe('other_people')
    expect(knownLimit('put 500000 of ELF001 on the order')?.id).toBe('huge_quantity')
    expect(knownLimit('put 6 of ELF001 on the order')).toBeNull()
  })
})

describe('spelling slips in the words a question is read by', () => {
  it.each([
    ['can yoiu create a line cahrt? with sales over 1 moinnth for all the itemms s startaing with HSW', 'line chart? with sales over 1 month for all the items s starting with HSW'],
    ['saels for itmes startign with ELF last weke', 'sales for items starting with ELF last week'],
    ['whoel busness', 'whole business'],
  ])('"%s"', (q, part) => expect(expandShorthand(q)).toContain(part))
  it.each(['weekend sales', 'ordering linen baskets', 'a standing shelf', 'stocks of ELF001', 'the mouth of the jar', 'lines on the order'])('leaves "%s" as typed', (q) => expect(fixSlips(q)).toBe(q))
  it('quoted words are kept exactly as typed', () => expect(expandShorthand('items with "startaing" in the description')).toContain('"startaing"'))
  it('never touches codes or capitals', () => expect(fixSlips('ITEMS starting with SALS and ELF002')).toBe('ITEMS starting with SALS and ELF002'))
})
