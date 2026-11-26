// What the quote conversation needs, loaded the way the Quote screen gets it: the stores this person may use (row-level security decides) and the published price list.
import defaultSettings from '../../data/settings.json'
import { loadPriceList } from '../items'
import type { Settings } from '../quote'
import { supabase, type StoreRow } from '../supabase'
import type { QuoteContext } from './quoteFlow'

export async function loadQuoteContext(): Promise<{ ctx: QuoteContext; ids: Map<string, string> }> {
  if (!supabase) throw new Error('offline')
  const [stores, prices] = await Promise.all([supabase.from('stores').select('*').eq('active', true).order('name'), loadPriceList()])
  if (stores.error) throw new Error(stores.error.message)
  const rows = (stores.data ?? []) as StoreRow[]
  const settings = (name: string): Settings => {
    const r = rows.find((s) => s.name === name)
    return { ...(defaultSettings as Settings), legalName: r?.legal_name ?? '', abn: r?.abn ?? '', bankName: r?.bank_name ?? '', bsb: r?.bsb ?? '', account: r?.account ?? '' }
  }
  return {
    ctx: { items: prices.items, settings, stores: rows.map((s) => ({ name: s.name, address: s.address, suburb: s.suburb, phone: s.phone, code: s.code, email: s.email ?? '' })) },
    ids: new Map(rows.map((s) => [s.name, s.id])),
  }
}
