// What the person restricted, read from their own words BEFORE any plan exists, and the check that holds a plan to it.
// A plan compared only to itself cannot notice a dropped filter ("items starting with ELF" planned as a store-wide trend), so this reads the
// question on its own and every plan, from rules, a model, the cache or the tool loop, is checked against it before anything runs.
// Pure: no model, no database. Authorised scope never comes from here; it is the session's.
import { explainLimit } from './datacatalogue.ts'
import { itemsIn } from './catalogue.ts'
import { metricOnly } from './metrics.ts'
import type { Evidence } from './types.ts'

export type ItemOp = 'starts_with' | 'description_contains'
export interface ItemFilter { op: ItemOp; value: string; /** true when the range was not introduced by "starting with" (an upper-case "ELF items"). */ implicit: boolean }
export type Unsupported = 'prior_year_item' | 'item_gp' | 'window_days' | 'promo_flag'
/** What the person is asking for about the items: their sales, sales week by week, the stock list, or what to reorder. Undefined when no word says. */
export type Intent = 'sales' | 'series' | 'stock' | 'reorder'
/** Reviewed business thresholds. Overstock is a PROPOSED rule (stock lasting more than this many weeks at the recent rate, or not selling at all) until HSW signs it off; the answer says so. */
export const POLICY = { overstockWeeks: 26, rateWeeks: 13 }
export interface Constraints {
  items: ItemFilter[]
  /** Exact item codes named (ELF001). Kept apart from prefixes: a code is not a range. */
  exactCodes: string[]
  weeks?: number
  stock?: { op: 'lt' | 'lte'; n: number }
  excludeOnOrder: boolean
  /** Asks for the matching items that sold NOTHING (the assortment, not the sales rows). */
  zeroSales: boolean
  intent?: Intent
  /** "by category" / "by division" / "by supplier": a series per group. */
  groupBy?: 'category' | 'division' | 'vendor'
  onOrderOnly: boolean
  /** The range is the items that SOLD in the period (a sales answer was given for it), so a follow-up ("which of these should I reorder?") keeps exactly that subset. */
  soldOnly: boolean
  /** Weeks of cover (stock plus on order over the recent weekly rate) below which, or above which, an item is wanted. */
  coverBelow?: number
  coverAbove?: number
  overstock: boolean
  /** A supplier named by number ("supplier 12345"); a supplier named in words cannot be turned into a number here, so the person is asked. */
  vendor?: string
  /** Restrictions the data cannot honour for the items asked about. A plan for such a question is always blocked, never narrowed. */
  unsupported: Unsupported[]
  /** A word that restricts the items ("sales of elf items") but could be a code prefix, a brand or a range name. Never guessed: the person is asked. */
  ambiguous: string[]
  /** Limits a follow-up takes away ("drop the stock limit", "include the ones on order"). Only used while folding a chat; never stored. */
  drop?: Array<'stock' | 'on_order'>
}

/** What a tool says it can filter on. A tool without one cannot honour an item restriction. */
export interface FilterCaps { name: string; filters: readonly ('prefix' | 'description')[] }

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, twenty: 20, 'twenty-six': 26 }
const NUM = `(\\d{1,3}|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})`
const num = (s: string): number => (/^\d+$/.test(s) ? Number(s) : WORDS[s.toLowerCase()])

/** Whitespace, "last8", and spaced capitals ("E L F") settled; identifiers, negations, quantities and dates are left as typed. */
export function normalise(q: string): string {
  return q.normalize('NFKC').replace(/\s+/g, ' ').replace(/\b(last|past|previous|next)(\d)/gi, '$1 $2').replace(/\b[A-Z](?: [A-Z]){2,4}\b/g, (m) => m.replace(/ /g, ''))
    // Typing slips around a range: "atarting with", "strating with", "starting withHSW".
    .replace(/\b(?:[a-z]tarting|s[a-z]arting|strating|startng|statring|sarting)\b(?=\s*with)/gi, 'starting').replace(/\b([Ww]ith)([A-Z0-9]{2,12})\b/g, '$1 $2').trim()
}

/** Capitalised letters that are not a range of item codes. */
const ACRONYMS = new Set(['AUD', 'USD', 'NSW', 'VIC', 'QLD', 'TAS', 'OK', 'VS', 'EOFY', 'EOM', 'YTD', 'MTD', 'WTD', 'FY', 'PM', 'AM', 'CSV', 'PDF', 'ID', 'UK', 'US', 'TV'])
const exactCodesIn = (q: string): string[] => itemsIn(q)
const STOP_UPPER = new Set(['ALL', 'ANY', 'MY', 'THE', 'OUR', 'NEW', 'OLD', 'TOP', 'AND', 'FOR', 'SKU', 'GP', 'LY', 'PO', 'TY', 'LS', 'HSW', 'AI', 'ETA', 'MOQ', 'GST'])
// Words that can stand before "items" without naming a range of items.
const GENERIC = new Set(['how', 'some', 'your', 'their', 'another', 'of', 'ones', 'whole', 'entire', 'full', 'lots', 'plenty', 'enough', 'no', 'out', 'stock', 'sales', 'all', 'any', 'every', 'each', 'my', 'our', 'the', 'these', 'those', 'this', 'that', 'top', 'best', 'worst', 'new', 'old', 'slow', 'fast', 'other', 'same', 'last', 'active', 'selected', 'specific', 'particular', 'certain', 'popular', 'promo', 'promotional', 'clearance', 'seasonal', 'sold', 'unsold', 'high', 'low', 'blocked', 'those', 'which', 'what', 'many', 'few', 'more', 'most', 'less', 'least', 'big', 'small', 'large', 'single', 'individual', 'discontinued', 'ranged', 'stocked', 'incoming', 'cheap', 'expensive', 'bestselling', 'top-selling', 'item', 'product', 'both', 'two', 'three', 'four', 'five', 'ten'])
const SUBJECT = '(?:items?|products?|range|lines?|stock|skus?|sales|stuff|things|numbers|figures|ones)'

// "starting with ELF", "starts with E L F", "beginning with the letters EL", "prefix ELF", "whose code starts with ELF"
const PREFIX = /\b(?:start(?:s|ing)?|begin(?:s|ning)?)\s+with\s+(?:the\s+)?(?:letters?\s+|code\s+|prefix\s+)?["“']?((?:[A-Za-z0-9] ){1,4}[A-Za-z0-9](?![A-Za-z0-9])|[A-Za-z0-9-]{1,12})|\bprefix\s+["“']?((?:[A-Za-z0-9] ){1,4}[A-Za-z0-9](?![A-Za-z0-9])|[A-Za-z0-9-]{1,12})/i
const DESC_QUOTED = /\b(?:contain(?:s|ing)?|mention(?:s|ing)?|(?:with|has|have|including))\s+["“']([^"”']{2,40})["”']/i
const DESC_WITH_IN = /\bwith\s+([A-Za-z0-9][A-Za-z0-9 -]{1,38}?)\s+in\s+(?:the|their|its)\s+(?:description|name|title)\b/i
const DESC_BARE = /\bcontain(?:s|ing)?\s+([A-Za-z0-9][A-Za-z0-9 -]{1,38}?)\s+in\s+(?:the|their|its)\s+(?:description|name|title)\b/i

export function extractConstraints(raw: string): Constraints {
  const q = normalise(raw)
  const items: ItemFilter[] = []
  const pm = q.match(PREFIX)
  if (pm) items.push({ op: 'starts_with', value: (pm[1] ?? pm[2]).replace(/\s+/g, '').replace(/^-+|-+$/g, '').toUpperCase(), implicit: false })
  const dm = q.match(DESC_QUOTED) ?? q.match(DESC_BARE) ?? q.match(DESC_WITH_IN)
  if (dm && (/\bdescriptions?\b|\bname\b|\btitle\b/i.test(q) || DESC_QUOTED.test(q))) items.push({ op: 'description_contains', value: dm[1].trim(), implicit: false })
  if (!items.some((i) => i.op === 'starts_with')) {
    const im = [...q.matchAll(new RegExp(`\\b([A-Z]{2,5})\\s+${SUBJECT}\\b`, 'g'))].map((m) => m[1]).find((w) => !STOP_UPPER.has(w))
    if (im) items.push({ op: 'starts_with', value: im, implicit: true })
  }
  const named = items.length ? null : q.match(/\b(?:of|for|on|about)\s+([A-Za-z][A-Za-z0-9]{1,11})\s+(?:items?|products?|range|stuff|things|lines)\b/i) ?? q.match(/\b([A-Za-z][A-Za-z0-9]{1,11})\s+(?:stuff|things)\b/i) ?? q.match(/^\W*(?!(?:total|net|gross|store|shop|week|weekly|daily|monthly|yearly|today|online|item|items|last|this|next|stock|sales|best|worst|top|low|high|new|old|all|any|my|our|the|your)\b)([a-z]{2,5})\s+(?:sales|stock|on hand)\b/)
  // A bare capitalised code-like word with no subject after it ("trend for ELF over 8 weeks") is asked about too: it might be a code prefix, a brand or a range, and the answer must not quietly become a whole-store figure.
  const bare = items.length || named ? null : q.match(/\b(?:of|for|on|about)\s+([A-Z]{2,5})\b(?!\s+(?:items?|products?|range))/)
  // Any other capitalised code-like word the question does not use as a range ("which store sold more ELF"): a restriction the words carry but no rule recognised. It is asked about,
  // never silently dropped (which would turn the question into a whole-store one). Skipped when the whole message is shouted, and for known acronyms.
  const letters = q.replace(/[^A-Za-z]/g, '')
  const shouted = letters.length > 0 && (q.replace(/[^A-Z]/g, '').length / letters.length) > 0.5
  const residual = items.length || named || bare || shouted ? null : (q.match(/(?<![A-Za-z0-9-])[A-Z]{2,5}(?![A-Za-z0-9-])/g) ?? []).find((w) => !STOP_UPPER.has(w) && !ACRONYMS.has(w) && !exactCodesIn(q).includes(w)) ?? null
  const ambiguous = named && !GENERIC.has(named[1].toLowerCase()) && !/\d/.test(named[1]) ? [named[1]] : bare && !STOP_UPPER.has(bare[1]) ? [bare[1]] : residual ? [residual] : []
  const exactCodes = itemsIn(q)
  // "less than two weeks of stock" is cover, not a period: read it first and take it out before the period is read.
  const coverM = q.match(new RegExp(`\\b(?:fewer|less|lower|under|below)(?:\\s+than)?\\s+${NUM}\\s+(?:weeks?|wks?)\\s+(?:of\\s+)?(?:stock|cover|supply|inventory)\\b`, 'i'))
  const coverMore = q.match(new RegExp(`\\b(?:more|over|above)(?:\\s+than)?\\s+${NUM}\\s+(?:weeks?|wks?)\\s+(?:of\\s+)?(?:stock|cover|supply|inventory)\\b`, 'i'))
  const qp = q.replace(coverM?.[0] ?? '\u0000', ' ').replace(coverMore?.[0] ?? '\u0000', ' ')
  const wm = qp.match(new RegExp(`\\b${NUM}\\s*(?:weeks?|wks?)\\b`, 'i'))
  // Filtered-item lookups count whole weeks, so for them "last month" is the last 4 completed weeks and "the last 3 months" 13 (the answer names the
  // exact dates). One named item keeps its calendar month ("November so far"), so this applies only when items are filtered (see the return).
  // "last month", "past 3 months", and "over 1 month" / "for a month" / "over two months" (a span of months up to now).
  const mm = qp.match(/\b(?:last|past|previous)\s+(?:(\d{1,2}|two|three|four|five|six)\s+)?months?\b/i) ?? qp.match(/\b(?:over|for|across|in)\s+(?:a|one|(\d{1,2}|two|three|four|five|six))\s+months?\b/i)
  const months = mm ? (mm[1] ? ({ two: 2, three: 3, four: 4, five: 5, six: 6 } as Record<string, number>)[mm[1].toLowerCase()] ?? Number(mm[1]) : 1) : 0
  const weeks = wm && Number.isFinite(num(wm[1])) ? num(wm[1]) : undefined
  const monthWeeks = months > 0 ? Math.min(Math.round((months * 52) / 12), 26) : undefined
  let stock: Constraints['stock']
  const place = '(?:units?\\s+)?(?:on hand|in stock|on the shelf|of stock|left)'
  const lt = q.match(new RegExp(`\\b(?:fewer|less|lower)\\s+than\\s+${NUM}\\s+${place}|\\b(?:under|below)\\s+${NUM}\\s+${place}`, 'i'))
  const lte = q.match(new RegExp(`\\b${NUM}\\s+or\\s+(?:fewer|less)\\s+${place}|\\bat\\s+most\\s+${NUM}\\s+${place}`, 'i'))
  if (lte) stock = { op: 'lte', n: num(lte[1] ?? lte[2]) }
  else if (lt) stock = { op: 'lt', n: num(lt[1] ?? lt[2]) }
  const excludeOnOrder = /\b(?:exclude|excluding|without|ignore|ignoring|except|leave out|leaving out|skip|skipping|drop|not including|other than|minus|remove)\b[^.?]{0,40}\b(?:on order|incoming|on po|inbound|on purchase order|already ordered|already been ordered)\b|\b(?:that|which|those|ones)\s+(?:are|is|were)(?:n['’]?t| not)\s+(?:already\s+)?(?:on order|ordered|on a po)\b|\b(?:no|nothing)\s+(?:stock\s+)?(?:on order|incoming)\b|\bnot\s+(?:the\s+)?(?:ones|items|those|anything)\s+(?:that(?:'s| are| is)\s+)?(?:already\s+)?(?:on order|incoming|on po)\b/i.test(q)
  const zeroSales = /\b(?:no|zero|without(?:\s+any)?|0)\s+sales\b|\b(?:did not|didn['’]?t|do not|don['’]?t|does not|doesn['’]?t|has not|hasn['’]?t|have not|haven['’]?t|had not|hadn['’]?t)\s+(?:have|has|had|get|got|make|made|record|recorded)\s+(?:any\s+)?sales\b|\bnothing\s+sold\b|\b(?:not|never|n['’]t)\s+(?:been\s+)?sold\b|\b(?:didn['’]?t|did not|haven['’]?t|have not)\s+(?:sell|sold)\b|\b(?:never|not|don['’]?t|doesn['’]?t|do not|does not)\s+(?:ever\s+)?(?:sell|selling|move|moving)\b|\bdead\s+stock\b|\bnon[- ]?moving\b|\bno\s+movement\b/i.test(q)
  const unsupported: Unsupported[] = []
  const itemWord = /\b(?:products?|items?|skus?|lines?|ranges?)\b/i.test(q)
  // These limits are about the data, not about a range of items, so they hold for a whole-store question too.
  if (/\b(?:gross profit|margins?)\b|\bGP\b/i.test(q) && itemWord && !/\bstores?\b/i.test(q)) unsupported.push('item_gp')
  if (/\b(?:exclud\w+|without|except|not including|ignor\w+|leave out)\b[^.?]{0,25}\b(?:promo\w*|on promotion|on special|specials?|clearance)\b/i.test(q)) unsupported.push('promo_flag')
  if (/\b(?:no|zero|without any|not)\s+(?:sales|sold)\b[^.?]{0,25}\b\d{1,3}[- ]days?\b|\b\d{1,3}[- ]days?\b[^.?]{0,25}\b(?:no|zero|without any)\s+sales\b/i.test(q)) unsupported.push('window_days')
  if (items.length) {
    if (/\b(?:last year|prior year|year (?:on|over) year|vs\.? ly|against ly)\b|\bLY\b/i.test(q)) unsupported.push('prior_year_item')
    if (/\b(?:gross profit|margins?)\b|\bGP\b/i.test(q) && !unsupported.includes('item_gp')) unsupported.push('item_gp')
  }
  const overstock = /\boverstock\w*|\bexcess (?:stock|inventory)\b|\btoo much (?:stock|inventory)\b/i.test(q)
  // A list of the items on order. "How many have we got on order" asks for a number about something already named, so it is not this.
  const onOrderOnly = !excludeOnOrder && /\b(?:incoming|inbound|on order|on po|on purchase orders?|coming in|arriving)\b/i.test(q) && (items.length > 0 || /\b(?:which|what|list|show|any|all)\b[^.?]*\b(?:products?|items?|lines?|skus?)\b/i.test(q) || /\b(?:which|any)\b[^.?]*\b(?:of\s+)?(?:those|these|them|the ones)\b|^\W*any\s+(?:on order|on po|incoming|coming in)\b/i.test(q))
  // "drop the stock limit", "include the ones on order": a follow-up that takes a limit away.
  const drop: NonNullable<Constraints['drop']> = []
  if (/\b(?:drop|remove|forget|lose|ignore|clear|take (?:off|away|out)|get rid of|without)\s+(?:the\s+)?(?:stock|on[- ]hand|quantity|qty)\s*(?:limit|filter|level|condition|rule|cut-?off|bit)?\b|\bany stock level\b/i.test(q)) drop.push('stock')
  if (/\b(?:include|bring back|add back|put back|keep in|with)\s+(?:the\s+)?(?:ones|items|those|anything|stuff|lines)?\s*(?:that are\s+|that's\s+|already\s+)*on order\b/i.test(q) && !excludeOnOrder) drop.push('on_order')
  // "just the ones under 3 weeks" after a question about weeks of cover: cover below 3 weeks, not a 3-week period. Only a short reply with nothing else in it.
  const coverShort = coverM ? null : q.match(new RegExp(`^\\W*(?:(?:just|only)\\s+)?(?:(?:the\\s+)?ones|those|them|items)?\\s*(?:with\\s+)?(?:fewer|less|lower|under|below)(?:\\s+than)?\\s+${NUM}\\s+(?:weeks?|wks?)(?:\\s+(?:left|to go))?\\W*$`, 'i'))
  // "which of those are low", "the low ones": low means under 3 weeks of cover (said in the answer), unless a number is given.
  const lowFollow = !coverM && !stock && /\b(?:are|is|getting|running|go(?:ing)?|look(?:ing)?)\s+low\b|\blow ones\b|\b(?:critical|urgent)\b/i.test(q) && !/\blow(?:est)?\s+(?:price|cost|sell\w*|sales)\b/i.test(q)
  const vm = q.match(/\b(?:supplier|vendor)\s+(?:no\.?\s*|number\s+|#\s*)?([A-Za-z]{0,5}\d{2,8})\b/i)
  const gm = q.match(/\bby\s+(category|categories|division|divisions|supplier|suppliers|vendor|vendors)\b/i)
  const groupBy = gm ? (/^categ/i.test(gm[1]) ? 'category' : /^div/i.test(gm[1]) ? 'division' : 'vendor') as Constraints['groupBy'] : undefined
  const intent: Intent | undefined = /\bhow many\b[^.?]{0,40}\b(?:should|do|shall|need|must)\s+(?:i|we)\s+(?:re-?)?order\b|\b(?:re-?order\w*|order more|should i (?:order|buy)|need (?:to be )?ordering|what to (?:order|buy)|restock|buy more|top up)\b/i.test(q) ? 'reorder'
    : /\b(?:trends?|weekly|week by week|by week|per week|each week|every week|over time|week on week|chart|graph|plot)\b/i.test(q) && (/\b(?:sales?|sold|selling|revenue|takings)\b/i.test(q) || !!items.length) ? 'series'
    : /\b(?:sales?|sold|sell(?:ing)?|revenue|takings|turnover|bring(?:s|ing)? in|brought in|numbers|figures)\b/i.test(q) && !(/\b(?:numbers|figures)\b/i.test(q) && !/\b(?:sales?|sold|sell(?:ing)?|revenue|takings|turnover|bring(?:s|ing)? in|brought in)\b/i.test(q) && weeks === undefined) ? 'sales'
    : /\b(?:stock|on hand|inventory|on order|incoming|inbound|cover|run(?:ning)? out|overstock\w*|excess|coming in|arriving)\b|\b(?:do|have|did)\s+(?:i|we)\s+(?:have|got)\b|\bhow (?:much|many)\b[^.?]{0,30}\b(?:left|in stock|do (?:i|we) have)\b/i.test(q) ? 'stock' : undefined
  // Stock that does not sell is a list of items in stock with no sales: a stock question, even though it says "sell".
  const intentFinal: Intent | undefined = zeroSales && !items.length && !exactCodes.length && intent !== 'reorder' ? 'stock' : intent
  return { items, exactCodes, weeks: coverShort ? undefined : weeks ?? (items.length || zeroSales ? monthWeeks : undefined), stock, excludeOnOrder, zeroSales, unsupported, ambiguous, intent: intentFinal, groupBy, onOrderOnly, soldOnly: intent === 'sales' && items.length > 0, overstock, vendor: vm?.[1]?.toUpperCase(), ...(drop.length ? { drop } : {}), ...(coverM ? { coverBelow: num(coverM[1]) } : coverShort ? { coverBelow: num(coverShort[1]), intent: 'stock' as const } : lowFollow ? { coverBelow: 3 } : {}), ...(coverMore ? { coverAbove: num(coverMore[1]) } : {}) }
}

const LIMIT_TEXT: Record<Unsupported, string> = {
  prior_year_item: explainLimit({ asked: 'item sales against last year', tool: 'sales_by_items', missing: 'I do not have last year’s sales for individual items, only for whole stores, so I cannot compare that range with last year.', instead: 'show it against its earlier weeks this year, or compare whole stores with last year.', needs: 'a full year of item sales history.' }),
  item_gp: explainLimit({ asked: 'gross profit by product', tool: 'sales_by_items', missing: 'I only have gross profit for whole stores by week, not for individual items or products, so I cannot rank or trend it by product.', instead: 'show net sales by product: ask me for the top products by sales.', needs: 'item gross profit loaded from LS.' }),
  window_days: 'Item sales are loaded by whole trading week, not by day, so I cannot do an exact number of days. The nearest I can do is a whole number of completed weeks, for example the last 13 weeks (91 days). Ask me again with weeks if you would like that.',
  promo_flag: 'The sales I hold do not say which sales were on promotion, so I cannot leave promotional products out of past sales. I can list the items on a current offer, or show sales for a range you name.',
}
export const clarifyText = (word: string): string => `Do you mean items with a code starting with “${word.toUpperCase()}”? Ask me for “sales of items starting with ${word.toUpperCase()}” and I will total them, or tell me what range you mean.`
/** Item-level sales cannot be run right now. Said plainly, with what to do; never begins with a phrase the answer check treats as a bare refusal. */
export const unavailableText = (why: string): string => why === 'switched_off'
  ? 'Totals for a group of items are switched off at the moment, so I have not given you a store-wide figure in their place. Ask again once they are switched back on, or ask for the whole store.'
  : why === 'missing'
    ? 'Totals for a group of items are not installed on this system yet, so I have not given you a store-wide figure in their place. Ask head office to finish the update, or ask for the whole store.'
    : 'Totals for a group of items have not been released to this assistant yet, so I have not given you a store-wide figure in their place. Ask head office to switch them on, or ask for the whole store.'
export const limitText = (u: Unsupported[]): string => u.map((x) => LIMIT_TEXT[x]).join(' ')

/** The earlier questions of a chat folded into what still applies. A question naming a new range starts fresh; one that only changes the period,
 *  threshold or exclusion ("actually 12 weeks", "exclude anything on order") keeps the range. Replayed from the chat's own history, never from the request. */
// A reply that only changes a period, a threshold or an exclusion, and names no range of its own, amends the range already being discussed.
const PATCH_OPENER = /^\s*(?:and|also|then|but|now|ok(?:ay)?|actually|only|just|exclude|excluding|without|except|instead|make (?:it|that)|change (?:it|that)|what about|how about|not|no|minus|leave|skip|drop|remove|keep|forget|include|plus)\b/i
export function isPatch(c: Constraints, message: string, isFollowUp: (q: string) => boolean): boolean {
  const refers = /\b(?:these|those|them|the same (?:items|ones)|that (?:range|list|set))\b/i.test(message)
  const changes = !!c.drop?.length || c.weeks !== undefined || !!c.stock || c.excludeOnOrder || c.zeroSales || c.onOrderOnly || c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock || c.intent !== undefined || !!c.groupBy
  return !c.items.length && changes && (refers || isFollowUp(message) || PATCH_OPENER.test(message))
}

/** The intent a follow-up carries. Words that only restate a limit ("on hand", "on order") do not turn a sales question into a stock one; a verb of its own (reorder, trend, sales) does. */
function patchIntent(c: Constraints): Intent | undefined {
  if (c.intent === 'stock') return c.stock || c.excludeOnOrder || c.onOrderOnly || c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock ? undefined : 'stock'
  return c.intent
}
/** A reply that swaps the range being discussed: "now ABC instead", "sorry I meant ELF not ABC". The new code replaces the old prefix; everything else already asked for stays. */
const SWAP = /^\s*(?:(?:[Ss]orry|[Oo]ops|[Nn]o|[Aa]ctually|[Oo]k(?:ay)?|[Aa]nd)[,.]?\s+)*(?:now\s+(?:try\s+|do\s+|show\s+)?|try\s+|switch to\s+|change (?:it|that) to\s+|[Ii] meant\s+|[Ii] mean\s+|make (?:it|that)\s+)(?:the\s+)?([A-Z][A-Za-z0-9-]{1,11})\b(?:\s+(?:not|instead of)\s+[A-Za-z0-9-]+|\s+instead)?\W*$/
export function swapRange(message: string): string | null {
  const m = message.trim().match(SWAP)
  if (!m) return null
  const v = m[1].toUpperCase()
  return STOP_UPPER.has(v) || /^(?:IT|THAT|THIS|THEM|TWELVE|EIGHT)$/.test(v) || /^\d/.test(v) ? null : v
}
export function foldConstraints(messages: string[], isFollowUp: (q: string) => boolean, from?: Constraints): Constraints {
  let state = from ?? extractConstraints('')
  for (const m of messages) {
    const c = extractConstraints(m)
    const swap = state.items.some((i) => i.op === 'starts_with') ? swapRange(m) : null
    if (swap) { state = { ...state, items: state.items.map((i) => (i.op === 'starts_with' ? { ...i, value: swap, implicit: false } : i)), exactCodes: [] }; continue }
    // "and the XELF ones?": a new range and no new question: the same question (sales, stock, period, limits) about the new range.
    if (state.items.length && c.items.length && c.intent === undefined && c.weeks === undefined && !c.stock && !c.excludeOnOrder && !c.zeroSales && isFollowUp(m)) { state = { ...state, items: c.items, exactCodes: c.exactCodes, ambiguous: c.ambiguous }; continue }
    // A measure on its own ("on hand?", "any on order", "cover?"): the same selection, asked about that measure. Sold-only and the period belong to a sales answer, so they are let go for a stock one.
    const mo = state.items.length && !c.items.length && !c.exactCodes.length ? metricOnly(m) : null
    if (mo) { state = { ...state, intent: mo.intent, ...(mo.intent === 'stock' ? { soldOnly: false, weeks: undefined, zeroSales: false } : {}), onOrderOnly: mo.extras?.onOrderOnly ? true : false }; continue }
    if (!(state.items.length && isPatch(c, m, isFollowUp))) { state = c; continue }
    state = {
      ...state, weeks: c.weeks ?? state.weeks, stock: c.drop?.includes('stock') ? c.stock : c.stock ?? state.stock, excludeOnOrder: c.drop?.includes('on_order') ? false : state.excludeOnOrder || c.excludeOnOrder, zeroSales: state.zeroSales || c.zeroSales,
      unsupported: [...new Set([...state.unsupported, ...c.unsupported])], intent: patchIntent(c) ?? state.intent, groupBy: c.groupBy ?? state.groupBy, onOrderOnly: state.onOrderOnly || c.onOrderOnly,
      coverBelow: c.coverBelow ?? state.coverBelow, coverAbove: c.coverAbove ?? state.coverAbove, overstock: state.overstock || c.overstock, soldOnly: state.soldOnly || c.intent === 'sales',
    }
  }
  return state
}

export type PlanCheck = { ok: true } | { ok: false; reason: string; message: string }
const refuse = (reason: string, message: string): PlanCheck => ({ ok: false, reason, message })

/**
 * Holds a plan to the question. `caps` is what the chosen tool can filter on (undefined: nothing).
 * Returns ok only when every restriction asked for is carried by the tool's own arguments. The caller must never run a blocked plan or fall back to a broader one.
 */
export function checkPlan(c: Constraints, tool: string, args: Record<string, unknown>, caps: FilterCaps | undefined): PlanCheck {
  if (c.items.length && c.unsupported.length) return refuse(`unsupported:${c.unsupported.join(',')}`, limitText(c.unsupported))
  const restricted = c.items.length > 0 || !!c.stock || c.excludeOnOrder || (c.zeroSales && c.items.length > 0) || c.onOrderOnly || c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock || (c.intent === 'series' && !!c.groupBy) || (c.zeroSales && c.intent === 'stock')
  if (!restricted) return { ok: true }
  const has = (k: string) => args[k] !== undefined && args[k] !== null && args[k] !== ''
  const can = caps ?? { name: tool, filters: [] as const }
  for (const f of c.items) {
    const key = f.op === 'starts_with' ? 'prefix' : 'description'
    const wants = f.op === 'starts_with' ? f.value.toUpperCase() : f.value.toLowerCase()
    const got = String(args[key] ?? '')
    if (!can.filters.includes(key) || (f.op === 'starts_with' ? got.toUpperCase() : got.toLowerCase()) !== wants) return refuse(`dropped:${key}`, `I cannot filter ${tool.replace(/_/g, ' ')} by ${f.op === 'starts_with' ? `item codes starting with ${f.value}` : `“${f.value}” in the description`} yet, so I will not give you a total for something else.`)
  }
  if (can.filters.length || caps) {
    if (c.weeks !== undefined && args.weeks !== c.weeks) return refuse('period', `You asked for ${c.weeks} weeks and that plan used ${has('weeks') ? args.weeks : 'another period'}, so I stopped rather than answer for the wrong weeks.`)
    if (c.stock) { const k = c.stock.op === 'lt' ? 'stock_below' : 'stock_at_most'; if (args[k] !== c.stock.n) return refuse('stock', 'That plan left out the stock limit you asked for, so I stopped rather than give you the wrong list.') }
    if (c.excludeOnOrder && !args.exclude_on_order) return refuse('on_order', 'That plan left out your request to exclude items on order, so I stopped rather than give you the wrong list.')
    if (c.onOrderOnly && c.intent === 'stock' && !args.on_order_only) return refuse('on_order_only', 'That plan left out your request for items that have stock on order, so I stopped rather than give you the wrong list.')
    if (c.coverBelow !== undefined && args.cover_below !== c.coverBelow) return refuse('cover', 'That plan left out the weeks of cover you asked for, so I stopped rather than give you the wrong list.')
    if ((c.coverAbove !== undefined || c.overstock) && args.cover_above === undefined) return refuse('cover', 'That plan left out the weeks of cover you asked for, so I stopped rather than give you the wrong list.')
    if (c.intent === 'series' && c.groupBy && args.group_by !== c.groupBy) return refuse('group', 'That plan left out the grouping you asked for, so I stopped rather than give you the wrong chart.')
    if (c.zeroSales && c.items.length && !args.no_sales) return refuse('zero_sales', 'That plan would list the items that sold, not the ones that did not, so I stopped rather than give you the wrong list.')
    return { ok: true }
  }
  return refuse('dropped:filter', 'That lookup cannot apply the limits you asked for (the stock level or items on order), so I will not give you an answer that ignores them.')
}

/** The tool arguments the constraints call for: the typed plan, never worded by a model. */
export function filteredSalesArgs(c: Constraints): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  for (const f of c.items) args[f.op === 'starts_with' ? 'prefix' : 'description'] = f.op === 'starts_with' ? f.value.toUpperCase() : f.value
  args.weeks = c.weeks ?? 8
  if (c.stock) args[c.stock.op === 'lt' ? 'stock_below' : 'stock_at_most'] = c.stock.n
  if (c.excludeOnOrder) args.exclude_on_order = 1
  if (c.zeroSales) args.no_sales = 1
  return args
}

/** Which agent owns each typed tool. A typed question goes to that agent, whatever the router first guessed. */
export const TYPED_AGENT: Record<string, 'sales' | 'orders'> = { sales_by_items: 'sales', sales_series: 'sales', stock_by_items: 'orders', reorder_for_items: 'orders' }

/**
 * The tool and arguments the question calls for, worked out from the typed constraints alone (never from a model's wording). Null when the question is not one of these:
 * the ordinary rules and models then plan it as they always did. A question that restricts the items is always typed; a whole-store question is typed only when it carries a
 * limit that the older tools cannot honour (cover, overstock, items on order, a grouped series).
 */
export function typedPlan(c: Constraints): { tool: string; args: Record<string, unknown> } | null {
  if (c.unsupported.length) return null
  // "how many of ELF001 should I order": named items (not a range) to reorder.
  if (c.items.length === 0 && c.exactCodes.length && c.intent === 'reorder') return { tool: 'reorder_for_items', args: { codes: c.exactCodes.join(',') } }
  // Named items and no range: the sales of exactly those codes over a period that was given ("XELF004 sales last twelve weeks"), or the stock of several at once.
  if (c.items.length === 0 && c.exactCodes.length && c.intent === 'sales' && c.weeks !== undefined) return { tool: 'stock_by_items', args: { codes: c.exactCodes.join(','), weeks: c.weeks } } // it lists units sold and sales over the weeks, for exactly these codes
  if (c.items.length === 0 && c.exactCodes.length > 1 && (c.intent === 'stock' || c.intent === undefined)) return { tool: 'stock_by_items', args: { codes: c.exactCodes.join(',') } }
  const wholeStore = c.items.length === 0
  const storeWideLimit = c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock || (c.onOrderOnly && c.intent === 'stock') || (c.intent === 'series' && !!c.groupBy)
    // "which items have stock but never sell", "dead stock": the whole store's items with stock on hand and no sales over the period.
    || (c.zeroSales && c.intent === 'stock')
    // A stock level or an exclusion of what is already on order is a limit the stock tools carry for the whole store as well as for a range of items.
    || ((c.intent === 'stock' || c.intent === 'reorder') && (c.excludeOnOrder || c.stock !== undefined))
  if (wholeStore && !storeWideLimit) return null
  const intent: Intent = c.intent ?? 'sales'
  const a: Record<string, unknown> = {}
  for (const f of c.items) a[f.op === 'starts_with' ? 'prefix' : 'description'] = f.op === 'starts_with' ? f.value.toUpperCase() : f.value
  if (c.vendor) a.vendor_no = c.vendor
  if (c.stock) a[c.stock.op === 'lt' ? 'stock_below' : 'stock_at_most'] = c.stock.n
  if (c.excludeOnOrder) a.exclude_on_order = 1
  if (intent === 'sales') {
    if (c.onOrderOnly || c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock) return { tool: 'stock_by_items', args: { ...a, weeks: c.weeks ?? 8, sold_only: 1, ...(c.onOrderOnly ? { on_order_only: 1 } : {}), ...(c.coverBelow !== undefined ? { cover_below: c.coverBelow } : {}), ...(c.coverAbove !== undefined ? { cover_above: c.coverAbove } : c.overstock ? { cover_above: POLICY.overstockWeeks } : {}) } }
    return { tool: 'sales_by_items', args: filteredSalesArgs(c) }
  }
  if (intent === 'series') return { tool: 'sales_series', args: { ...a, weeks: c.weeks ?? 8, ...(c.groupBy ? { group_by: c.groupBy } : {}) } }
  const sold = c.soldOnly || c.zeroSales
  const win = c.weeks !== undefined || sold ? { weeks: c.weeks ?? 8 } : {}
  if (intent === 'reorder') return { tool: 'reorder_for_items', args: { ...a, ...win, ...(c.soldOnly ? { sold_only: 1 } : {}) } }
  return { tool: 'stock_by_items', args: { ...a, ...win, ...(c.soldOnly ? { sold_only: 1 } : {}), ...(c.zeroSales ? { no_sales: 1, ...(wholeStore ? { in_stock_only: 1 } : {}) } : {}), ...(c.onOrderOnly ? { on_order_only: 1 } : {}), ...(c.coverBelow !== undefined ? { cover_below: c.coverBelow } : {}), ...(c.coverAbove !== undefined ? { cover_above: c.coverAbove } : c.overstock ? { cover_above: POLICY.overstockWeeks } : {}) } }
}

/**
 * The output gate: before a result, a chart, a sentence or a spoken word leaves, the question's own restrictions are compared with the EVIDENCE of what the tool actually
 * executed (not with the plan, which can only agree with itself). Every restriction asked for must be among the filters applied, and no restriction the person did not ask for
 * may be among them (a narrower answer is as wrong as a broader one). A mismatch blocks everything.
 */
export function gateEvidence(c: Constraints, ev: Evidence | undefined): PlanCheck {
  if (!ev) return refuse('no_evidence', 'That lookup did not say which items it covered, so I am not showing it.')
  const has = (field: string, op: string, value?: string) => ev.filters.some((f) => f.field === field && f.op === op && (value === undefined || f.value.toLowerCase() === value.toLowerCase()))
  const miss = (what: string) => refuse(`evidence:${what}`, `That answer did not apply ${what}, so I am not showing it.`)
  for (const f of c.items) {
    if (f.op === 'starts_with' ? !has('item_code', 'starts_with', f.value) : !has('description', 'contains', f.value)) return miss(f.op === 'starts_with' ? `the code starting with ${f.value}` : `“${f.value}” in the description`)
  }
  if (c.stock && !has('stock', c.stock.op, String(c.stock.n))) return miss(`the stock limit of ${c.stock.n}`)
  if (c.excludeOnOrder && !has('on_order', 'eq', '0')) return miss('your exclusion of items on order')
  if (c.onOrderOnly && c.intent === 'stock' && !has('on_order', 'gt')) return miss('your request for items on order')
  if (c.zeroSales && c.items.length && !has('sales', 'none')) return miss('your request for items with no sales')
  if (c.coverBelow !== undefined && !has('cover_weeks', 'lt', String(c.coverBelow))) return miss(`the ${c.coverBelow} weeks of cover`)
  if ((c.coverAbove !== undefined || c.overstock) && !has('cover_weeks', 'gt')) return miss('the weeks of cover')
  if (c.intent === 'series' && c.groupBy && !has('group_by', 'eq', c.groupBy)) return miss(`the grouping by ${c.groupBy}`)
  if (c.weeks !== undefined && ev.weeks.asked !== c.weeks && !(c.intent === 'stock' && !ev.filters.some((f) => f.field === 'sales'))) return refuse('evidence:period', `That answer covered ${ev.weeks.asked} weeks and you asked for ${c.weeks}, so I am not showing it.`)
  // Nothing narrower than asked: a restriction in the evidence that the question does not carry.
  const extra = ev.filters.find((f) => (f.field === 'item_code' && f.op === 'starts_with' && !c.items.some((i) => i.op === 'starts_with' && i.value.toUpperCase() === f.value.toUpperCase()))
    || (f.field === 'description' && !c.items.some((i) => i.op === 'description_contains' && i.value.toLowerCase() === f.value.toLowerCase()))
    || (f.field === 'stock' && (f.op === 'lt' || f.op === 'lte') && !(c.stock && c.stock.op === f.op && String(c.stock.n) === f.value))
    || (f.field === 'on_order' && f.op === 'eq' && !c.excludeOnOrder) || (f.field === 'on_order' && f.op === 'gt' && !c.onOrderOnly)
    || (f.field === 'sales' && f.op === 'none' && !c.zeroSales) || (f.field === 'vendor_no' && c.vendor?.toUpperCase() !== f.value.toUpperCase()))
  if (extra) return refuse('evidence:extra', 'That answer was narrower than you asked for (it applied a limit you did not give), so I am not showing it.')
  return { ok: true }
}

/** The limits applied to a question as one short line for the trace: what kind of limit and its value (an item prefix, a number of weeks), never any data. */
export function filtersLabel(c: Constraints): string {
  const out: string[] = []
  for (const i of c.items) out.push(`${i.op === 'starts_with' ? 'prefix' : 'words'}:${i.value}`)
  if (c.exactCodes.length) out.push(`codes:${c.exactCodes.length}`)
  if (c.weeks !== undefined) out.push(`weeks:${c.weeks}`)
  if (c.stock) out.push(`stock_${c.stock.op}:${c.stock.n}`)
  if (c.excludeOnOrder) out.push('exclude_on_order')
  if (c.onOrderOnly) out.push('on_order_only')
  if (c.zeroSales) out.push('zero_sales')
  if (c.soldOnly) out.push('sold_only')
  if (c.overstock) out.push('overstock')
  if (c.coverBelow !== undefined) out.push(`cover_lt:${c.coverBelow}`)
  if (c.coverAbove !== undefined) out.push(`cover_gt:${c.coverAbove}`)
  if (c.groupBy) out.push(`by:${c.groupBy}`)
  if (c.vendor) out.push('vendor')
  return out.join(' ').slice(0, 200)
}
