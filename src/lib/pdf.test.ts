import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildPdf } from './pdf'
import { compute, emptyQuote, type Item, type Settings, type Store } from './quote'

const store: Store = { name: 'Mornington', address: '1128-1132 Nepean Highway', suburb: 'Mornington VIC 3931', phone: '(03) 5973 5399', code: 'MOR', email: '' }
const settings: Settings = {
  legalName: 'ABC Pty Ltd t/a Howards Storage World', abn: '12 345 678 901', website: 'hsw.com.au', validDays: 30, dueDays: 7,
  howToAccept: 'To accept, reply to this email or visit the store with your quote number.', howToPay: 'Pay in store or by bank transfer.',
  bankName: 'ABC Pty Ltd', bsb: '000-000', account: '12345678', terms: 'All prices are in AUD and include GST.', footer: 'Thank you for choosing Howards Storage World',
}
const items = new Map<string, Item>([['ANA0001', { code: 'ANA0001', description: 'TOWEL TO GO BALI ANTHRACITE', price: 59.95, status: 'ACTIVE' }]])

describe('buildPdf', () => {
  it('renders a quote and an invoice; writes PDF_OUT when set for eyeballing', () => {
    const q = emptyQuote()
    q.storeName = 'Mornington'; q.number = '1001'; q.date = '2026-01-10'; q.servedBy = 'George'
    q.customer = { ...q.customer, name: 'Jo Smith', phone: '0400 000 000', email: 'jo@example.com', address: '1 Test St', suburb: 'Mornington VIC 3931' }
    q.lines[0] = { code: 'ANA0001', qty: '3', ownDescription: '', ownPrice: '', discPct: '10' }
    q.lines[1] = { code: '', qty: '2', ownDescription: 'Custom wardrobe fit-out', ownPrice: '1000', discPct: '' }
    q.deliveryFee = '100'; q.installNote = 'two installers'; q.installFee = '210'; q.paid = '500'
    q.notes = 'Measurements to be confirmed on site.'
    q.customerRef = 'PO 4471 kitchen'
    for (const docType of ['Quote', 'Tax Invoice'] as const) {
      q.docType = docType
      const c = compute(q, items, [store], settings, 1)
      expect(c.ready).toBe(true)
      const logo = { data: `data:image/png;base64,${readFileSync('public/logo.png').toString('base64')}`, width: 861, height: 230 }
      const doc = buildPdf(q, c, settings, logo)
      expect(doc.getNumberOfPages()).toBe(1)
      if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}-${docType.replace(' ', '')}.pdf`, Buffer.from(doc.output('arraybuffer')))
    }
  })

  it('prints the customer reference and the remittance line on an invoice only', () => {
    const q = emptyQuote()
    q.storeName = 'Mornington'; q.number = '1003'; q.date = '2026-01-10'
    q.customer = { ...q.customer, name: 'Jo Smith', phone: '0400 000 000', email: 'jo@example.com', address: '1 Test St', suburb: 'Mornington VIC 3931' }
    q.lines[0] = { code: 'ANA0001', qty: '1', ownDescription: '', ownPrice: '', discPct: '' }
    const out = (docType: 'Quote' | 'Tax Invoice', customerRef: string, email: string) => {
      const st = { ...store, email }
      const qq = { ...q, docType, customerRef }
      return buildPdf(qq, compute(qq, items, [st], settings, 1), settings, null).output()
    }
    const inv = out('Tax Invoice', '  PO 4471 kitchen  ', 'mornington@hsw.com.au')
    expect(inv).toContain('Customer reference:')
    expect(inv).toContain('PO 4471 kitchen')
    expect(inv).toContain('Please send your remittance to mornington@hsw.com.au and accountsreceivable@hsw.com.au.')
    const blank = out('Tax Invoice', '   ', '')
    expect(blank).not.toContain('Customer reference')
    expect(blank).toContain('Please send your remittance to accountsreceivable@hsw.com.au.')
    const quote = out('Quote', 'PO 4471 kitchen', 'mornington@hsw.com.au')
    expect(quote).not.toContain('Customer reference')
    expect(quote).not.toContain('remittance')
    // A saved invoice from before the field existed has no customerRef at all.
    const old = { ...q, docType: 'Tax Invoice' as const } as Partial<typeof q>; delete old.customerRef
    expect(buildPdf(old as typeof q, compute(old as typeof q, items, [store], settings, 1), settings, null).output()).not.toContain('Customer reference')
  })

  it('renders a measurements record with photos on one page, without items or totals', () => {
    const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
    const q = emptyQuote()
    q.docType = 'Measurements'; q.storeName = 'Mornington'; q.number = '1002'; q.date = '2026-01-10'
    q.customer = { ...q.customer, name: 'Jo Smith', address: '1 Test St', suburb: 'Mornington VIC 3931' }
    q.measurements = [{ where: 'Pantry', width: '900', height: '2100', depth: '400', note: 'to the ceiling' }]
    q.photos = [{ name: 'a.jpg', data: jpeg, w: 400, h: 300 }, { name: 'b.jpg', data: jpeg, w: 300, h: 400 }]
    const c = compute(q, items, [store], settings, 1)
    expect(c.ready).toBe(true)
    const doc = buildPdf(q, c, settings, null)
    expect(doc.getNumberOfPages()).toBe(1)
    const text = doc.output()
    expect(text).toContain('measurement record')
    expect(text).not.toContain('Grand total')
  })
})
