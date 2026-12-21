// The way staff really type: shorthand, spelling slips and spoken forms, settled by code BEFORE any rule or model reads the words, so the rules and a small model see the same
// plain question. Only whole words are changed; item codes, numbers, names and quoted text are left alone. Pure: no model, no database.

const SHORTHAND: [RegExp, string][] = [
  [/\bwks\b/gi, 'weeks'], [/\bwk\b/gi, 'week'], [/\bitms?\b/gi, 'items'], [/\bsls\b/gi, 'sales'], [/\bo\/h\b/gi, 'on hand'], [/\bw\/o\b/gi, 'without'],
  [/\bwat\b/gi, 'what'], [/\bwot\b/gi, 'what'], [/\bwhos\b/gi, 'whose'], [/\bgimme\b/gi, 'give me'], [/\blemme\b/gi, 'let me'], [/\bpls\b|\bplz\b/gi, 'please'], [/\bthx\b/gi, 'thanks'],
  [/\bstk\b/gi, 'stock'], [/\bqty\b/gi, 'quantity'], [/\bprods?\b/gi, 'products'], [/\bnxt\b/gi, 'next'], [/\bmth\b/gi, 'month'], [/\binv\b/gi, 'invoice'],
  [/\bn\b/g, 'and'], [/\bon po\b/gi, 'on order'], [/\bpo'?s\b/gi, 'purchase orders'], [/\b(?:sles|slaes|sals|saels|saes)\b/gi, 'sales'], [/\b(?:stcok|stok|sotck)\b/gi, 'stock'], [/\bsales\s*figs?\b/gi, 'sales figures'], [/\bhow much did we sell\b/gi, 'what were the sales'],
]

/** A greeting or pleasantry in front of a real question ("hey George, hope your day's going well. could you tell me ..."): taken off, so the question is read on its own. A greeting alone is kept. */
export function stripPleasantries(q: string): string {
  const s = q.replace(/^\s*(?:(?:hey|hi|hello|g'?day|good (?:morning|afternoon|evening)|morning)\b[ ,!]*(?:there|george|mate)?[ ,!.]*)/i, '').replace(/^\s*(?:hope|i hope)\b[^.?!]*[.!]\s*/i, '').replace(/^\s*(?:(?:could|can|would) you (?:please )?(?:tell|show|give) me|please)\s+/i, (m) => (/please/i.test(m) ? '' : m))
  return /[A-Za-z0-9]{3}/.test(s) ? s.trim() : q
}

/** "wat did we sell last wk" becomes "what did we sell last week". Quoted text is kept exactly as typed. */
const DIGIT: Record<string, string> = { zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' }
const DIGITS = Object.keys(DIGIT).join('|')
/** A code said aloud or typed loosely: "E L F zero zero one" or "x e l f zero zero four" is ELF001 and XELF004; "abc001" is ABC001. Only when digits follow, so ordinary words are never joined. */
export function spokenCodes(q: string): string {
  return q.replace(new RegExp(`\\b((?:[A-Za-z]\\s+){1,4}[A-Za-z])\\s+((?:(?:${DIGITS}|\\d)(?:\\s+|\\b)){2,6})`, 'gi'), (_m, letters: string, digits: string) => `${letters.replace(/\s+/g, '').toUpperCase()}${digits.trim().split(/\s+/).map((d) => DIGIT[d.toLowerCase()] ?? d).join('')} `)
    .replace(/\b([a-z]{2,5})(\d{3,6})\b/g, (_m, a: string, b: string) => `${a.toUpperCase()}${b}`)
    // "E L F, how many units": three or more capital letters said one at a time are one code or range.
    .replace(/\b([A-Z])\s+([A-Z])\s+([A-Z])(?:\s+([A-Z]))?\b(?!\s+[A-Za-z]\b)/g, (_m, a: string, b: string, c: string, d?: string) => `${a}${b}${c}${d ?? ''}`)
}

export function expandShorthand(q: string): string {
  return spokenCodes(stripPleasantries(q)).split(/("[^"]*"|“[^”]*”)/).map((part, i) => (i % 2 ? part : fixSlips(SHORTHAND.reduce((s, [re, to]) => s.replace(re, to), part)))).join('')
}

// The words a question is read by. A lower-case word within one slip of exactly one of them (two for longer words) is read as that word:
// "startaing" starting, "itemms" items, "moinnth" month, "cahrt" chart. A word that is itself on the list, or is a real word kept below, is never changed.
const QUESTION_WORDS = ['starting', 'beginning', 'month', 'months', 'monthly', 'week', 'weeks', 'weekly', 'item', 'items', 'sales', 'sold', 'chart', 'graph',
  'line', 'lines', 'last', 'previous', 'description', 'between', 'compare', 'stock', 'stores', 'store', 'business', 'whole', 'entire', 'quarter', 'year', 'yesterday',
  'today', 'order', 'orders', 'ordered', 'units', 'trend', 'breakdown', 'starts', 'started', 'begins', 'fewer', 'less', 'more', 'than', 'with', 'without', 'show', 'create']
const KEEP = new Set(['weekend', 'weekends', 'ordering', 'standing', 'linen', 'linens', 'stocks', 'stocking', 'monday', 'months', 'stack', 'stacks', 'mouth', 'liner', 'liners', 'lining', 'store', 'storage', 'stored', 'start', 'state', 'states', 'starter', 'wheels', 'shelf', 'shelves', 'sole', 'old', 'bold', 'fold', 'told', 'hold', 'line', 'like', 'lime', 'mine', 'nine', 'fine', 'wine', 'lost', 'list', 'least', 'fast', 'past', 'cast', 'east', 'vast', 'last', 'yeah', 'year', 'dear', 'near', 'week', 'weak', 'seek', 'meek', 'than', 'then', 'that', 'what', 'when', 'with', 'wish', 'which', 'witch', 'width', 'show', 'shoe', 'slow', 'snow', 'grow', 'items', 'item', 'stem', 'stems', 'term', 'terms', 'teams', 'team', 'ideas', 'order', 'older', 'border', 'trend', 'tread', 'treat', 'units', 'unit', 'unites', 'month', 'monthly', 'sales', 'tales', 'scales', 'males', 'bales', 'less', 'mess', 'lens', 'more', 'mode', 'move', 'store', 'shore', 'score', 'stone', 'stove', 'graph', 'grape', 'chart', 'chat', 'charts', 'cart', 'carts', 'about', 'stores', 'compare', 'between', 'business'])
const dist = (a: string, b: string): number => { // edits, a swap of two letters counting as one
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  return d[a.length][b.length]
}
/** "itemms startaing with HSW over 1 moinnth" becomes "items starting with HSW over 1 month". Codes (capitals, digits) and short words are left alone. */
export function fixSlips(q: string): string {
  return q.replace(/\b[a-z]{4,}\b/g, (w) => {
    if (KEEP.has(w) || QUESTION_WORDS.includes(w)) return w
    const most = w.length >= 7 ? 2 : 1
    const near = QUESTION_WORDS.filter((t) => Math.abs(t.length - w.length) <= most && dist(w, t) <= most)
    if (!near.length) return w
    const best = Math.min(...near.map((t) => dist(w, t)))
    const top = near.filter((t) => dist(w, t) === best)
    return top.length === 1 ? top[0] : w
  })
}
