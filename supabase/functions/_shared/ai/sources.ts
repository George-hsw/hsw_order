// Citations: what every answer was built from. Worked out by code from the tools that actually ran, never written by a model, so a source can't be invented.
// The screen shows them under the answer. Ops answers also cite each manual passage as [n] inside the text (checked by the output guard).
import type { ToolResult } from './types.ts'

export interface Source { n: number; label: string; as_of: string | null; rows: number; detail: string[] }
export interface Used { tool: string; result: ToolResult }

/** Plain-language name of where a tool's data comes from. A tool not listed here is shown by its own name. */
export const SOURCE_LABEL: Record<string, string> = {
  compare_weeks: 'Weekly sales, this week against the week before and last year', sales_trend: 'Weekly sales over recent weeks', item_movers: 'Item sales, this week against the week before', item_outlook: 'Weekly item sales, stock and your cover target', sales_outlook: 'Weekly sales over the last 13 weeks',
  find_quotes: 'Saved quotes and invoices', get_quote: 'A saved quote or invoice and its payments', quote_summary: 'Saved quotes and invoices, counted', check_quote_stock: 'A saved quote and the store stock',
  daily_brief: 'Your quotes, invoices, orders, stock, sales and reminders', my_reminders: 'Your reminders', draft_reminder: 'What you asked to be reminded of',
  list_label_types: 'Label types for your store', labels_waiting: 'Labels waiting to print at your store', label_help: 'How the Labels screen works', quote_help: 'How quotes and invoices work',
  get_sales_report: 'Weekly sales report', avg_sales: 'Average weekly sales', get_item_sales: 'Item sales',
  get_orders: 'Orders', draft_order: 'Sales, stock and your store\'s ordering rules', get_stock: 'Store stock', find_items: 'Item catalogue', check_space: 'Item sizes and the space you gave',
  latest_manual: 'Operations manuals', latest_update: 'Operations updates', flagged_logins: 'Sign-in checks', analytics_by_store: 'App usage records',
}
const humanise = (t: string) => { const s = t.replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }

interface Passage { n?: number; doc_title?: string; version?: string; heading?: string }

/** One source per tool that returned data, in the order they ran. A tool called twice with different arguments is listed once per call. */
export function buildSources(used: Used[]): Source[] {
  return used.filter((u) => u.result.row_count > 0).map((u, i) => {
    const passages = u.result.rows as Passage[]
    const detail = passages.filter((p) => p && typeof p === 'object' && p.doc_title).map((p) => `[${p.n ?? ''}] ${p.doc_title}${p.version ? ` (version ${p.version})` : ''}${p.heading ? `, ${p.heading}` : ''}`.replace('[] ', ''))
    return { n: i + 1, label: SOURCE_LABEL[u.tool] ?? humanise(u.tool), as_of: u.result.as_of, rows: u.result.row_count, detail }
  })
}
