// "What should I do today": a short list of what needs attention, chosen and worded by CODE from the store's own data. No model decides what matters or
// writes the sentences, so every figure is from the data and the order is always the same for the same data. Pure, no imports, tested on its own.

export interface BriefInput {
  today: string // yyyy-mm-dd, in the store's time zone
  overdueInvoices: { count: number; balance: number }
  quotes: { expired: number; expiringSoon: number } // open quotes past their valid-until date, and those that run out in the next 3 days
  customerOrdersToOrder: number
  openStockOrders: number // stock orders started more than 3 days ago and still not sent
  noStockItems: number | null // null: the stock data is too old to say
  sales: { week: number; sales: number; vsPrevPct: number | null } | null // null: no fresh sales data
  reminders: { text: string; overdue: boolean }[] // open reminders due today or earlier, earliest first
  risks?: { item_code: string; inventory: number; cover_weeks: number | null }[] | null // selling items about to run short, most sales first; null/absent: not checked or the data is too old
  skipped: string[] // what could not be checked, in words ("stock", "sales")
}

export interface BriefItem { area: string; priority: number; text: string }
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const money = (n: number) => (Math.round(n * 100) / 100).toString()

export const BRIEF_MAX = 6
/** At or beyond this change in sales a line is worth showing. */
export const SALES_MOVE_PCT = 10

/**
 * The list, most urgent first: money owed and reminders you set yourself (1), things a customer is waiting on (2), housekeeping and the week's sales (3).
 * Within a level the order is fixed, so the same data always reads the same.
 */
export function buildBrief(i: BriefInput): BriefItem[] {
  const items: BriefItem[] = []
  if (i.reminders.length) {
    const late = i.reminders.filter((r) => r.overdue).length
    const shown = i.reminders.slice(0, 3).map((r) => r.text).join('; ')
    items.push({ area: 'reminders', priority: 1, text: `${plural(i.reminders.length, 'reminder')} ${i.reminders.length === 1 ? 'is' : 'are'} due${late ? `, ${late} of them already late` : ''}: ${shown}${i.reminders.length > 3 ? ' and more' : ''}.` })
  }
  if (i.overdueInvoices.count > 0) items.push({ area: 'money', priority: 1, text: `${plural(i.overdueInvoices.count, 'invoice')} ${i.overdueInvoices.count === 1 ? 'is' : 'are'} overdue, with $${money(i.overdueInvoices.balance)} owing. Follow ${i.overdueInvoices.count === 1 ? 'it' : 'them'} up.` })
  if (i.customerOrdersToOrder > 0) items.push({ area: 'customers', priority: 2, text: `${plural(i.customerOrdersToOrder, 'customer order')} ${i.customerOrdersToOrder === 1 ? 'is' : 'are'} still to be ordered.` })
  if (i.quotes.expired > 0) items.push({ area: 'quotes', priority: 2, text: `${plural(i.quotes.expired, 'open quote')} ${i.quotes.expired === 1 ? 'is' : 'are'} past the saved valid-until date: follow up or let ${i.quotes.expired === 1 ? 'it' : 'them'} lapse.` })
  if (i.quotes.expiringSoon > 0) items.push({ area: 'quotes', priority: 2, text: `${plural(i.quotes.expiringSoon, 'open quote')} ${i.quotes.expiringSoon === 1 ? 'runs' : 'run'} out in the next 3 days.` })
  if (i.openStockOrders > 0) items.push({ area: 'orders', priority: 3, text: `${plural(i.openStockOrders, 'stock order')} ${i.openStockOrders === 1 ? 'has' : 'have'} been open for more than 3 days without being sent.` })
  if (i.noStockItems !== null && i.noStockItems > 0) items.push({ area: 'stock', priority: 3, text: `${plural(i.noStockItems, 'item')} ${i.noStockItems === 1 ? 'shows' : 'show'} no stock.` })
  // Stock-out risks: an item that is selling and has under two weeks of cover. Each item once (a duplicate row is dropped), at most three, in the order given (most sales first).
  if (i.risks?.length) {
    const seen = new Set<string>(); const pick = i.risks.filter((r) => (seen.has(r.item_code) ? false : (seen.add(r.item_code), true))).slice(0, 3)
    const left = new Set(i.risks.map((r) => r.item_code)).size - pick.length
    items.push({ area: 'risk', priority: 2, text: `Selling but running short: ${pick.map((r) => `${r.item_code} (${r.inventory} on hand${r.cover_weeks === null ? '' : `, about ${Math.round(r.cover_weeks * 10) / 10} weeks of cover`})`).join(', ')}${left > 0 ? ` and ${left} more` : ''}. Ask me which to reorder.` })
  }
  if (i.sales && i.sales.vsPrevPct !== null && Math.abs(i.sales.vsPrevPct) >= SALES_MOVE_PCT) {
    const down = i.sales.vsPrevPct < 0
    items.push({ area: 'sales', priority: down ? 2 : 3, text: `Sales in week ${i.sales.week} were $${money(i.sales.sales)}, ${down ? 'down' : 'up'} ${Math.abs(i.sales.vsPrevPct)}% on the week before.` })
  }
  items.sort((a, b) => a.priority - b.priority) // stable: ties keep the order above
  const top = items.slice(0, BRIEF_MAX)
  if (!top.length) top.push({ area: 'clear', priority: 9, text: 'Nothing needs your attention right now.' })
  if (i.skipped.length) top.push({ area: 'note', priority: 9, text: `I could not check ${i.skipped.join(' or ')}, so this list may be missing something.` })
  return top
}

/** How the brief reads as an answer. Code-written, so it needs no model and carries no figure that is not in the list. */
export function briefText(rows: BriefItem[]): string {
  if (!rows.length) return ''
  const only = rows.filter((r) => r.area !== 'note')
  if (only.length === 1 && only[0].area === 'clear') return [only[0].text, ...rows.filter((r) => r.area === 'note').map((r) => r.text)].join(' ')
  return `Here is what needs your attention today:\n${rows.map((r) => `- ${r.text}`).join('\n')}`
}
