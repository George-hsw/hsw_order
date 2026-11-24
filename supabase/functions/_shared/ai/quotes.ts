// The Quote supporter's logic. Money is held in cents by the app and shown here as dollars; balances, overdue and expired are worked out by code.
// Nothing here promises anything: it reports what is saved, and the caution rules below stop an answer from promising what the data cannot back.
// No imports: this file is pure and is tested on its own.

type Row = Record<string, unknown>
export interface DocRow {
  id: string; doc_type: string; doc_number: string; status: string; total_cents: number
  due_date: string | null; created_at: string; fulfilment?: string | null; customer_name?: string
  payload?: { validUntil?: string; lines?: { code?: string; qty?: string }[] } | null
}
export interface PayRow { document_id: string; amount_cents: number; kind?: string; paid_on?: string }

/** The documents that are about money or an order. A Measurements record is not one. */
export const QUOTE_TYPES = ['Quote', 'Tax Invoice', 'Customer Order'] as const
export const STATUSES = ['open', 'part_paid', 'paid', 'void'] as const

export const dollars = (cents: number): number => Math.round(Number(cents) || 0) / 100
const ISO = /^\d{4}-\d{2}-\d{2}$/
const day = (s: string | null | undefined) => (s && ISO.test(s.slice(0, 10)) ? s.slice(0, 10) : null)

/** A saved document as the tool reports it: dollars, what has been paid, what is still owed, and whether it is overdue or past its valid-until date. */
export function enrich(doc: DocRow, pays: PayRow[], today: string): Row {
  const paidCents = pays.filter((p) => p.document_id === doc.id).reduce((t, p) => t + (Number(p.amount_cents) || 0), 0)
  const total = Number(doc.total_cents) || 0
  const due = day(doc.due_date), valid = day(doc.payload?.validUntil)
  const live = doc.status === 'open' || doc.status === 'part_paid'
  return {
    doc_type: doc.doc_type, doc_number: doc.doc_number, status: doc.status,
    total: dollars(total), paid: dollars(paidCents), balance: dollars(Math.max(total - paidCents, 0)),
    created_at: day(doc.created_at), due_date: due, valid_until: valid, fulfilment: doc.fulfilment ?? null,
    overdue: doc.doc_type === 'Tax Invoice' && live && !!due && due < today,
    expired: doc.doc_type === 'Quote' && doc.status === 'open' && !!valid && valid < today,
    customer_name: doc.customer_name ?? '', // for the screen only: it is not on the model's field list
  }
}

/** Counts and values across all of the store's documents, so "how many open quotes" is code, not a model counting rows. */
export function summariseDocs(docs: DocRow[], pays: PayRow[], today: string): { rows: Row[]; summary: Record<string, number> } {
  const groups = new Map<string, { doc_type: string; status: string; count: number; total: number }>()
  const summary: Record<string, number> = { quotes_open: 0, quotes_open_value: 0, quotes_expired: 0, invoices_unpaid: 0, invoices_unpaid_balance: 0, invoices_overdue: 0, invoices_overdue_balance: 0, customer_orders_to_order: 0 }
  for (const d of docs) {
    if (!(QUOTE_TYPES as readonly string[]).includes(d.doc_type)) continue
    const e = enrich(d, pays, today)
    const g = groups.get(`${d.doc_type}|${d.status}`) ?? { doc_type: d.doc_type, status: d.status, count: 0, total: 0 }
    g.count++; g.total = Math.round((g.total + (e.total as number)) * 100) / 100
    groups.set(`${d.doc_type}|${d.status}`, g)
    if (d.doc_type === 'Quote' && d.status === 'open') { summary.quotes_open++; summary.quotes_open_value += e.total as number; if (e.expired) summary.quotes_expired++ }
    if (d.doc_type === 'Tax Invoice' && (d.status === 'open' || d.status === 'part_paid')) { summary.invoices_unpaid++; summary.invoices_unpaid_balance += e.balance as number; if (e.overdue) { summary.invoices_overdue++; summary.invoices_overdue_balance += e.balance as number } }
    if (d.doc_type === 'Customer Order' && d.fulfilment === 'to_order') summary.customer_orders_to_order++
  }
  for (const k of Object.keys(summary)) summary[k] = Math.round(summary[k] * 100) / 100
  return { rows: [...groups.values()].sort((a, b) => a.doc_type.localeCompare(b.doc_type) || a.status.localeCompare(b.status)), summary }
}

/** The item codes and quantities on a saved document. A blank quantity counts as 1, as the builder treats it; an unreadable one is skipped. */
export function lineCodes(payload: DocRow['payload']): { code: string; qty: number }[] {
  const out = new Map<string, number>()
  for (const l of payload?.lines ?? []) {
    const code = String(l?.code ?? '').trim().toUpperCase()
    if (!code || !/^[A-Z0-9][A-Z0-9-]{0,24}$/.test(code)) continue
    const raw = String(l?.qty ?? '').trim()
    const qty = raw === '' ? 1 : Number(raw)
    if (!Number.isFinite(qty) || qty <= 0 || qty > 99999) continue
    out.set(code, (out.get(code) ?? 0) + Math.floor(qty))
  }
  return [...out].map(([code, qty]) => ({ code, qty }))
}

/** For each line: how many are needed, how many the store shows in stock now, and whether that covers it. Stock moves through the day, so this is a snapshot. */
export function stockCheck(lines: { code: string; qty: number }[], stock: { item_code: string; actual_stock: number; qty_on_po: number }[]): { rows: Row[]; summary: Record<string, number> } {
  const by = new Map(stock.map((s) => [s.item_code, s]))
  const rows = lines.map((l) => {
    const s = by.get(l.code)
    return { item_code: l.code, needed: l.qty, actual_stock: s ? Number(s.actual_stock) || 0 : 0, qty_on_po: s ? Number(s.qty_on_po) || 0 : 0, known: !!s, enough: !!s && (Number(s.actual_stock) || 0) >= l.qty }
  })
  return { rows, summary: { lines: rows.length, short_lines: rows.filter((r) => !r.enough).length, unknown_lines: rows.filter((r) => !r.known).length } }
}

// ---------- the caution rules ----------
/** Wording that promises something only a person can promise: a price, a date, stock held, or a certain outcome. */
const PROMISES = /\b(?:guarantee[ds]?|i promise|we promise|promised|definitely|for sure|without (?:a )?doubt|will (?:definitely |certainly )?(?:arrive|ship|deliver|dispatch)|will be (?:delivered|dispatched|ready|in stock|available)|(?:is|are|will be) (?:reserved|held|locked)|reserved for you|held for you|price (?:is|will be) (?:locked|fixed|guaranteed)|confirmed for|100 ?% (?:sure|certain|guaranteed))\b/i
export const makesPromise = (text: string): boolean => PROMISES.test(text)

/** Added in code to the end of an answer that used the quote tools, so the caution is always there and never depends on the model remembering it. */
export const CAUTION_STOCK = 'Stock changes through the day, so check with the store before promising any item to a customer.'
const STOCK_TOOLS = ['check_quote_stock', 'get_stock']
const DOC_TOOLS = ['find_quotes', 'get_quote', 'quote_summary']
/** The fixed caution for an answer, from the tools that ran. Empty when none of the quote tools ran. */
export const cautionFor = (tools: string[]): string => (tools.some((t) => STOCK_TOOLS.includes(t)) ? CAUTION_STOCK : tools.some((t) => DOC_TOOLS.includes(t)) ? CAUTION_DOCUMENT : '')
export const CAUTION_DOCUMENT = 'This is what is saved in the app now. Payments or changes recorded later will change it.'
