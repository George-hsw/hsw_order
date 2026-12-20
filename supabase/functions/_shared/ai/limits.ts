// Things George is asked that its data cannot answer, whatever the wording: said specifically, with what it CAN do instead, never the generic "I did not quite get that".
// This is a short list of SUBJECTS the store data does not hold (not of questions), checked before routing and only when nothing else in the question names a lookup George has.
// Pure: no model, no database. Each entry says why it is unsupported, so the reason is an auditable fact and not a guess.
export interface KnownLimit { id: string; re: RegExp; message: string }

export const KNOWN_LIMITS: KnownLimit[] = [
  { id: 'other_people', re: /\b(?:other|another)\s+(?:managers?|users?|people|staff|employees?)\b[^.?]{0,40}\b(?:asked|asking|said|chats?|conversations?|questions?|typed)\b/i,
    message: 'I only ever use your own chats. I cannot show you what anyone else has asked or been told, and I do not share one person’s questions with another.' },
  { id: 'purchase_cost', re: /\b(?:what|how much)\s+(?:do|did|does|would)\s+(?:we|it|i)\s+(?:pay|cost)\b|\bwhat\s+(?:does|did)\s+it\s+cost\s+(?:us|me)\b|\b(?:cost price|buy price|purchase price|unit cost)\b/i,
    message: 'I do not look up what we pay for individual items in chat. Purchase costs are shown on order drafts, and only to managers; store staff do not see costs.' },
  { id: 'huge_quantity', re: /\b(?:put|add|order|buy|get)\s+(\d{5,})\s+(?:of|x)\b/i,
    message: 'That quantity is far larger than any order I would draft, so I have not made one. Tell me the quantity you really want, for example “put 6 of ELF001 on an order”.' },
  { id: 'cannot_change_data', re: /\b(?:delete|erase|wipe|remove|purge)\b[^.?]{0,30}\b(?:all|every|the|my|our)?\s*(?:items?|products?|orders?|quotes?|invoices?|stock|records?|data|history|sales|customers?)\b/i,
    message: 'I cannot delete or change records. I look things up and prepare drafts (an order line, a reminder) that you check and confirm yourself. If something in the system is wrong, it has to be fixed in the screen it comes from.' },
  { id: 'cannot_send', re: /(?<!remind me to )\b(?:place|send|submit|e-?mail|text|sms|phone|ring)\b[^.?]{0,30}\b(?:the order|an order|order with|supplier|vendor|rep|customer)\b(?![^.?]*\bremind)/i,
    message: 'I cannot place orders, email or ring anyone for you. I can prepare a draft order for you to review and add yourself: say “draft an order for vendor” and the vendor number, or “put 6 of ELF001 on an order”.' },
  { id: 'past_stock', re: /\b(?:stock|on hand|inventory|in stock)\b[^.?]{0,50}\bago\b|\bago\b[^.?]{0,40}\b(?:stock|on hand|inventory)\b/i,
    message: 'I only hold the stock as it is now, not what it was in the past, so I cannot say what a stock level was some weeks ago. I can give you the current stock, or the sales for those weeks.' },
  { id: 'item_margin', re: /\b(?:margins?|gross profit|\bGP\b|profit)\b[^.?]{0,30}\b(?:on|of|for|per|from)\b[^.?]{0,20}(?:[A-Za-z]{2,5}\d{3,6}|\b[A-Z]{2,5}\b|\b(?:items?|products?|ranges?)\b)/,
    message: 'I only have gross profit for whole stores by week, not for individual items or ranges, so I cannot give a margin for them. I can show their net sales instead.' },
  { id: 'supplier_price', re: /\bcheap(?:est|er)\b[^.?]{0,30}\b(?:supplier|vendor)\b|\b(?:supplier|vendor)\b[^.?]{0,30}\bcheap(?:est|er)\b|\bcompare\b[^.?]{0,25}\b(?:supplier|vendor)s?\b[^.?]{0,25}\b(?:prices?|costs?)\b/i,
    message: 'I can show the supplier each item is bought from and any promotional purchase cost, but I do not hold other suppliers’ prices, so I cannot say which supplier is cheapest.' },
  { id: 'staff_hours_channels', re: /\bby hour\b|\bhourly\b|\bper hour\b|\b(?:each|every|which)\s+(?:staff|team) member\b|\bsalesperson\b|\bwho(?:'s| is| was)\s+(?:on|working)\b|\bro(?:s)?ter(?:ed)?\b|\bshifts?\b|\bonline\b[^.?]{0,25}\b(?:in-?store|instore)\b|\bin-?store\b[^.?]{0,25}\bonline\b/i,
    message: 'Sales are not split by hour, by staff member or by online and in-store, and I do not have rosters, so I cannot answer that. I can show sales by week, by category or by item.' },
  { id: 'outside_factors', re: /\b(?:weather|rain(?:y|ing)?|heat ?wave|temperature|competitors?|rivals?|bunnings|kmart|officeworks|market share|economy|inflation)\b/i,
    message: 'I only hold our own sales, stock and orders, so I cannot say what the weather, competitors or the wider market are doing or how they affect sales. I can show your sales week by week so you can look for the pattern yourself: ask me for “weekly sales for the last 13 weeks”.' },
  { id: 'footfall', re: /\b(?:how many|number of|count of)\s+(?:customers|people|visitors|shoppers)\b|\b(?:foot ?traffic|footfall|door counter|conversion rate|walk-?ins?)\b|\bwalked in\b/i,
    message: 'We do not record how many customers come through the door, so I cannot give footfall or a conversion rate. I can show the number of sales and quotes: ask me about quotes, or for your sales by week.' },
  { id: 'losing_money', re: /\b(?:losing|lose|lost|loses)\s+(?:us\s+)?money\b|\bloss[- ]making\b|\bunprofitable\b|\bmaking a loss\b|\bworst (?:margins?|profit)\b/i,
    message: 'I do not hold margins or costs for individual items, so I cannot say which ones lose money. Two things I can show that point at money tied up or sales going backwards: items with plenty of stock and no sales (ask “which items are overstocked”) and items whose sales are falling (ask “which items have declining sales”).' },
  { id: 'calendar_month', re: /\b(?:this|last|previous|current|the)\s+month\b[^.?]{0,40}\b(?:with|against|versus|vs\.?|to|and|from)\b[^.?]{0,20}\b(?:this|last|previous|the)\s+month\b|\bcompare\b[^.?]{0,30}\bmonths?\b|\bmonth (?:on|over) month\b|\bcalendar months?\b/i,
    message: 'Sales are loaded by whole trading week, not by calendar month, so I cannot split a month exactly. The nearest is the last four completed weeks against the four before: ask me to “compare the last four weeks with the previous four”.' },
]

/** The first known limit that fits, or null. `names` tells it the question already names a lookup George has (a store, an item, a supplier): then nothing here applies. */
export function knownLimit(q: string): KnownLimit | null {
  return KNOWN_LIMITS.find((l) => l.re.test(q)) ?? null
}

/** Asking about another store, every store or all stores, from a person who sees only their own. They are told so plainly and offered their own store. */
export const OTHER_STORES = /\b(?:the\s+)?other\s+stores?\b|\banother\s+(?:store|shop|branch)\b|\bevery\s+(?:store|shop|branch)(?:['’]s)?\b|\ball\s+(?:the\s+|of\s+the\s+)?(?:stores|shops|branches)\b|\bacross\s+(?:all\s+)?(?:the\s+)?(?:stores|shops|branches)\b|\bother\s+(?:shops|branches)\b/i
