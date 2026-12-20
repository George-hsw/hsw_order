// Picking the agent: keyword rules first, a small model second, a clarifying question third.
import { extractConstraints } from './constraints.ts'
import { callModel } from './gateway.ts'
import type { GatewayOpts } from './gateway.ts'
import type { AgentName } from './types.ts'
import { parseWhen } from './when.ts'
import { LABEL_HELP, QUOTE_HELP } from './help.ts'

/** An open question about how the store is going or what needs attention: no item, no period, no topic. It is answered from the day plan, which looks across money, stock, orders and risks. */
/** "How are we doing?" with no screen to say which kind of doing: the screen decides when there is one (a sales screen reads it as sales), so this is only used when there is no hint. */
export const HOW_DOING = /\bhow(?:'s| is| are)\s+(?:we|the store|the business|business|things|trading|my store|it)\s+(?:doing|going|looking|tracking)\b/i
export const OVERVIEW = /\banything\s+(?:i|we)\s+(?:need|have|should|must)\s+to\s+(?:do|know|check|look at|sort)\b|\bwhat\s+(?:needs|requires|should)\s+(?:(?:i|we)\s+)?(?:be\s+)?(?:my|our|your)?\s*(?:attention|worr\w*|watch\w*|know\w*|concern\w*)\b|\bwhat\s+should\s+(?:i|we)\s+(?:be\s+)?(?:worr\w+|watch\w*|concern\w*)|\banything\s+(?:(?:i|we)\s+)?(?:should|need(?:s)?\s+to|must)\s+(?:know|worry|watch|look|check)|\bbefore\s+(?:i|we)\s+open\b|\bwhat(?:'s| is)\s+(?:going on|happening|urgent|important)\b|\bany\s+(?:problems|issues|fires)\b/i
/** A request to buy with no item, supplier or promotion named: George asks what is meant instead of guessing, once. */
export const BUY_OPEN = /^\W*(?:what|which)\s+(?:products?|items?|stock|lines)?\s*(?:should|do|shall)\s+(?:i|we)\s+(?:buy|purchase|stock up on|get)\W*$|^\W*(?:prepare|make|give me|write|create)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:purchase\s+|buying\s+)?recommendations?\b[^.?]*\b(?:budget|spend)\b[^.?$\d]*$/i
const AGENTS: AgentName[] = ['sales', 'orders', 'ops', 'quotes', 'analytics', 'space', 'planner', 'labels']
const KEYWORDS: Record<AgentName, RegExp[]> = {
  sales: [/\bsales?\b/i, /\bbring(?:s|ing)?\s+in\b|\bbrought\s+in\b/i, /^(?!.*\b(app|usage|logins?|logged|sign.?ins?)\b).*(?:\b(which|what|best|worst|top|bottom)\b[^.?]*\b(stores|store sold|shops)\b|\b(compare|rank)\b[^.?]*\b(stores|shops)\b|\bby (store|shop)\b)/i, /\b(categor(y|ies)|divisions?)\b|\bby (vendor|supplier)s?\b|\bbreak ?down\b/i, /\bsold\b/i, /\brevenue\b/i, /\bturnover\b/i, /\baverage weekly\b/i, /\b(best|top|most)[- ]?(sell\w*|sold)\b/i, /\bbsold\b/i, /\b(least|lowest|worst|slowest|poorest)[- ]?(sell\w*|so(ld|ild|lid)\b|perfor\w*)/i, /\brank/i, /\btrend(ing|s)?\b/i, /\b(mov(ers?|ed|ing)|risers?|fallers?)\b/i, /\btakings\b/i, /\b(outlook|forecast|projection)\b/i, /\b(graphs?|charts?|plots?)\b/i],
  orders: [/\brun(?:ning)?\s+out\b/i, /\borders?\b/i, /\bre-?order(ing)?\b|\brunning low\b|\bneeds? ordering\b/i, /\bstock\b/i, /\bshipped\b/i, /\bshipment\b/i, /\bon hand\b/i, /\bpurchase order\b/i, /\bpo\b/i, /\bout of stock\b/i, /\bpromo(tion(al)?)?s?\b[^.?]*\b(buy|buys|buying|stock up)\b|\b(buy|buys|buying|stock up)\b[^.?]*\bpromo(tion(al)?)?s?\b/i],
  ops: [/\bmanual\b/i, /\bprocedure\b/i, /\bhow do (i|we)\b/i, /\bprocess\b/i, /\bpolicy\b/i, /\bsteps?\b/i, /\bupdate\b.*\bprocedure\b/i],
  quotes: [/\bremittance\b|\bcustomer ref(erence)?\b/i, /\bquotes?\b/i, /\binvoices?\b/i, /\bdeposit\b/i, /\bpayments?\b/i, /\bcustomers?\b/i, /\bcustomer orders?\b/i, /\b(owing|unpaid|outstanding|overdue)\b/i, /\b(quote|invoice)s?\s*(no\.?|number|#)?\s*:?\s*(\d{3,8}|[A-Za-z]{2,4}-[A-Za-z]{2,5}-\d{3,8})\b/i],
  space: [/\bfit\b/i, /\bspace\b/i, /\bgarage\b/i, /\bshed\b/i, /\bcupboard\b/i, /\bpantry\b/i, /\bwardrobe\b/i, /\b\d+\s?(mm|cm)\b/i],
  planner: [OVERVIEW, /\bremind(er|ers)?\b/i, /\bwhat (should|do) (i|we) (do|focus|work)/i, /\bto-?do\b/i, /\bmy day\b/i, /\bagenda\b/i, /\bpriorit/i],
  labels: [/\bown items?\b|\bnot (on|in) the system\b/i, /\bprice updates?\b/i, /\b(waiting|ready)\b[^.?]*\bprint/i, /\blabels?\b/i, /\blabel types?\b/i, /\b(shelf|hook|clearance)\s+(strip\s+)?labels?\b/i, /\bprice tickets?\b/i, /\b(shelf strip|hook label|clearance strip)/i],
  analytics: [/\blogins?\b/i, /\bflagged\b/i, /\banalytics\b/i, /\bwho (signed|logged)\b/i, /\busage\b/i],
}

export type Route = { agent: AgentName; by: 'keyword' | 'chat' | 'model' | 'page' } | { agent: null; clarify: string }

/** The agent a screen belongs to, as sent by the browser. Anything else is ignored: the hint can only pick among real agents. */
export const isAgentName = (v: unknown): v is AgentName => typeof v === 'string' && (AGENTS as string[]).includes(v)

/** Questions about how the app itself (George, the assistant, the chat) is used: application analytics, whatever grouping words ("by store") they share with sales. */
export const APP_USAGE = /\b(?:george|the (?:ai|assistant|app|chat)|ai assistant)\b[^.?]*\b(?:used|use|using|usage|asked|questions?|chats?|logins?|adoption|active)\b|\b(?:usage|adoption)\b[^.?]*\b(?:george|app|assistant|ai)\b|\b(?:use|used|using|uses)\b[^.?]*\b(?:george|the (?:ai|assistant|app|chat))\b|\bapp usage\b|\bhow (?:often|much)\b[^.?]*\b(?:team|staff|stores?)\b[^.?]*\b(?:used|use|using|asked)\b[^.?]*\b(?:george|app|assistant)\b/i
const ORDER_ITEM = /\b(?:add|put|(?:re-?)?order(?:ing)?)\s+(?:(\d{1,4})\s*(?:x\s*|of\s+|units?\s+of\s+)?)?(?:(?:the\s+)?(?:item|code)\s+)?([A-Za-z]{2,5}\d{3,7})\b/i
/** Asking for ONE item to go on an order ("order PLT7007", "add 6 x PLT7007 to the order"). A question about the past is not a request. */
export function itemToOrder(q: string): { item_code: string; qty?: number } | null {
  if (/^\s*(when|did|have|has|was|were|how|why)\b/i.test(q)) return null
  const m = q.match(ORDER_ITEM)
  if (!m || (/^(add|put)/i.test(m[0]) && !/\border/i.test(q))) return null
  return { item_code: m[2].toUpperCase(), ...(Number(m[1]) > 0 ? { qty: Number(m[1]) } : {}) }
}

const SECOND = /^(.{8,}?)(?:\?\s+(?:(?:and|also|plus)\s+)?|,?\s+(?:and|also|plus)\s+)((?:which|what|how|show|are|is|do|did|who|when|where|any)\b.{6,})$/i
/** A question about two different topics, as its two parts. One lookup answers one topic, so the person is told the second part is still to ask. */
export function splitQuestion(q: string): [string, string] | null {
  const m = q.trim().match(SECOND)
  if (!m || /\bremind/i.test(q)) return null
  const a = keywordRoute(m[1]), b = keywordRoute(m[2])
  return a && b && a !== b ? [m[1], m[2]] : null
}

const ASKS_HOW = /\b(how|where|explain|what (is|are)|what['’]?s)\b/i

export function keywordRoute(q: string): AgentName | 'tie' | null {
  if (APP_USAGE.test(q) && !/\bquotes?\b|\binvoices?\b/i.test(q)) return 'analytics'
  // A stocktake, stock cover and the "opportunity" question are about stock, whatever else the words say.
  if (/\bstock ?takes?\b|\bstock counts?\b|\bopportunit\w+\b|\b(stock )?coverage\b/i.test(q) && !/\bquotes?\b|\binvoices?\b/i.test(q)) return 'orders'
  // "A specific supplier" is a stock question that still needs the supplier's number.
  if (/\b(?:specific|particular|certain)\s+(?:supplier|vendor)\b/i.test(q) && !/\bquotes?\b|\binvoices?\b/i.test(q)) return 'orders'
  if (/\btransfer\w*\b[^.?]*\b(stock|items?|products?|instead|reorder\w*)\b/i.test(q) && !/\bquotes?\b|\binvoices?\b|\bmoney|payment/i.test(q)) return 'orders'
  // A comparison of two runs of weeks is about sales even though it names no sales word.
  if (/\bcompar\w*\b[^.?]*\bweeks?\b[^.?]*\b(previous|prior|preceding)\b/i.test(q)) return 'sales'
  // "Remind me to order PLT7007 next time" has no time to remind at: the item goes on the order, where it waits. With a time, it is a reminder.
  if (itemToOrder(q)) return /\bremind/i.test(q) && parseWhen(q, Date.now()).due !== null ? 'planner' : 'orders'
  // A reminder is the planner's, whatever it is about ("remind me to check the ELF stock").
  if (/\bremind me\b|\b(?:set|add|create|make)\s+(?:me\s+)?(?:a\s+|an\s+)?reminder\b/i.test(q)) return 'planner'
  // "how much of ELF001 is left", "how much X1 do I have": stock on hand for that item.
  if (/\b[A-Za-z]{1,5}\d{1,6}\b[^.?]*\b(?:left|remaining|in hand|have|got)\b|\b(?:how much|how many)\b[^.?]*\b[A-Za-z]{1,5}\d{1,6}\b[^.?]*\b(?:left|remaining|have|got|hold)\b/i.test(q) && !/\b(?:sales?|sold|sell)\b/i.test(q)) return 'orders'
  // "How do I add my own item?" is about the Labels screen, not a store procedure: a how-to the app answers itself goes to the screen it is about.
  if (ASKS_HOW.test(q)) { if (LABEL_HELP.some((t) => t.re.test(q))) return 'labels'; if (QUOTE_HELP.some((t) => t.re.test(q))) return 'quotes' }
  const scores = AGENTS.map((a) => ({ a, n: KEYWORDS[a].filter((re) => re.test(q)).length })).filter((x) => x.n > 0)
  if (!scores.length) return null
  scores.sort((x, y) => y.n - x.n)
  if (scores.length > 1 && scores[0].n === scores[1].n) return 'tie'
  return scores[0].a
}

/** What George says when it cannot tell what is being asked, or is asked what it can do: what it is for, with questions to copy. */
export const CLARIFY = 'I am not sure what you are asking. I can help with sales and graphs, stock and orders, quotes and invoices, what to do today and reminders, shelf labels, store procedures, and measuring a space. Try "Sales last week", "Show me a graph of sales", "Which invoices are overdue?" or "How do I open the store?".'
/** Said when George cannot tell what is meant: one sentence that asks, the way a person would. */
/** Said once to a bare "what should I buy" or "recommend something within my budget": the two real answers, and what each needs. */
export const BUY_ASK = 'Do you mean what to reorder for your stock, or the best buys while supplier costs are on promotion? Say "What should I reorder?" or "Best promo buys with a budget of $1,500" (give me the dollar amount and I will keep within it).'
export const HELLO = 'G\'day! Ask me about sales, stock and orders, quotes and invoices, reminders, or what needs doing today. For example “sales last week” or “what is low on stock?”.'
export const GREETING = /^\W*(?:(?:hi|hello|hey|g'?day)\s+(?:there\s+)?george|(?:good\s+)?(?:morning|afternoon|evening)(?:\s+(?:george|mate|there))?|george)\W*$/i
export const CHATTER_REPLY = 'Cheers. I am here when you need a figure, a list or a draft: just ask.'
export const UNCLEAR = 'Sorry, I did not quite get that. Is it about sales, stock, orders or quotes, and which item or week?'
const ASKS_FOR_HELP = /^(hi|hello|hey|help|hi there|g'?day)[!. ]*$|\bwh?a?t? (else )?(can|could) you (do|help)|\belse can you (do|help)|\bwhat do you do\b|\bhow can you help|\bwhat are you\b|\bwho are you\b/i

/** A thank-you, an "ok" or a goodbye: nothing to look up, so it gets a short reply and the chat keeps its subject. */
export const CHATTER = /^\W*(?:(?:lol|haha+)\W*)?(?:how are you(?: going| doing| today)?|how(?:'s| is) it going|you(?:'re| are) (?:a )?(?:legend|champion|ripper|star|great|the best|brilliant)(?: mate)?|(?:nice|good|great|top|well) (?:one|job|work)(?: george| mate)?|lol|haha+|that was (?:quick|fast|great|good|helpful)|(?:good |busy )?(?:afternoon|morning|evening)?,? ?busy (?:one|day) today)(?: george| mate)?[?!. ]*$/i
export const SMALL_TALK = /^\W*(?:(?:ok(?:ay)?|great|perfect|awesome|cool|nice|good|lovely|all good|got it|no worries|cheers|ta|thanks?(?: you)?(?: (?:so|very) much)?(?: a lot)?|that(?:'s| is) (?:all|it|great|good|perfect)|bye|goodbye|see (?:ya|you)(?: later)?)(?:,? george)?[\s,!.]*)+$/i
export const WELCOME = 'No worries. Ask me anything else when you need it.'

/** Words that say how to show something rather than what about. */
const SHOWING = /\b(graphs?|charts?|tables?|trend(ing|s)?|compare|comparison|breakdown)\b/gi

/**
 * hint: the agent for the screen the person is on. Clear keywords always win (asking about stock on the Sales screen still goes to stock). Only when the
 * words do not decide (no keyword, or a tie) does anything else: first the topic of the chat (for a follow-up), then the screen, which both also save the model call.
 * continuing: the agent that answered last, given only when this question reads as a follow-up.
 */
export async function route(q: string, opts: GatewayOpts, hint?: AgentName | null, continuing?: AgentName | null): Promise<Route> {
  // "what can you do?" is answered with exactly that, whatever screen the person is on.
  if (GREETING.test(q)) return { agent: null, clarify: HELLO }
  if (ASKS_FOR_HELP.test(q.trim())) return { agent: null, clarify: CLARIFY }
  if (SMALL_TALK.test(q)) return { agent: null, clarify: WELCOME }
  if (CHATTER.test(q) || /^\W*(?:thanks?|cheers|ta)\b[^.?]{0,30}\b(?:have a (?:good|great|nice)|see you|good one)\b/i.test(q) || /^\W*(?:good )?(?:afternoon|morning|evening)\b[^.?]{0,30}\bbusy\b/i.test(q)) return { agent: null, clarify: CHATTER_REPLY }
  if (BUY_OPEN.test(q.trim())) return { agent: null, clarify: BUY_ASK }
  if (!hint && !continuing && HOW_DOING.test(q) && keywordRoute(q) === null) return { agent: 'planner', by: 'keyword' }
  const k = keywordRoute(q)
  // "show me a graph" names a way of showing, not a topic: in a conversation it means a graph of what is being talked about
  if (continuing && keywordRoute(q.replace(SHOWING, ' ')) === null) return { agent: continuing, by: 'chat' }
  if (k && k !== 'tie') return { agent: k, by: 'keyword' } // a question that names its own topic changes the subject
  // A question that names its own range of items and says what about them (sales, stock, reorder, a period) is answered by that kind of agent, whatever else the words are.
  { const c = extractConstraints(q); const intent = c.intent ?? (c.weeks !== undefined || c.zeroSales ? 'sales' : undefined); if ((c.items.length || c.exactCodes.length || c.ambiguous.length) && intent) return { agent: intent === 'sales' || intent === 'series' ? 'sales' : 'orders', by: 'keyword' } }
  if (continuing) return { agent: continuing, by: 'chat' }
  // "what did we sell last week": a selling verb with nothing else to go on, at the start of a chat, is a sales question (inside a chat it continues the topic, above).
  if (!hint && /\b(?:did|do|does|will|would|can)\s+(?:we|i|you)\s+sell\b|\bsold\b|\bselling\b/i.test(q)) return { agent: 'sales', by: 'keyword' }
  // The start screen belongs to no single agent, so it cannot decide: an unrecognised question there is settled by the small model or answered with a clarifying question,
  // never handed to the day plan.
  // Nor do the order screens: handing them every unrecognised question answered it with order data, whatever was asked.
  if (hint && hint !== 'planner' && hint !== 'orders') return { agent: hint, by: 'page' }
  const res = await callModel('router-small', {
    messages: [
      { role: 'system', content: `Pick the one best agent for the question. sales: sales figures and which items sell. orders: stock orders to suppliers, stock on hand, finding an item, the best buys while purchase costs are on promotion. quotes: customer quotes and invoices. ops: store procedures. planner: what to do today, reminders. Use none when the question is unclear or fits no agent. Reply with JSON only: {"agent":"${AGENTS.join('|')}|none"}.` },
      { role: 'user', content: q },
    ],
    maxTokens: 20,
  }, opts)
  if (res.reply) {
    const m = res.reply.content.match(/"agent"\s*:\s*"(\w+)"/)
    if (m && (AGENTS as string[]).includes(m[1])) return { agent: m[1] as AgentName, by: 'model' }
  }
  return { agent: null, clarify: UNCLEAR }
}
