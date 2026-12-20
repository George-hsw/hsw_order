// The capability registry: for every tool George has, what it answers about, at what grain, which restrictions the database itself applies, what it may do, and whether it carries costs.
// It is a SECOND statement of what the tools already declare, held to them by capabilities.test.ts, so a tool changed without its registry entry (or the reverse), a database function
// whose signature moved under the code that calls it, or an agent allowed a tool nothing implements, fails the build instead of failing a customer question.
export type Grain = 'store-week' | 'item-week' | 'item-store' | 'item' | 'store-day' | 'vendor' | 'order' | 'quote' | 'document' | 'none'
export interface Capability {
  domain: 'sales' | 'orders' | 'quotes' | 'labels' | 'security' | 'help' | 'assistant'
  grain: Grain
  /** The item restrictions the tool applies in the database (must equal Tool.filters). */
  filters: readonly ('prefix' | 'description')[]
  /** 'read' changes nothing; 'draft' saves something only the person can see and confirm; nothing here sends, orders or deletes. */
  effect: 'read' | 'draft'
  /** True when its rows can carry cost or margin (must equal ToolDef.costFields being set). */
  costs: boolean
}
const R = (domain: Capability['domain'], grain: Grain, extra: Partial<Capability> = {}): Capability => ({ domain, grain, filters: [], effect: 'read', costs: false, ...extra })
const BOTH = ['prefix', 'description'] as const

/** Only the tools whose answer depends on item restrictions, cost fields or saving something are spelled out; every other tool is a plain read and is checked as one. */
export const CAPABILITIES: Record<string, Capability> = {
  sales_by_items: R('sales', 'item-week', { filters: BOTH }),
  sales_series: R('sales', 'item-week', { filters: BOTH }),
  stock_by_items: R('orders', 'item-store', { filters: BOTH }),
  reorder_for_items: R('orders', 'item-store', { filters: BOTH, effect: 'draft', costs: true }), // with draft=1 it saves a draft (and, given a budget, reads costs)
}
/** The database functions each typed tool depends on, by name. Their signatures are read from the migrations by the drift test. */
export const RPCS: Record<string, readonly string[]> = {
  sales_by_items: ['ai_item_sales_filtered'],
  sales_series: ['ai_sales_series', 'ai_item_sales_filtered'],
  sales_breakdown: ['ai_sales_breakdown', 'ai_item_sales_filtered'],
  stock_by_items: ['ai_item_assortment'],
  reorder_for_items: ['ai_item_assortment', 'ai_item_weekly'],
}
