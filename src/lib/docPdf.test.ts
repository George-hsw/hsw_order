import { describe, expect, it } from 'vitest'
import { savedDocPdf } from './docPdf'
import { emptyQuote, type Item } from './quote'
import type { StoreRow } from './supabase'

const row: StoreRow = {
  id: 's1', name: 'Mornington', code: 'MOR', address: '1128-1132 Nepean Highway', suburb: 'Mornington VIC 3931', phone: '(03) 5973 5399', email: null, owner_email: null,
  legal_name: 'ABC Pty Ltd t/a Howards Storage World', abn: '12 345 678 901', bank_name: 'ABC Pty Ltd', bsb: '000-000', account: '12345678', active: true, password_set_at: null,
}
const items: Item[] = [{ code: 'ANA0001', description: 'TOWEL TO GO BALI ANTHRACITE', price: 59.95, status: 'ACTIVE' }]

/** A document as it is saved: only the lines in use, the number it was given. */
const saved = (docType: 'Quote' | 'Customer Order' | 'Tax Invoice' | 'Measurements') => {
  const q = emptyQuote()
  q.docType = docType; q.storeName = 'Mornington'; q.number = 'MOR1042'; q.date = '2026-01-10'
  q.customer = { ...q.customer, name: 'Jo Smith', phone: '0400 000 000' }
  q.lines = [{ code: 'ANA0001', qty: '2', ownDescription: '', ownPrice: '', discPct: '' }]
  return q
}

describe('Open PDF from the documents list', () => {
  it('makes the saved document with its number, customer, store and items', async () => {
    for (const t of ['Quote', 'Customer Order', 'Tax Invoice'] as const) {
      const pdf = savedDocPdf(saved(t), 0, [row], items, null)
      const text = await pdf.blob.text()
      expect(pdf.fileName.endsWith('.pdf')).toBe(true)
      for (const s of ['MOR1042', 'Jo Smith', 'ABC Pty Ltd t/a Howards Storage World', 'TOWEL TO GO BALI ANTHRACITE']) expect(text).toContain(s)
    }
  })
  it('prints the payments recorded against it', async () => {
    const text = await savedDocPdf(saved('Tax Invoice'), 5000, [row], items, null).blob.text()
    expect(text).toContain('50.00')
  })
  it('makes a measurement record too', async () => {
    expect(await savedDocPdf(saved('Measurements'), 0, [row], items, null).blob.text()).toContain('MOR1042')
  })
})
