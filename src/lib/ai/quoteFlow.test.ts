import { describe, expect, it } from 'vitest'
import defaultSettings from '../../data/settings.json'
import { documentRow } from '../quoteSave'
import type { Settings } from '../quote'
import { answerFlow, startFlow, startIntent, summary, type Flow, type QuoteContext } from './quoteFlow'

const store = { name: 'Artarmon', address: '1 St', suburb: 'Artarmon NSW', phone: '02 9000 0000', code: 'ART', email: 'art@x.test' }
const ctx: QuoteContext = {
  stores: [store], settings: () => ({ ...(defaultSettings as Settings), legalName: 'X Pty Ltd', abn: '1' }),
  items: [
    { code: 'ANA01093', description: 'HUSH TUMBLER WHT', price: 15.95, status: 'ACTIVE', barcode: '9325039010938' },
    { code: 'ANA01096', description: 'HUSH ROLL CANISTER WHT', price: 19.95, status: 'ACTIVE' },
    { code: 'ZED1', description: 'No price thing', price: null, status: 'ACTIVE' },
  ],
}
const talk = (flow: Flow, ...inputs: string[]) => inputs.reduce((r, i) => answerFlow(r.flow, i, ctx), { flow, say: '' } as ReturnType<typeof answerFlow>)
const begin = () => startFlow('Quote', ctx).flow

describe('knowing when someone wants to make one', () => {
  it('starts on a request to make a quote or customer order', () => {
    for (const q of ['I want to make a quote', 'new quote', 'Create a customer order', 'can you start a quote for a customer', 'quote', 'I need a new customer order please']) expect(startIntent(q), q).not.toBeNull()
    expect(startIntent('Create a customer order')).toEqual({ docType: 'Customer Order' })
    expect(startIntent('make a quote')).toEqual({ docType: 'Quote' })
  })
  it('leaves questions about saved ones to George', () => {
    for (const q of ['How do I make a quote?', 'show my quotes', 'What is the status of quote 1001', 'Which invoices are overdue?', 'Give me a summary of our quotes and invoices', 'I need to check a quote', 'delete the quote', 'customer orders to order', 'what were our sales']) expect(startIntent(q), q).toBeNull()
  })
})

describe('the conversation', () => {
  it('asks name, phone, email, address, then items, and shows a review with totals from the price list', () => {
    let r = startFlow('Quote', ctx)
    expect(r.say).toContain('customer’s name'); expect(r.flow.quote.storeName).toBe('Artarmon')
    r = talk(r.flow, 'Mia Chen'); expect(r.say).toContain('phone')
    r = talk(r.flow, '0400 000 000'); expect(r.say).toContain('email')
    r = talk(r.flow, 'Mia@Example.com'); expect(r.say).toContain('address')
    r = talk(r.flow, 'skip'); expect(r.say).toContain('Which item')
    r = talk(r.flow, 'ANA01093'); expect(r.say).toContain('How many')
    r = talk(r.flow, '2'); expect(r.say).toContain('Another item')
    r = talk(r.flow, 'canister'); expect(r.options?.map((o) => o.value)).toEqual(['ANA01096'])
    r = talk(r.flow, 'ANA01096', '1', 'done')
    expect(r.review).toBe(true); expect(r.flow.step).toBe('review')
    const c = summary(r.flow, ctx)
    expect(c.problems).toEqual([]); expect(c.totalCents).toBe(2 * 1595 + 1995); expect(c.gstCents).toBe(Math.round((2 * 1595 + 1995) / 11))
    expect(r.flow.quote.customer).toMatchObject({ name: 'Mia Chen', phone: '0400 000 000', email: 'mia@example.com', address: '' })
  })
  const ready = () => talk(begin(), 'Mia', '0400000000', 'm@x.test', '12 High St', 'ANA01093', '1', 'done')
  it('does not accept a bad phone, email, quantity or amount', () => {
    let r = talk(begin(), 'Mia', '123'); expect(r.flow.step).toBe('phone')
    r = talk(r.flow, '0400000000', 'not-an-email'); expect(r.flow.step).toBe('email')
    r = talk(r.flow, 'm@x.test', 'skip', 'ANA01093', 'lots'); expect(r.flow.step).toBe('qty')
    r = talk(ready().flow, 'delivery', 'about fifty'); expect(r.flow.step).toBe('delivery')
    r = talk(r.flow, '$55'); expect(summary(r.flow, ctx).deliveryCents).toBe(5500); expect(r.review).toBe(true)
  })
  it('at review: add an item, add the same one again, remove a line, change a detail', () => {
    let r = talk(ready().flow, 'add item', 'ANA01093', '3', 'done')
    expect(summary(r.flow, ctx).lines).toHaveLength(1); expect(summary(r.flow, ctx).lines[0].qty).toBe(4)
    r = talk(r.flow, 'change phone', '0411111111'); expect(r.review).toBe(true); expect(r.flow.quote.customer.phone).toBe('0411111111')
    r = talk(r.flow, 'add item', '9325039010938', '1', 'done', 'remove 1')
    expect(r.say).toContain('Removed'); expect(summary(r.flow, ctx).lines).toHaveLength(0); expect(summary(r.flow, ctx).problems).toContain('Add at least one item')
  })
  it('an item with no price blocks saving until it is removed, and never gets an invented price', () => {
    const r = talk(begin(), 'Mia', '0400000000', 'm@x.test', 'skip', 'ZED1', '1', 'done')
    expect(summary(r.flow, ctx).problems).toContain('Fix the red item checks'); expect(summary(r.flow, ctx).totalCents).toBe(0)
  })
  it('cancel stops at any step and nothing is kept', () => {
    for (const steps of [[], ['Mia'], ['Mia', '0400000000', 'm@x.test', 'skip', 'ANA01093']]) { const r = talk(begin(), ...steps, 'cancel'); expect(r.flow.step).toBe('cancelled'); expect(r.say).toContain('Nothing was saved') }
  })
  it('asks the type and the store when they are not known', () => {
    const two = { ...ctx, stores: [store, { ...store, name: 'Bondi', code: 'BON' }] }
    let r = startFlow(null, two); expect(r.options?.map((o) => o.value)).toEqual(['Quote', 'Customer Order'])
    r = answerFlow(r.flow, 'Customer order', two); expect(r.say).toContain('Which store')
    r = answerFlow(r.flow, 'bon', two); expect(r.flow.quote).toMatchObject({ storeName: 'Bondi', docType: 'Customer Order' })
    expect(startFlow('Quote', { ...ctx, stores: [] }).flow.step).toBe('cancelled')
  })
  it('saves the same shape the Quote screen saves', () => {
    const r = ready()
    const flow = { ...r.flow, quote: { ...r.flow.quote, number: '1005' } }
    const row = documentRow(flow.quote, summary(flow, ctx), '1005', 'store-id', 'sam@x.test')
    expect(row).toMatchObject({ store_id: 'store-id', doc_type: 'Quote', doc_number: 'Q-ART-1005', customer_name: 'Mia', customer_email: 'm@x.test', total_cents: 1595, due_date: null, created_by: 'sam@x.test' })
    expect(row.payload.lines[0]).toMatchObject({ code: 'ANA01093', qty: '1' })
  })
})
