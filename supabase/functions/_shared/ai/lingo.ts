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
  return spokenCodes(stripPleasantries(q)).split(/("[^"]*"|“[^”]*”)/).map((part, i) => (i % 2 ? part : SHORTHAND.reduce((s, [re, to]) => s.replace(re, to), part))).join('')
}
