import defaultSettings from '../data/settings.json'
import { indexItems } from './items'
import type { Logo } from './logo'
import { buildPdf } from './pdf'
import { MAX_LINES, compute, emptyLine, emptyQuote, type Item, type QuoteInput, type Settings, type Store } from './quote'
import type { StoreRow } from './supabase'

/** A saved (or part-typed) quote filled out to the shape the form and the PDF expect. */
export const normaliseQuote = (d: Partial<QuoteInput> | undefined): QuoteInput => {
  const base = emptyQuote()
  return {
    ...base, ...d,
    date: d?.date || base.date,
    customer: { ...base.customer, ...d?.customer },
    photos: d?.photos ?? [],
    lines: Array.from({ length: MAX_LINES }, (_, i) => d?.lines?.[i] ?? emptyLine()),
  }
}

export const storesOf = (rows: StoreRow[]): Store[] =>
  rows.map((s) => ({ name: s.name, address: s.address, suburb: s.suburb, phone: s.phone, code: s.code, email: s.email ?? '' }))

/** The printed details of the store a document is for. */
export const settingsFor = (row: StoreRow | undefined): Settings => ({
  ...(defaultSettings as Settings),
  legalName: row?.legal_name ?? '', abn: row?.abn ?? '',
  bankName: row?.bank_name ?? '', bsb: row?.bsb ?? '', account: row?.account ?? '',
})

/** The PDF of a saved document, the same one its Download PDF button makes when it is opened in the form. */
export function savedDocPdf(payload: unknown, paidCents: number, rows: StoreRow[], items: Item[], logo: Logo | null): { blob: Blob; fileName: string } {
  const saved = normaliseQuote(payload as QuoteInput)
  const q = paidCents > 0 ? { ...saved, paid: String(paidCents / 100) } : saved
  const settings = settingsFor(rows.find((s) => s.name === q.storeName))
  const c = compute(q, indexItems(items), storesOf(rows), settings, items.length)
  return { blob: buildPdf(q, c, settings, logo).output('blob'), fileName: `${c.fileName || 'quote'}.pdf` }
}
