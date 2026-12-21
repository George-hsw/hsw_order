// The business data catalogue (V10): what data George can reach, at what grain, how fresh it must be, who may see which part, and where it stops. It sits beside the capability
// registry (capabilities.ts: what each typed tool does) and the use-case catalogue (catalogue.ts: what each tool answers). Together they let the semantic planner and the
// "what can you do / why can't you" answers say something specific instead of "I did not get that". It describes; it never grants: access is the database's row-level security.
import { MAX_AGE_MS } from './policy.ts'

export interface Dataset {
  id: string
  /** In plain words, for staff. */
  title: string
  /** One row is one ... */
  grain: string
  /** The freshness class that bounds how old it may be (policy.ts MAX_AGE_MS). */
  freshness: 'stock' | 'sales' | 'orders' | 'default'
  /** Which stores' rows a person can see. */
  scope: 'own stores' | 'all stores (admin)' | 'shared'
  /** Fields only some roles see. */
  restricted?: string
  /** What it cannot answer: the honest edge. */
  limits: string[]
  /** The typed tools that read it. */
  tools: string[]
}

export const DATASETS: Dataset[] = [
  { id: 'store_stock', title: 'Store stock', grain: 'one item in one store', freshness: 'stock', scope: 'own stores', restricted: 'cost and margin: not shown to the store role', limits: ['no history of past stock levels', 'only the supplier recorded for the store'], tools: ['stock_by_items', 'get_stock', 'reorder_for_items', 'promo_buys', 'promo_risk', 'transfer_options'] },
  { id: 'sales_item_week', title: 'Item sales by week', grain: 'one item in one store in one completed week', freshness: 'sales', scope: 'own stores', limits: ['no hour-of-day', 'no customer or basket detail', 'no profit per item', 'no figures for weeks not yet uploaded: a missing week is named, never read as zero'], tools: ['sales_by_items', 'sales_series', 'get_item_sales', 'sales_compare', 'sales_breakdown', 'item_movers', 'item_outlook'] },
  { id: 'sales_weeks', title: 'Store sales by week', grain: 'one store in one week', freshness: 'sales', scope: 'own stores', restricted: 'gross profit: managers and above', limits: ['no per-item gross profit'], tools: ['get_sales_report', 'sales_trend', 'compare_weeks', 'avg_sales', 'sales_outlook'] },
  { id: 'sales_day', title: 'Daily store sales', grain: 'one store on one day', freshness: 'sales', scope: 'own stores', limits: ['only the latest days loaded'], tools: ['sales_day'] },
  { id: 'orders', title: 'Stock orders to suppliers', grain: 'one order, with its lines', freshness: 'orders', scope: 'own stores', limits: ['no supplier delivery dates beyond the order status'], tools: ['get_orders', 'draft_order'] },
  { id: 'documents', title: 'Quotes, invoices and customer orders', grain: 'one document', freshness: 'default', scope: 'own stores', limits: ['search by number, status, supplier; not by free text in notes'], tools: ['find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock'] },
  { id: 'stocktake', title: 'Stocktake counts', grain: 'one item in the store\'s latest count', freshness: 'default', scope: 'own stores', limits: ['latest count only'], tools: ['stocktake_gaps'] },
  { id: 'reminders', title: 'Your reminders', grain: 'one reminder', freshness: 'default', scope: 'own stores', limits: ['private to the person: never another person\'s'], tools: ['my_reminders', 'draft_reminder', 'daily_brief'] },
  { id: 'labels', title: 'Labels waiting to print', grain: 'one label list', freshness: 'default', scope: 'own stores', limits: ['counts and types, not the printed artwork'], tools: ['list_label_types', 'labels_waiting', 'label_help'] },
]

export const datasetOf = (tool: string): Dataset | undefined => DATASETS.find((d) => d.tools.includes(tool))
/** How old this dataset may be before George will not use it, in hours. */
export const maxAgeHours = (d: Dataset): number => Math.round((MAX_AGE_MS[d.freshness] ?? MAX_AGE_MS.default) / 3600_000)
/** What the data cannot do, for the tool a question needed: said with the question's own subject, so a refusal is specific. */
export const limitsFor = (tool: string): string[] => datasetOf(tool)?.limits ?? []

/**
 * A limit, said the same four ways every time (R-09): what was asked, what George does have, what is missing, and what it can do instead, plus what would have to change for the request to
 * work. The "have" part is read from the data catalogue (the dataset's own grain and limits), so it cannot drift from what the tools declare; the rest is the specific limit's own words.
 */
export interface LimitStory { asked: string; missing: string; instead: string; needs: string; tool: string }
export function explainLimit(s: LimitStory): string {
  const d = datasetOf(s.tool)
  const have = d ? `I do have ${d.title.toLowerCase()}.` : ''
  return [`You asked for ${s.asked}.`, s.missing, have, `What I can do instead: ${s.instead}`, `What it would take: ${s.needs}`].filter(Boolean).join(' ')
}
