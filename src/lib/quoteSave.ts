// The row a quote, invoice or customer order is saved as. One place, used by the Quote screen and by George's chat, so both save exactly the same shape.
import type { Computed, QuoteInput } from './quote'
import { isoDate, supabase } from './supabase'

export function documentRow(quote: QuoteInput, computed: Computed, number: string, storeId: string, email: string) {
  return {
    store_id: storeId, doc_type: quote.docType, doc_number: computed.docNumber,
    customer_name: quote.customer.name.trim(), customer_email: quote.customer.email.trim() || null,
    total_cents: computed.totalCents, due_date: quote.docType === 'Tax Invoice' ? isoDate(computed.secondDate) : null,
    payload: { ...quote, number }, created_by: email,
  }
}

/** Saves a NEW document: takes the store's next number, works the totals out again with it, and writes it as the signed-in person. */
export async function saveNewDocument(quote: QuoteInput, storeId: string, compute: (q: QuoteInput) => Computed): Promise<{ id: string; docNumber: string }> {
  if (!supabase) throw new Error('Not connected.')
  const who = (await supabase.auth.getUser()).data.user?.email
  if (!who) throw new Error('Sign in again, then save.')
  const next = await supabase.rpc('next_doc_number', { p_store: storeId })
  if (next.error || next.data == null) throw new Error(next.error?.message ?? 'Could not get the next number.')
  const numbered = { ...quote, number: String(next.data) }
  const c = compute(numbered)
  if (c.problems.length) throw new Error(c.problems.join('. '))
  const row = { ...documentRow(numbered, c, numbered.number, storeId, who), ...(quote.docType === 'Customer Order' ? { fulfilment: 'to_order' } : {}) }
  const r = await supabase.from('documents').insert(row).select('id').single()
  if (r.error) throw new Error(r.error.code === '23505' ? `${c.docNumber} already exists for this store. Tap Save again.` : r.error.message)
  return { id: (r.data as { id: string }).id, docNumber: c.docNumber }
}
