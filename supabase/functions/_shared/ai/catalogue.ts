// Everything George can answer, in one place. A tool that is not here cannot be added (catalogue.test.ts), so each new use case says up front:
//   answers  what it can tell the person, and where it stops. The small model that picks a tool reads this, not just the tool's name.
//   needs    the detail it cannot work without. Missing: George asks for it, instead of running something that fails.
//   periods  the time periods it can really work out. A question about any other period is told so, never answered with a different one.
//   examples questions code must get right on its own, with no model: they are the test set. Add every real question that went wrong.
// A question none of these answers gets one sentence saying so. George never fetches something else instead.
import { measureOf, periodOf } from './period.ts'
import type { PeriodKind } from './period.ts'
import type { AgentName } from './types.ts'

export interface UseCase { agent: AgentName; answers: string; needs?: { arg: string; ask: string }; periods?: PeriodKind[]; examples: string[] }

const ANY_PERIOD: PeriodKind[] = ['week', 'previous', 'month', 'last_month', 'named', 'weeks']
const WEEK_ONLY: PeriodKind[] = ['week', 'previous']

const WHICH_DOC = 'Which quote or invoice is it? Give me its number.'

export const USE_CASES: Record<string, UseCase> = {
  get_sales_report: { agent: 'sales', answers: 'store sales for a week, a month or the last few weeks, with transactions or units; and sales reports broken down by vendor, category, division, status or item, filtered by any of them; and stores compared or ranked', periods: ANY_PERIOD, examples: ['Which store sold the most?', 'Sales report by vendor', 'Sales by category for the last 4 weeks', 'What are my sales', 'how was my sales ?', 'What were our sales last week?', 'What were our sales this month?'] },
  avg_sales: { agent: 'sales', answers: 'average weekly store sales', examples: ['What is our average weekly sales?'] },
  get_item_sales: { agent: 'sales', answers: 'the best or lowest selling items for a week, a month or the last few weeks (order "lowest" for least sold), or one item by code. Only items that sold', periods: ANY_PERIOD, examples: ['most sold item this month', 'top selling items last month', 'what is the bestselling item trhis week', 'What is the mosty bsold item this week?', 'What are our top selling items?', 'what is my least soild item this week?', 'What is my least sold item?', 'What are my lowest performnig items', 'worst sellers'] },
  compare_weeks: { agent: 'sales', answers: 'the latest week against the week before and last year', periods: WEEK_ONLY, examples: ['Compare our sales last week with the week before and last year'] },
  sales_trend: { agent: 'sales', answers: 'store sales week by week over several weeks, and graphs of them. Nothing about single items', examples: ['What is the trend in our sales over the last 8 weeks?', 'Show me a graph of sales'] },
  item_movers: { agent: 'sales', answers: 'items whose sales rose or fell most against the week before. Not which items sell least', periods: WEEK_ONLY, examples: ['Which items moved the most compared with the week before?'] },
  item_outlook: { agent: 'sales', answers: 'what to expect from ONE item over 13 weeks and how long its stock lasts. Needs an item code', needs: { arg: 'item_code', ask: 'Which item? Give me its item code.' }, examples: ['What is the outlook for item ECH100?'] },
  sales_outlook: { agent: 'sales', answers: 'expected store sales over the next 13 weeks', examples: ['What is our sales outlook for the next 13 weeks?'] },
  get_orders: { agent: 'orders', answers: 'what needs ordering now, by vendor; and stock orders to suppliers with their status. Nothing about sales', examples: ['Which orders have been ordered in LS?', 'Do I need to order anything this week?', 'What do we need to reorder?'] },
  get_stock: { agent: 'orders', answers: 'stock on hand and on order: one item by code, or the items with the least stock', examples: ['Which items have the least stock on hand?'] },
  find_items: { agent: 'orders', answers: 'an item code from words, a code or a barcode', needs: { arg: 'query', ask: 'What is the item called? A few words, its code or its barcode.' }, examples: [] },
  draft_order: { agent: 'orders', answers: 'a draft stock order for one vendor, or one named item to put on an order, for the person to check', examples: ['Draft an order for vendor V100', 'Remind me to order PLT7007 next time', 'Add 6 x PLT7007 to the order'] },
  promo_buys: { agent: 'orders', answers: 'which items to stock up on while their purchase cost is on promotion: the saving, sales, stock and forecast, as a draft for one vendor', examples: ['What are the best promo buys?', 'Which promotion items should I buy?', 'Best promo buys for vendor SHEL001'] },
  find_quotes: { agent: 'quotes', answers: 'lists of quotes, invoices and customer orders: open, unpaid, overdue or expired, or holding an item from one supplier (needs the supplier number)', examples: ['Which invoices are overdue?', 'Which customer orders have items from supplier ANAS001?'] },
  get_quote: { agent: 'quotes', answers: 'one quote or invoice by number, with its customer reference when it has one', needs: { arg: 'doc_number', ask: WHICH_DOC }, examples: ['What is the status of quote 1042?'] },
  quote_summary: { agent: 'quotes', answers: 'counts and values of quotes and invoices', examples: ['Give me a summary of our quotes and invoices'] },
  quote_help: { agent: 'quotes', answers: 'how the screens work, not figures: adding a customer reference to an invoice, where the invoice says to send the remittance, and finding customer orders by supplier', examples: ['How do I add a customer reference to an invoice?', 'Where does the customer send the remittance?', 'How do I find customer orders by supplier?'] },
  check_quote_stock: { agent: 'quotes', answers: 'whether stock covers one quote or customer order', needs: { arg: 'doc_number', ask: WHICH_DOC }, examples: ['Is there enough stock for quote 1042?'] },
  daily_brief: { agent: 'planner', answers: 'what needs attention today', examples: ['What should I do today?'] },
  my_reminders: { agent: 'planner', answers: 'the person\'s open reminders', examples: ['What are my reminders?'] },
  draft_reminder: { agent: 'planner', answers: 'a new reminder from what the person said, for them to save', needs: { arg: 'text', ask: 'What should I remind you about, and when?' }, examples: ['Remind me to call Pat tomorrow at 3pm'] },
  list_label_types: { agent: 'labels', answers: 'the label types the store can print', examples: ['What label types can I print?'] },
  labels_waiting: { agent: 'labels', answers: 'the labels waiting to print at the store: the price updates operations sent, the labels list and each label type, and how many are the store\'s own items', examples: ['What labels are waiting to print?', 'Do I have any price update labels to print?'] },
  label_help: { agent: 'labels', answers: 'how the Labels screen works, not figures: adding your own item for something not on the system, and price update labels sent by operations', examples: ['How do I add my own item to labels?', 'How do I print a label for an item that is not on the system?', 'What are price update labels?'] },
  flagged_logins: { agent: 'analytics', answers: 'flagged sign-ins', examples: ['Show flagged logins this week'] },
  analytics_by_store: { agent: 'analytics', answers: 'app use by store', examples: [] },
  check_space: { agent: 'space', answers: 'whether items fit a space of a given size', examples: [] },
  latest_manual: { agent: 'ops', answers: 'a store procedure from the manuals', examples: [] },
  latest_update: { agent: 'ops', answers: 'the latest store updates', examples: [] },
}

/** An answer that only says it cannot answer: nothing fetched for it belongs on the screen (no chart, no sources). */
export const saysItCannot = (text: string): boolean => text.length < 240 && /^\W*(?:sorry[\s,.!]+(?:mate[\s,.!]+)?(?:but\s+)?)?(?:i(?:'m| am)?\s+)?(?:can(?:no|['’])?t|cannot|not able to|unable to|do not have|don['’]t have)\b/i.test(text.trim())
export const CANNOT_ANSWER = 'Sorry, I can’t answer that one yet. I can help with sales, stock, orders, quotes, reminders and labels.'

// ---------- one named item ----------
const ITEM_CODE = /\b(vendors?\s+|suppliers?\s+)?(?:(?:no\.?|number|#|code)\s*:?\s*)?\b(?!FY\d)([A-Za-z]{2,5}\d{3,7})\b/gi
/** The item codes a question names. A vendor's code looks the same, so one introduced as a vendor or supplier is left out. */
export const itemsIn = (q: string): string[] => [...new Set([...q.matchAll(ITEM_CODE)].filter((m) => !m[1]).map((m) => m[2].toUpperCase()))]

/** These take an item code. */
const BY_ITEM = new Set(['get_stock', 'get_item_sales', 'item_outlook', 'draft_order'])
/** These answer for a whole store or list, so for a named item they would answer a different question. */
const NOT_BY_ITEM = new Set(['compare_weeks', 'sales_trend', 'item_movers', 'avg_sales', 'get_orders', 'find_quotes', 'quote_summary', 'daily_brief'])
/** The tool that answers the same thing for one item. */
const ITEM_TOOL: Record<string, string> = { get_sales_report: 'get_item_sales', sales_outlook: 'item_outlook' }
const COMPARES = /\b(compar\w*|versus|vs\.?|against|trend\w*|why|graphs?|charts?|year on year)\b/i
const ONE_ITEM_OFFER = 'I can give its units and sales for a week, a month or the last few weeks, its stock, or its outlook.'

/**
 * A question that names an item is answered about that item or not at all: never with the store's figure in its place.
 * allowed: the agent's own tools. compare: stores are being put side by side.
 */
export function forItem(tool: string, args: Record<string, unknown>, question: string, allowed: string[], compare = false): { tool: string; args: Record<string, unknown> } | { refuse: string } {
  const codes = itemsIn(question)
  const to = ITEM_TOOL[tool] ?? tool
  if (!codes.length || (!BY_ITEM.has(to) && !NOT_BY_ITEM.has(tool))) return { tool, args }
  if (codes.length > 1) return { refuse: `One item at a time, please. Which one: ${codes.join(' or ')}?` }
  const cannot = { refuse: `Sorry, I can’t answer that for one item yet. For ${codes[0]}, ${ONE_ITEM_OFFER}` }
  if (NOT_BY_ITEM.has(tool) || !allowed.includes(to) || (to === 'get_item_sales' && (compare || COMPARES.test(question)))) return cannot
  const { words: _w, ...rest } = args
  return { tool: to, args: { ...rest, item_code: codes[0] } }
}

/** The request in its final shape: the planner's arguments, with the period and measure set from the words by code. refuse: the period cannot be worked out. */
export function structure(tool: string, planned: Record<string, unknown>, question: string): { args: Record<string, unknown> } | { refuse: string } {
  const periods = USE_CASES[tool]?.periods
  const p = periodOf(question)
  if (tool === 'avg_sales') return { args: p?.kind === 'weeks' ? { ...planned, weeks: p.weeks } : planned }
  if (!periods) return { args: planned }
  if (p && !periods.includes(p.kind)) return { refuse: periods.includes('month') ? 'Sorry, I can’t work that out for that time period yet. Ask me about a week, a month or the last few weeks.' : 'Sorry, I can only do that for the latest week or the week before so far.' }
  const { period: _p, month: _m, weeks: _w, measure: _s, ...args } = planned // a model's own idea of the period or measure is dropped
  if (p && p.kind !== 'week' && periods.includes('month')) { args.period = p.kind; if (p.weeks) args.weeks = p.weeks; if (p.month) args.month = p.month } // the latest week is what a tool does when told nothing
  if (tool === 'get_item_sales' && measureOf(question) === 'value') args.measure = 'value'
  return { args }
}
