// What George knows about the newer screens: labels waiting to print (price updates, own items), how-to answers said in fixed words,
// customer orders by supplier, and the customer reference on an invoice.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'
import { checkOutput } from './guards'
import { LABEL_HELP, QUOTE_HELP } from './help'
import { forModel } from './minimise'
import { rulePlan } from './plan'
import { keywordRoute } from './router'
import type { AgentRow, Session } from './types'

type Row = Record<string, unknown>
const A = 'store-a', B = 'store-b'
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: [A], storeId: A, admin: false }

/** A stand-in for supabase-js that really filters, so store scoping is exercised. */
function fakeDb(data: Record<string, Row[]>): Db {
  return {
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
        ilike: () => b,
        or: (expr: string) => { const n = expr.match(/doc_number\.eq\.([A-Za-z0-9-]+)/)?.[1] ?? ''; rows = rows.filter((r) => r.doc_number === n || String(r.doc_number).endsWith(`-${n}`)); return b },
        order: (k: string, o?: { ascending?: boolean }) => { const d = o?.ascending === false ? -1 : 1; rows.sort((x, y) => (x[k]! > y[k]! ? d : x[k]! < y[k]! ? -d : 0)); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
}

const doc = (id: string, store: string, type: string, number: string, lines: Row[], more: Row = {}): Row => ({ id, store_id: store, doc_type: type, doc_number: number, status: 'open', total_cents: 10000, due_date: null, created_at: '2026-12-10T01:00:00Z', fulfilment: type === 'Customer Order' ? 'to_order' : null, customer_name: 'Pat Smith', valid_until: '', lines, ...more })
const data: Record<string, Row[]> = {
  label_queue: [
    { store_id: A, item_code: 'X1', qty: 2, category: 'price', custom: false, added_at: '2026-12-15T02:00:00Z' },
    { store_id: A, item_code: 'X2', qty: 1, category: 'price', custom: false, added_at: '2026-12-14T02:00:00Z' },
    { store_id: A, item_code: 'OWN1', qty: 3, category: '', custom: true, added_at: '2026-12-13T02:00:00Z' },
    { store_id: A, item_code: 'X3', qty: 4, category: '', custom: false, added_at: '2026-12-12T02:00:00Z' },
    { store_id: B, item_code: 'SECRETB', qty: 77, category: 'price', custom: false, added_at: '2026-12-15T03:00:00Z' },
  ],
  documents: [
    doc('c1', A, 'Customer Order', 'ORD-ALP-2001', [{ code: 'X1', qty: '1' }]),               // X1: this store buys it from SUPA001
    doc('c2', A, 'Customer Order', 'ORD-ALP-2002', [{ code: 'X2', qty: '2' }]),               // X2: no store row, the item's own supplier SUPB002
    doc('c3', A, 'Customer Order', 'ORD-ALP-2003', [{ code: 'X3', qty: '1' }]),               // X3: the item says SUPA001 but this store buys it from SUPB002
    doc('i1', A, 'Tax Invoice', 'INV-ALP-2004', [], { customer_ref: 'PO 4471 kitchen' }),
    doc('b1', B, 'Customer Order', 'ORD-BRV-2001', [{ code: 'X1', qty: '9' }]),
  ],
  items: [{ code: 'X1', vendor_no: 'SUPZ009' }, { code: 'X2', vendor_no: 'SUPB002' }, { code: 'X3', vendor_no: 'SUPA001' }],
  store_stock: [{ store_id: A, item_code: 'X1', vendor_no: 'SUPA001' }, { store_id: A, item_code: 'X3', vendor_no: 'SUPB002' }, { store_id: B, item_code: 'X1', vendor_no: 'SUPB002' }],
  payments: [],
}
const tools = buildTools(fakeDb(data))
const run = async (name: string, args: Row = {}) => { const t = tools[name]; const r = await t.run({ ...args, store_id: A }, sess); const shown = forModel(r, t.def); return { r, shown, text: t.template!(shown, '') } }
const passes = (text: string, shown: unknown, question: string) => checkOutput(text, { results: [shown as never], question, otherStores: [B], session: sess, relevance: false })
const agent = (name: AgentRow['agent'], allowed_tools: string[]) => ({ agent: name, allowed_tools }) as AgentRow

describe('labels waiting to print', () => {
  it('counts each list for this store only, price updates first, and says how many are the store\'s own items', async () => {
    const { r, text, shown } = await run('labels_waiting')
    expect(r.rows).toEqual([
      { list: 'Price updates', items: 2, labels: 3, own_items: 0, latest: '2026-12-15' },
      { list: 'Labels list', items: 2, labels: 7, own_items: 1, latest: '2026-12-13' },
    ])
    expect(text).toContain('You have 4 items waiting for labels:')
    expect(text).toContain('- Price updates: 2 items, 3 labels, latest added 2026-12-15')
    expect(text).toContain('- Labels list: 2 items, 7 labels, 1 your own')
    // Store B's row is the only one with the code SECRETB and the quantity 77: look for them as whole values, not as digits that may sit inside a date or another number.
    expect(JSON.stringify(r)).not.toContain('SECRETB')
    const numbers: number[] = []; const walk = (v: unknown): void => { if (typeof v === 'number') numbers.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk) }; walk(r)
    expect(numbers).not.toContain(77)
    expect(passes(text, shown, 'What labels are waiting to print?').ok).toBe(true)
  })
  it('with nothing waiting it finds nothing, so George says so in fixed words', async () => {
    const t = buildTools(fakeDb({ label_queue: [] })).labels_waiting
    expect((await t.run({ store_id: A }, sess)).row_count).toBe(0)
    expect(t.whenEmpty).toBe('No labels are waiting to print in your store.')
  })
})

describe('how-to answers', () => {
  it.each([
    ['label_help', 'How do I add my own item to labels?', 'own item', 'Add your own item'],
    ['label_help', 'How do I print a label for an item that is not on the system?', 'own item', 'Add your own item'],
    ['label_help', 'What are price update labels?', 'price updates', 'under Price updates'],
    ['label_help', 'how do I print labels', 'general', 'open Labels'],
    ['quote_help', 'How do I add a customer reference to an invoice?', 'customer reference', 'Customer reference box'],
    ['quote_help', 'Where does the customer send the remittance?', 'remittance', 'under How to pay'],
    ['quote_help', 'How do I find customer orders by supplier?', 'by supplier', 'Supplier box'],
  ])('%s: "%s" gets the %s answer, and it passes the answer check', async (tool, q, topic, words) => {
    const { r, text, shown } = await run(tool, { about: q })
    expect((r.rows[0] as Row).topic).toBe(topic)
    expect(text).toContain(words)
    expect(passes(text, shown, q).ok).toBe(true)
  })
  it('every answer is free of figures and item codes, so nothing in it can be mistaken for data', () => {
    for (const h of [...LABEL_HELP, ...QUOTE_HELP]) expect(h.text, h.topic).not.toMatch(/\d/)
  })
  it('a how-to question goes to the help tool; a question about figures on the same subject does not', () => {
    const labels = agent('labels', ['list_label_types', 'labels_waiting', 'label_help']), quotes = agent('quotes', ['find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock', 'quote_help'])
    expect(rulePlan('Do I have any price update labels to print?', labels, () => true)?.tool).toBe('labels_waiting')
    expect(rulePlan('What label types can I print?', labels, () => true)?.tool).toBe('list_label_types')
    expect(rulePlan('How many quotes are open?', quotes, () => true)?.tool).not.toBe('quote_help')
    expect(rulePlan('Which invoices are overdue?', quotes, () => true)).toMatchObject({ tool: 'find_quotes', args: { only: 'overdue' } })
    expect(keywordRoute('How do I add my own item to labels?')).toBe('labels')
    expect(keywordRoute('Where does the customer send the remittance?')).toBe('quotes')
  })
  it('an agent version without the new tools keeps answering as before', () => {
    expect(rulePlan('What labels are waiting to print?', agent('labels', ['list_label_types']), () => true)).toBeNull()
    expect(rulePlan('How do I add a customer reference to an invoice?', agent('quotes', ['find_quotes', 'get_quote']), () => true)?.tool).not.toBe('quote_help')
  })
})

describe('customer orders by supplier', () => {
  const quotes = agent('quotes', ['find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock', 'quote_help'])
  it('the supplier number is read from the question', () => {
    expect(rulePlan('Which customer orders have items from supplier SUPA001?', quotes, () => true)).toMatchObject({ tool: 'find_quotes', args: { doc_type: 'Customer Order', supplier: 'SUPA001' } })
    expect(rulePlan('customer orders by vendor', quotes, () => true)).toMatchObject({ tool: 'find_quotes', args: { doc_type: 'Customer Order', supplier: '' } })
  })
  it('finds the orders holding an item this store buys from that supplier, else the item\'s own supplier, and never another store\'s', async () => {
    const a = await run('find_quotes', { doc_type: 'Customer Order', supplier: 'supa001' })
    expect(a.r.rows.map((d) => (d as Row).doc_number)).toEqual(['ORD-ALP-2001'])
    const b = await run('find_quotes', { doc_type: 'Customer Order', supplier: 'SUPB002' })
    expect(b.r.rows.map((d) => (d as Row).doc_number).sort()).toEqual(['ORD-ALP-2002', 'ORD-ALP-2003'])
    expect(JSON.stringify([a.r, b.r])).not.toContain('ORD-BRV')
    expect(JSON.stringify(a.shown)).not.toMatch(/Pat Smith/)
  })
  it('with no supplier number it asks for one instead of listing every order', async () => {
    const { r, text } = await run('find_quotes', { doc_type: 'Customer Order', supplier: '' })
    expect(r.rows).toEqual([{ ask: 'Which supplier? Give me the supplier number.' }])
    expect(text).toBe('Which supplier? Give me the supplier number.')
  })
  it('a supplier nobody has, or one with filter syntax in it, finds nothing and breaks nothing', async () => {
    expect((await run('find_quotes', { supplier: 'NOPE999' })).r.row_count).toBe(0)
    expect((await run('find_quotes', { supplier: 'x),store_id.is.null' })).r.rows).toEqual([{ ask: 'Which supplier? Give me the supplier number.' }])
  })
})

describe('the customer reference on an invoice', () => {
  it('get_quote says it when the invoice has one, and the answer passes the check', async () => {
    const { r, text, shown } = await run('get_quote', { doc_number: '2004' })
    expect((r.rows[0] as Row).reference).toBe('PO 4471 kitchen')
    expect(text).toContain('The customer reference is PO 4471 kitchen')
    expect(passes(text, shown, 'What is the reference on invoice 2004?').ok).toBe(true)
  })
  it('says nothing about it when there is none', async () => {
    expect((await run('get_quote', { doc_number: '2001' })).text).not.toContain('customer reference')
  })
})
