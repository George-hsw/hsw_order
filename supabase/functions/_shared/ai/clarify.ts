// What George says when it cannot act on a message: the SPECIFIC thing missing, not a generic "I did not quite get that". Pure: no model, no database.
import { continuesChat } from './followup.ts'
import { UNCLEAR } from './router.ts'
import { extractConstraints } from './constraints.ts'

export const WHICH_ITEM = 'Give me the item code and the quantity, for example “put 6 of ELF001 on an order”. Which item and how many?'
export const NO_CONTEXT = 'I do not have an earlier question in this chat to carry on from. For example “sales of items starting with ELF over the last 8 weeks” or “which items are low on stock”. What would you like to look up?'
export const NO_LIST = 'I do not have a list of items from the earlier answer to apply that to, so I will not guess one. Tell me the range, for example “items starting with ELF”, or a supplier’s vendor number, and I will use it.'
export const WHICH_VENDOR = 'I draft orders one supplier at a time. Give me its vendor number, for example “draft an order for vendor ELFV01”. Which supplier is it for?'
export const WHICH_ORDER = 'I do not keep a standing order. Give me an item and quantity (“put 6 of ELF001 on an order”) or a vendor number (“draft an order for vendor ELFV01”). Which item, or which supplier?'
export const WHICH_SUPPLIER = 'Give me its vendor number (for example “products from supplier ABC001”) and I will list that supplier’s items. Which supplier?'

/** The reply for a message no lookup fits. `hasHistory`: this chat already has questions to carry on from. */
export function unclearFor(message: string, hasHistory: boolean): string {
  if (/^\W*(?:re-?order|order|add|put|get|buy)\s+(?:it|that|this|them|those|these|one|some|more)\b/i.test(message) && !hasHistory) return WHICH_ITEM
  // "put 6 on order", "order the usual": an order with no item and no supplier.
  if (/^\W*(?:(?:re-?order|order|add|put|get|buy)\s+(?:\d+\s+)?(?:on|to|onto)\s+(?:the\s+|an?\s+)?order|order\s+(?:the\s+)?(?:usual|same as (?:last|usual)(?: time)?|regulars?))\W*$/i.test(message)) return WHICH_ORDER
  if (/\b(?:items?|products?|stock|everything|anything|lines)\b[^.?]*\b(?:from|of|by)\s+(?:a |the |that |this |one )?(?:specific |particular |certain )?(?:supplier|vendor)\b|\b(?:that|this|the same)\s+(?:supplier|vendor)\b/i.test(message) && !/\b(?:supplier|vendor)\s+(?:no\.?\s*|number\s+|#\s*)?[A-Za-z]{0,5}\d{3,8}\b/i.test(message)) return WHICH_SUPPLIER
  // A message that names its own item or range (a code in capitals) is not a continuation, whatever words it starts with.
  if (!hasHistory && continuesChat(message) && !/\b[A-Z]{2,}[A-Z0-9]*\b/.test(message)) return NO_CONTEXT
  // "Only those with fewer than five", "the same ones": it points at a list the chat does not hold (the last answer was a whole-store figure, or there was none). Say exactly that.
  if (hasHistory && /\b(?:those|these|them|the same (?:items|ones|products)|that (?:list|range|lot|set))\b/i.test(message) && !/\b[A-Z]{2,}[A-Z0-9]*\b/.test(message)) return NO_LIST
  // A message that names something but asks nothing: say what was understood and ask the one thing missing, not a generic apology.
  const c = extractConstraints(message)
  const named = c.exactCodes[0] ?? c.items.find((f) => !f.implicit)?.value
  if (named && !c.intent && /^\W*[A-Za-z0-9 -]{2,24}\W*$/.test(message)) return `I have “${named.toUpperCase()}”. What would you like to know about it: its sales, its stock, or what to reorder?`
  return UNCLEAR
}
