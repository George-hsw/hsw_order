// The decision step. Which tool, with what parameters? Decided from the question alone (no data), by rules first and a small, fast model
// second. A plan lets the code fetch the data directly, then either narrate it from a template (no cloud call at all) or make one
// cloud call over the minimised data, instead of a slow back-and-forth.
import { USE_CASES } from './catalogue.ts'
import { extractConstraints, filteredSalesArgs } from './constraints.ts'
import { callModel } from './gateway.ts'
import { APP_USAGE, HOW_DOING, itemToOrder, OVERVIEW } from './router.ts'
import { LABEL_HELP, QUOTE_HELP } from './help.ts'
import type { GatewayOpts } from './gateway.ts'
import type { AgentName, AgentRow } from './types.ts'

export interface Plan { tool: string; args: Record<string, unknown>; narrate: 'template' | 'model'; by: 'rule' | 'model' }

// A saved document's number as people say it ("quote 1042", "invoice INV-ALP-1042"). Only a number-like token is taken: the question is never used as a filter.
const DOC_NO = '(?:\\d{3,8}|[A-Za-z]{2,4}-[A-Za-z]{2,5}-\\d{3,8})'
const docNumber = (q: string): Record<string, unknown> => { const m = q.match(new RegExp(`\\b(?:quote|invoice|order|document|no\\.?|number|#)\\s*(?:no\\.?|number|#)?\\s*:?\\s*(${DOC_NO})\\b`, 'i')); return m ? { doc_number: m[1] } : {} }
const weeksIn = (q: string): Record<string, unknown> => { const m = q.match(/\b(\d{1,2})\s*weeks?\b/i); return { weeks: m ? Math.min(Math.max(Number(m[1]), 2), 26) : 8 } }

/** Asking what should be ordered, rather than about orders already made. */
export const NEEDS_ORDERING = /\bneeds? to (be )?(re-?)?order(ed)?\b|\bwhat (should|do) (i|we) (need to )?(re-?)?order\b|\b(anything|something|any items?|any stock|what|which)\b[^.?]*\bto (re-?)?order\b|\bneeds? (re-?)?ordering\b|\bre-?order\b|\brunning low\b/i

// A how-to question: asks how or where, about something a help topic covers. Anything else that says "how" is left to the other rules.
const ASKS_HOW = /\b(how|where|explain|what (is|are)|what['’]?s)\b/i
const howTo = (topics: { re: RegExp }[]) => ({ test: (q: string) => ASKS_HOW.test(q) && topics.some((t) => t.re.test(q)) })
const about = (q: string) => ({ about: q.slice(0, 300) })

const WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, twelve: 12, thirteen: 13 }
/** "last four weeks" or "last 4 weeks", as a number. */
const periodWeeks = (q: string, fallback = 4): number => { const m = q.match(/\b(\d{1,2}|two|three|four|five|six|eight|twelve|thirteen)\s+weeks?\b/i); if (!m) return fallback; const n = WORDS[m[1].toLowerCase()] ?? Number(m[1]); return Math.min(Math.max(n, 1), 13) }
const RULES: { agent: AgentName; re: Pick<RegExp, 'test'>; tool: string; args: Record<string, unknown> | ((q: string) => Record<string, unknown>) }[] = [
  // Items restricted by a code prefix or description words: planned from the restriction itself, before any rule that would answer for the whole store. (A restriction the data cannot honour is left to the check in the orchestrator, which refuses it.)
  { agent: 'sales', re: { test: (q: string) => { const c = extractConstraints(q); return c.items.length > 0 && !c.unsupported.length } }, tool: 'sales_by_items', args: (q) => filteredSalesArgs(extractConstraints(q)) },
  // Yesterday's sales, and this period against the one before it (where the change came from, never why).
  { agent: 'sales', re: /\byesterday\W?s?\b[^.?]*\b(sales?|takings|revenue|turnover)\b|\b(sales?|takings|revenue|turnover)\b[^.?]*\byesterday\b/i, tool: 'sales_day', args: {} },
  { agent: 'sales', re: /\bcompar\w*\b[^.?]*\b(?:last|past)\s+(?:\\d{1,2}|two|three|four|five|six|eight|twelve|thirteen)\s+weeks?\b[^.?]*\b(?:previous|prior|preceding|before)\b|\b(?:last|past)\s+(?:\\d{1,2}|two|three|four|five|six|eight|twelve|thirteen)\s+weeks?\b[^.?]*\b(?:against|versus|vs\.?|compared (?:with|to))\b[^.?]*\b(?:previous|prior|preceding)\b/i, tool: 'sales_compare', args: (q) => ({ weeks: periodWeeks(q) }) },
  { agent: 'sales', re: /\bwhy\b[^.?]*\b(sales?|revenue|takings)\b[^.?]*\b(down|dropp\w+|fall\w*|fell|lower|declin\w+|worse)\b|\b(categor\w+|divisions?)\b[^.?]*\b(contribut\w+|declin\w+|drop\w+|caus\w+)\b[^.?]*\b(decline|drop|fall|decrease)\b|\bwhat (caused|is driving|drove)\b[^.?]*\bsales?\b/i, tool: 'sales_compare', args: { weeks: 4, group_by: 'category' } },
  { agent: 'sales', re: /\b(items?|products?)\b[^.?]*\b(declin\w+|falling|dropping|slow(?:er|ing)|sliding|weaker|worse|going down|down on)\b|\b(declin\w+|falling|dropping|slow(?:er|ing)|sliding|weaker)\b[^.?]*\b(items?|products?)\b|\bdeclining sales\b|\bselling\s+(?:slower|less|worse)\b|\bsales\s+(?:are\s+)?(?:slowing|sliding|falling|dropping)\b/i, tool: 'sales_compare', args: { group_by: 'item' } },
  // Stocktake discrepancies, and the stock that cover says is about to run out.
  { agent: 'orders', re: /\bstock ?takes?\b|\bstock counts?\b|\bcount(?:ed)? discrepanc\w+/i, tool: 'stocktake_gaps', args: {} },
  { agent: 'orders', re: /\b(stock )?(coverage|weeks of cover|cover)\b/i, tool: 'stock_by_items', args: { sort: 'cover', sold_only: 1 } },
  { agent: 'orders', re: /\bpromo\w*\b[^.?]*\b(run out|runs? out|out of stock|stock-?outs?|short of stock|low (on )?stock)\b|\b(run out|out of stock|stock-?outs?)\b[^.?]*\bpromo\w*\b/i, tool: 'promo_risk', args: {} },
  { agent: 'orders', re: /\btransfer\w*\b[^.?]*\b(stock|items?|products?|instead|reorder\w*)\b|\b(items?|products?|stock)\b[^.?]*\btransfer\w*\b/i, tool: 'transfer_options', args: {} },
  { agent: 'orders', re: /\bopportunit\w+\b/i, tool: 'stock_by_items', args: { cover_below: 2, sold_only: 1, sort: 'sales' } },
  // The best buys while purchase costs are on promotion (a vendor number in the question picks that vendor's draft).
  { agent: 'orders', re: /\b(promo(tion(al)?)?s?|on promotion)\b[^.?]*\b(buy|buys|buying|order|stock up)\b|\b(buy|buys|buying|stock up)\b[^.?]*\bpromo(tion(al)?)?s?\b/i, tool: 'promo_buys', args: (q) => { const m = q.match(/\b(?:for|from)\s+(?:vendor\s*)?([A-Za-z]{3,5}\d{2,4})\b/i); const b = q.match(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(k)?\b/i); const budget = b ? Number(b[1].replace(/,/g, '') + (b[2] ? '.' + b[2] : '')) * (b[3] ? 1000 : 1) : 0; return { ...(m ? { vendor_no: m[1].toUpperCase() } : {}), ...(budget > 0 ? { budget } : {}) } } },
  // One item to go on an order: a draft with that item, for the person to confirm.
  { agent: 'orders', re: { test: (q: string) => !!itemToOrder(q) }, tool: 'draft_order', args: (q) => ({ ...itemToOrder(q) }) },
  // A draft order for one vendor: the vendor number is read from the question, never guessed. Without one the tool asks for it.
  { agent: 'orders', re: /\b(draft|prepare|create|make|build|suggest|put together)\b.*\border\b|\border\b.*\b(for|from)\b.*\bvendor\b/i, tool: 'draft_order', args: (q) => { const m = q.match(/\bvendor\s*(?:no\.?|number|#|code)?\s*:?\s*([A-Za-z0-9-]{2,12})\b/i) ?? q.match(/\border\s+(?:for|from)\s+(?:supplier\s+)?([A-Za-z]{1,6}\d{1,6}[A-Za-z]?)\b/i); return m ? { vendor_no: m[1] } : {} } },
  // A graph or chart was asked for: the same tools, with a longer default window. The chart itself is drawn by the browser from the tool's rows.
  { agent: 'sales', re: /\b(graph|chart|plot|visuali[sz]e|diagram)\b[^.?]*\b(sales?|revenue|takings|turnover|trends?)\b|\b(sales?|revenue|takings|turnover|trends?)\b[^.?]*\b(graph|chart|plot)\b/i, tool: 'sales_trend', args: (q) => { const m = q.match(/\b(\d{1,2})\s*weeks?\b/i); return { weeks: m ? Math.min(Math.max(Number(m[1]), 2), 26) : 13 } } },
  // A graph asked for with no subject is the sales trend: that is what a store most often wants drawn.
  { agent: 'sales', re: /\b(graphs?|charts?|plots?)\b/i, tool: 'sales_trend', args: { weeks: 13 } },
  // Outlook: what to expect. An item code in the question picks one item; without one it is the store's sales. Both are answered from a template, worked out in code.
  { agent: 'sales', re: /\b(forecast|outlook|expect(ed)?|projection|run out|runs out|how long will|will (it|they|we) last|next (few |\d+ )?weeks?|coming weeks?|demand)\b[^.?]*\b(?:[A-Za-z]{2,5}\d{3,6}|item\s+(?:no\.?\s*|number\s*|code\s*)?[A-Za-z0-9-]{3,14})\b|\b(?:[A-Za-z]{2,5}\d{3,6}|item\s+(?:no\.?\s*|number\s*|code\s*)?[A-Za-z0-9-]{3,14})\b[^.?]*\b(forecast|outlook|expect(ed)?|run out|runs out|next (few |\d+ )?weeks?|demand)\b/i, tool: 'item_outlook', args: (q) => { const m = q.match(/\b([A-Za-z]{2,5}\d{3,6})\b/) ?? q.match(/\bitem\s+(?:no\.?\s*|number\s*|code\s*)?([A-Za-z0-9-]{3,14})\b/i); return m ? { item_code: m[1].toUpperCase() } : {} } },
  { agent: 'sales', re: /\b(forecast|outlook|projection|expected sales|next (13|thirteen|few|\d+) weeks?|coming weeks?|next quarter|next month)\b|\b(?:will|would)\s+we\s+sell\b/i, tool: 'sales_outlook', args: {} },
  { agent: 'orders', re: NEEDS_ORDERING, tool: 'get_orders', args: {} },
  // How the app itself is used (by store): application analytics, not sales. "By store" is only a grouping word; the subject decides the metric.
  { agent: 'analytics', re: APP_USAGE, tool: 'analytics_by_store', args: (q) => ({ days: /\bmonth\b|\b30 days\b/i.test(q) ? 30 : /\btoday\b|\byesterday\b|\b24 hours\b/i.test(q) ? 1 : 7 }) },
  // A sales report, or sales grouped or filtered: the grouping and the filters are read from the words by the tool.
  { agent: 'sales', re: /\bsales? report\b|\breport\b.*\bsales?\b|\bbreak ?down\b|\bby (store|shop|vendor|supplier|category|division|status)s?\b|\b(vendors?|suppliers?|categor(y|ies)|divisions?)\b|\b(which|what|best|worst|top|bottom)\b[^.?]*\b(stores?|shops?)\b|\b(compare|rank)\b[^.?]*\b(stores|shops)\b/i, tool: 'get_sales_report', args: {} },
  // The lowest and the best sellers of the latest week.
  { agent: 'sales', re: /\b(least|lowest|worst|slowest|poorest)[- ]?(sell\w*|so(ld|ild|lid)\b|perfor\w*)/i, tool: 'get_item_sales', args: { order: 'lowest' } },
  { agent: 'sales', re: /\b(best|top|most)[- ]?(sell\w*|sold)\b|\bbsold\b|\btop (\d+ )?items?\b/i, tool: 'get_item_sales', args: {} },
  // Sales over a month.
  { agent: 'sales', re: /^(?!.*\b(compar\w*|versus|vs\.?|why|trend\w*)\b).*(\b(sales?|sell|sold|takings|revenue)\b.*\b(this|last) month\b|\b(this|last) month(?:'s)?\b.*\b(sales?|takings|revenue)\b)/i, tool: 'get_sales_report', args: {} },
  // Sales analyst: what moved (items), the direction over time, and a comparison with the week before and last year. These need reasoning in words, so no template: a model writes it up from the code-made figures.
  { agent: 'sales', re: /\b(movers?|risers?|fallers?|drove|driving|drivers?)\b|\bwhich items?\b.*\b(moved|up|down|rose|fell|grew|dropped|changed)\b|\bbiggest (gain|drop|change)s?\b/i, tool: 'item_movers', args: {} },
  { agent: 'sales', re: /\btrend(ing|s)?\b|\b(over|across) the (last|past) (few |\d+ )?weeks\b|\blast (\d+|few) weeks\b|\bweek by week\b|\brecent weeks\b/i, tool: 'sales_trend', args: weeksIn },
  { agent: 'sales', re: /\b(compar\w*|versus|vs\.?|against|difference|changed?|why|how come|dropped?|fell|rose|better|worse|down on|up on)\b/i, tool: 'compare_weeks', args: {} },
  { agent: 'sales', re: /\b(last|previous) week\b.*\bsales?\b|\bsales?\b.*\b(last|previous) week\b|\b(?:sell|sold|selling|bring(?:s|ing)? in|brought in)\b[^.?]*\b(?:last|previous|this) week\b/i, tool: 'get_sales_report', args: { week: 'latest' } },
  { agent: 'sales', re: /\bsales?\b.*\bthis week\b|\bthis week\b.*\bsales?\b/i, tool: 'get_sales_report', args: { week: 'latest' } },
  // "what are my sales", with nothing more, means the latest week.
  { agent: 'sales', re: /^\s*(?:(?:what|how)(?:'s|’s| is| are| was| were)?|show(?: me)?|tell me)\s+(?:my|our|the)\s+sales\s*[?.!]*\s*$/i, tool: 'get_sales_report', args: { week: 'latest' } },
  { agent: 'sales', re: /\baverage\b.*\bsales?\b|\bsales?\b.*\baverage\b/i, tool: 'avg_sales', args: {} },
  // Quote supporter: lookups of what is saved. A number-like token picks one document; wording picks a list. Anything else goes to the small model.
  { agent: 'quotes', re: new RegExp(`\\b(?:enough|in stock|available|stock|cover|supply)\\b[^.?]*\\b(?:quote|invoice|order|document)\\b[^.?]*?${DOC_NO}|\\b(?:quote|invoice|order|document)\\b[^.?]*?${DOC_NO}[^.?]*\\b(?:enough|in stock|available|stock|cover|supply)\\b`, 'i'), tool: 'check_quote_stock', args: docNumber },
  { agent: 'quotes', re: new RegExp(`\\b(?:quote|invoice|order|document)\\s*(?:no\\.?|number|#)?\\s*:?\\s*${DOC_NO}\\b`, 'i'), tool: 'get_quote', args: docNumber },
  // How the quote screens work, then documents holding one supplier's items (the supplier number is read from the question, never guessed: without one the tool asks).
  { agent: 'quotes', re: howTo(QUOTE_HELP), tool: 'quote_help', args: about },
  { agent: 'quotes', re: /\b(supplier|vendor)s?\b/i, tool: 'find_quotes', args: (q) => { const m = q.match(/\b(?:supplier|vendor)\s*(?:no\.?|number|#|code)?\s*:?\s*([A-Za-z]{1,6}\d{1,6})\b/i); return { ...(/\bcustomer orders?\b/i.test(q) ? { doc_type: 'Customer Order' } : {}), supplier: m ? m[1].toUpperCase() : '' } } },
  { agent: 'quotes', re: /^\W*(?:show|open|read|find|get|give)\s+(?:me\s+)?(?:the|that|this|a|my)\s+(?:quote|invoice)\W*$/i, tool: 'get_quote', args: {} },
  { agent: 'quotes', re: /\boverdue\b/i, tool: 'find_quotes', args: { only: 'overdue' } },
  { agent: 'quotes', re: /\bexpired?\b|\bpast (their|its|the) valid/i, tool: 'find_quotes', args: { only: 'expired' } },
  { agent: 'quotes', re: /\b(unpaid|outstanding|owing|owed|balance (due|owing))\b/i, tool: 'find_quotes', args: { only: 'unpaid' } },
  { agent: 'quotes', re: /\b(open|pending|current|waiting)\b[^.?]*\bquotes?\b|\bquotes?\b[^.?]*\b(open|pending|waiting)\b/i, tool: 'find_quotes', args: { doc_type: 'Quote', status: 'open' } },
  { agent: 'quotes', re: /\b(summary|overview|how many|snapshot)\b[^.?]*\b(quotes?|invoices?|customer orders?)\b|\b(quotes?|invoices?)\b[^.?]*\b(summary|overview|how many)\b/i, tool: 'quote_summary', args: {} },
  { agent: 'quotes', re: /\bcustomer orders?\b/i, tool: 'find_quotes', args: { doc_type: 'Customer Order' } },
  // Planner: a reminder is DRAFTED from the whole request (the tool reads the words and the date in code); the list; and what to do today.
  { agent: 'planner', re: /\bremind me\b|\b(set|add|create|make)\s+(me\s+)?(a\s+|an\s+)?reminder\b/i, tool: 'draft_reminder', args: (q) => ({ text: q.slice(0, 300) }) },
  { agent: 'planner', re: /\breminders?\b/i, tool: 'my_reminders', args: {} },
  { agent: 'planner', re: /\bwhat (should|do) (i|we)\b|\b(my day|to-?do|agenda|priorit\w+|focus)\b|\btoday\b/i, tool: 'daily_brief', args: {} },
  { agent: 'planner', re: new RegExp(`${OVERVIEW.source}|${HOW_DOING.source}`, 'i'), tool: 'daily_brief', args: {} },
  { agent: 'labels', re: howTo(LABEL_HELP), tool: 'label_help', args: about },
  { agent: 'labels', re: /\b(waiting|queued?|to print|needs? printing|price updates?)\b/i, tool: 'labels_waiting', args: {} },
  { agent: 'labels', re: /\blabel\b/i, tool: 'list_label_types', args: {} },
  { agent: 'analytics', re: /\bflagged\b/i, tool: 'flagged_logins', args: (q) => ({ hours: /\bweek\b|\b7 days\b/i.test(q) ? 168 : 24 }) },
  { agent: 'orders', re: /\b(?:about to|going to|gonna|likely to|might|could|will)\s+run out\b|\brunning (?:low|out|short)\b|\bwhat have i got the least\b|\bwhat(?:'s| is)\s+(?:critical|urgent)\b|\bneeds? (?:help|attention) with stock\b/i, tool: 'stock_by_items', args: { cover_below: 3, sold_only: 1, sort: 'cover' } },
  { agent: 'orders', re: /\bwhat(?:'s| is)\s+on order\b|\bon order\s+(?:at the moment|right now|currently)\b/i, tool: 'get_orders', args: { status: 'ordered' } },
  { agent: 'orders', re: /\bordered\b/i, tool: 'get_orders', args: { status: 'ordered' } },
  { agent: 'orders', re: /\b(stock|on hand)\b/i, tool: 'get_stock', args: {} },
  { agent: 'orders', re: /\b[A-Za-z]{1,5}\d{1,6}\b[^.?]*\b(?:left|remaining|have|got|in hand|hold)\b|\b(?:left|remaining)\b[^.?]*\b[A-Za-z]{1,5}\d{1,6}\b/i, tool: 'get_stock', args: {} },
]

export function rulePlan(q: string, agent: AgentRow, hasTemplate: (tool: string) => boolean): Plan | null {
  const r = RULES.find((x) => x.agent === agent.agent && x.re.test(q) && agent.allowed_tools.includes(x.tool))
  return r ? { tool: r.tool, args: typeof r.args === 'function' ? r.args(q) : r.args, narrate: hasTemplate(r.tool) ? 'template' : 'model', by: 'rule' } : null
}

// Where fetching something anyway gave an answer about the wrong thing, the planner may say that nothing fits.
const mayDecline = (a: AgentRow) => a.agent !== 'ops' // the manuals are searched, and say themselves when they hold nothing

/** Small model plans from the question only. Its answer is validated: only this agent's own tools, only simple string/number parameters. */
export async function modelPlan(q: string, agent: AgentRow, gw: GatewayOpts, hasTemplate: (tool: string) => boolean, paramsOf?: (tool: string) => Record<string, { type?: string }>): Promise<Plan | null> {
  // Each tool is listed with the parameters it has, so a small model does not borrow another tool's (live test 2026-11-25: sales_trend asked for week and status)
  const toolList = agent.allowed_tools.map((t) => { const ps = Object.keys(paramsOf?.(t) ?? {}); return `${ps.length ? `${t}(${ps.join(', ')})` : t}${USE_CASES[t] ? `: ${USE_CASES[t].answers}` : ''}` }).join('; ')
  const res = await callModel('router-small', {
    messages: [
      { role: 'system', content: `Choose one tool for the question. Tools: ${toolList}.${mayDecline(agent) ? ' If none of them would answer what was asked, or the question is unclear, reply {"tool":"none"}.' : ''} Use only the parameters listed for the tool you choose. Reply with JSON only: {"tool":"<name>","args":{}}. Use week "latest" or "previous", status "open", "copied", "ordered" or "received" when relevant. For check_space give width_mm, depth_mm and height_mm in millimetres (convert metres and centimetres) and items as "CODE:qty,CODE:qty". Add levels for the number of shelves in a shelf unit or cupboard, and uncertainty_pct only when the question says the size was measured from a photo. For find_items or the manuals give a short query. No other text.` },
      { role: 'user', content: q },
    ],
    maxTokens: 60,
  }, gw)
  if (!res.reply) return null
  const m = res.reply.content.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as { tool?: unknown; args?: unknown }
    if (j.tool === 'none' && mayDecline(agent)) return { tool: 'none', args: {}, narrate: 'template', by: 'model' }
    if (typeof j.tool !== 'string' || !agent.allowed_tools.includes(j.tool)) return null
    return { tool: j.tool, args: cleanArgs(j.args, paramsOf?.(j.tool)), narrate: 'model', by: 'model' }
  } catch { return null }
}

/** A model's arguments, held to what the chosen tool takes: anything else it added is dropped, and a value of the wrong kind is converted or dropped (it can only narrow the call, never widen it). */
export function cleanArgs(raw: unknown, own?: Record<string, { type?: string }>): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  for (const [k, v] of Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>)) {
    if (typeof v !== 'string' && typeof v !== 'number') continue
    if (!own) { args[k] = v; continue }
    if (!(k in own)) continue
    if (own[k].type === 'number') { const n = typeof v === 'number' ? v : /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN; if (Number.isFinite(n)) args[k] = n } else args[k] = String(v)
  }
  return args
}
