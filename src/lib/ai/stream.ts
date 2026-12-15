// How George's answer reaches the screen. The server streams its steps as they happen (which tool is running, when the data is back), and sends the
// answer text only after the checks have passed: a figure the data does not support must never be on screen, even for a moment. So the text is
// revealed progressively here, from text that is already checked, and the steps are shown while the person waits.
import type { GeorgeEvent } from './chat'

const LABELS: Record<string, string> = {
  get_sales_report: 'Looking at your sales',
  avg_sales: 'Working out your averages',
  get_item_sales: 'Looking at item sales',
  get_orders: 'Looking at your orders',
  get_stock: 'Checking your stock',
  find_items: 'Searching the catalogue',
  check_space: 'Checking the fit',
  draft_order: 'Drafting your order',
  promo_buys: 'Finding the best promo buys',
  labels_waiting: 'Checking the labels to print',
  label_help: 'Looking at how Labels works',
  quote_help: 'Looking at how invoices work',
  latest_manual: 'Reading the manuals',
  analytics_by_store: 'Looking at the analytics',
  flagged_logins: 'Checking sign-ins',
}

/** What to tell the person while they wait, or null when an event changes nothing they should see. */
export function statusFor(e: GeorgeEvent): string | null {
  if (e.type === 'start') return e.agent ? 'Working out what you need' : null
  if (e.type === 'tool_start') return `${LABELS[e.tool] ?? 'Looking at your data'}`
  if (e.type === 'tool_end') return 'Checking and writing the answer'
  return null
}

/** About a second for a typical answer: long answers are not slower to start reading, short ones are not rushed past. */
export const FRAMES = (len: number) => Math.min(70, Math.max(20, Math.round(len / 2)))

/** How many characters to show after this frame: a step forward that ends on a word, so the screen never shows half a word. */
export function advance(shown: number, text: string): number {
  if (shown >= text.length) return text.length
  const step = Math.max(1, Math.ceil(text.length / FRAMES(text.length)))
  let next = Math.min(text.length, shown + step)
  while (next < text.length && !/\s/.test(text[next - 1]) && !/\s/.test(text[next])) next++
  return next
}
