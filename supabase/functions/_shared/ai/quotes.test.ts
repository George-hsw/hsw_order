import { describe, expect, it } from 'vitest'
import { CAUTION_DOCUMENT, CAUTION_STOCK, dollars, enrich, lineCodes, makesPromise, stockCheck, summariseDocs } from './quotes'
import type { DocRow, PayRow } from './quotes'

const TODAY = '2026-11-25'
const doc = (o: Partial<DocRow> = {}): DocRow => ({ id: 'd1', doc_type: 'Quote', doc_number: '1042', status: 'open', total_cents: 125050, due_date: null, created_at: '2026-11-10T01:00:00Z', customer_name: 'Pat Smith', payload: { validUntil: '2026-12-10', lines: [] }, ...o })
const pay = (document_id: string, amount_cents: number): PayRow => ({ document_id, amount_cents })

describe('enrich', () => {
  it('shows dollars, what is paid and what is still owed, worked out by code', () => {
    const e = enrich(doc({ doc_type: 'Tax Invoice', status: 'part_paid', total_cents: 125050, due_date: '2026-12-01' }), [pay('d1', 50000), pay('d1', 2550), pay('other', 99999)], TODAY)
    expect(e).toMatchObject({ doc_number: '1042', total: 1250.5, paid: 525.5, balance: 725, due_date: '2026-12-01', created_at: '2026-11-10', overdue: false, expired: false })
  })
  it('an invoice past its due date and not fully paid is overdue; a paid one never is', () => {
    expect(enrich(doc({ doc_type: 'Tax Invoice', due_date: '2026-11-01' }), [], TODAY).overdue).toBe(true)
    expect(enrich(doc({ doc_type: 'Tax Invoice', due_date: '2026-11-01', status: 'paid' }), [pay('d1', 125050)], TODAY)).toMatchObject({ overdue: false, balance: 0 })
    expect(enrich(doc({ doc_type: 'Tax Invoice', due_date: TODAY }), [], TODAY).overdue).toBe(false) // due today is not yet overdue
  })
  it('an open quote past its valid-until date has expired; with no saved date it is never called expired', () => {
    expect(enrich(doc({ payload: { validUntil: '2026-11-01' } }), [], TODAY).expired).toBe(true)
    expect(enrich(doc({ payload: { validUntil: '' } }), [], TODAY)).toMatchObject({ expired: false, valid_until: null })
    expect(enrich(doc({ payload: null }), [], TODAY).expired).toBe(false)
    expect(enrich(doc({ status: 'void', payload: { validUntil: '2026-11-01' } }), [], TODAY).expired).toBe(false)
  })
  it('an overpayment never shows a negative balance, and cents are exact', () => {
    expect(enrich(doc({ total_cents: 1000 }), [pay('d1', 1500)], TODAY).balance).toBe(0)
    expect(dollars(1)).toBe(0.01); expect(dollars(10)).toBe(0.1); expect(dollars(125050)).toBe(1250.5)
  })
})

describe('summariseDocs', () => {
  const docs: DocRow[] = [
    doc({ id: 'q1', total_cents: 100000 }), doc({ id: 'q2', total_cents: 50000, payload: { validUntil: '2026-11-01' } }), doc({ id: 'q3', status: 'void', total_cents: 99900 }),
    doc({ id: 'i1', doc_type: 'Tax Invoice', status: 'part_paid', total_cents: 80000, due_date: '2026-11-01' }), doc({ id: 'i2', doc_type: 'Tax Invoice', status: 'paid', total_cents: 20000 }),
    doc({ id: 'c1', doc_type: 'Customer Order', total_cents: 30000, fulfilment: 'to_order' }), doc({ id: 'm1', doc_type: 'Measurements', total_cents: 0 }),
  ]
  it('counts and values by type and status, and the headline numbers', () => {
    const { rows, summary } = summariseDocs(docs, [pay('i1', 30000)], TODAY)
    expect(summary).toEqual({ quotes_open: 2, quotes_open_value: 1500, quotes_expired: 1, invoices_unpaid: 1, invoices_unpaid_balance: 500, invoices_overdue: 1, invoices_overdue_balance: 500, customer_orders_to_order: 1 })
    expect(rows).toContainEqual({ doc_type: 'Quote', status: 'open', count: 2, total: 1500 })
    expect(rows).toContainEqual({ doc_type: 'Tax Invoice', status: 'paid', count: 1, total: 200 })
    expect(rows.some((r) => r.doc_type === 'Measurements')).toBe(false) // a measurements record is not about money
  })
  it('nothing saved gives zeros, not errors', () => { expect(summariseDocs([], [], TODAY).summary.quotes_open).toBe(0) })
})

describe('lineCodes', () => {
  it('reads codes and quantities as the builder does: blank means 1, repeats add up, junk is skipped', () => {
    expect(lineCodes({ lines: [{ code: 'tan040', qty: '' }, { code: 'TAN040', qty: '2' }, { code: 'ANA0001', qty: '3.9' }, { code: '', qty: '4' }, { code: 'BAD CODE!', qty: '1' }, { code: 'X1', qty: '-2' }, { code: 'X2', qty: 'abc' }, { code: 'X3', qty: '0' }] }))
      .toEqual([{ code: 'TAN040', qty: 3 }, { code: 'ANA0001', qty: 3 }])
    expect(lineCodes(null)).toEqual([]); expect(lineCodes({})).toEqual([])
  })
})

describe('stockCheck', () => {
  it('says per line whether the stock shown covers it, and counts the short and the unknown', () => {
    const { rows, summary } = stockCheck([{ code: 'A', qty: 2 }, { code: 'B', qty: 5 }, { code: 'C', qty: 1 }], [{ item_code: 'A', actual_stock: 2, qty_on_po: 0 }, { item_code: 'B', actual_stock: 3, qty_on_po: 10 }])
    expect(rows.map((r) => [r.item_code, r.enough, r.known])).toEqual([['A', true, true], ['B', false, true], ['C', false, false]])
    expect(summary).toEqual({ lines: 3, short_lines: 2, unknown_lines: 1 })
    expect(rows[1]).toMatchObject({ needed: 5, actual_stock: 3, qty_on_po: 10 })
  })
})

describe('the caution rules', () => {
  it.each([
    'I guarantee it will be in stock.', 'Definitely ready by Friday.', 'It will be delivered on Monday.', 'The stock is reserved for you.', 'The price is locked until Friday.',
    'It will arrive Tuesday.', 'This is confirmed for next week.', 'We promise it is there.', 'Yes, for sure.', 'I am 100% sure.',
  ])('promising wording is caught: %s', (t) => expect(makesPromise(t)).toBe(true))
  it.each([
    'Quote 1042 is open with a balance of $725.', 'The invoice will be overdue after the due date.', 'The store shows 3 in stock now.', 'I cannot promise a delivery date: check with the manager.', 'The data does not show a delivery date.', 'The balance will be lower once the next payment is recorded.',
  ])('ordinary statements are not: %s', (t) => expect(makesPromise(t)).toBe(false))
  it('the fixed cautions promise nothing and carry no figures', () => {
    for (const c of [CAUTION_STOCK, CAUTION_DOCUMENT]) { expect(makesPromise(c)).toBe(false); expect(c).not.toMatch(/\d/) }
  })
})
