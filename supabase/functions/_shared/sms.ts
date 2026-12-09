// Text messages (SMS) to a customer about their quote or customer order, sent through ClickSend by the send-sms function.
// Pure and shared: the server builds the message that goes out, and the app shows the same text before it is sent.
//
// The templates follow what Australian retailers send (click and collect, special orders, quote follow-ups):
//   - who it is from first (the Spam Act 2003 needs the sender identified), the customer's first name, the document number;
//   - one fact per message (valid until, ordered, ready to collect), any money still owing, and how to reach the store;
//   - factual only, no offers or selling, so each one is a transactional message (no unsubscribe line needed);
//   - plain GSM characters (no curly quotes or dashes), so one part holds 160 characters and not 70.

export type SmsTemplate = 'quote_sent' | 'quote_reminder' | 'order_placed' | 'order_ordered' | 'order_ready' | 'order_reminder'

export const TEMPLATE_LABEL: Record<SmsTemplate, string> = {
  quote_sent: 'Quote sent',
  quote_reminder: 'Quote reminder',
  order_placed: 'Order placed',
  order_ordered: 'Ordered from supplier',
  order_ready: 'Ready to collect',
  order_reminder: 'Collection reminder',
}

/** Same as validDays in src/data/settings.json: a quote with no valid-until date is valid for this many days (a test keeps them equal). */
export const DEFAULT_VALID_DAYS = 30
/** Longest message sent: three parts. Anything longer is a sign of bad data (a very long store address), not a real message. */
export const MAX_SEGMENTS = 3

export interface SmsDoc {
  doc_type: string // 'Quote' | 'Customer Order' | ...
  doc_number: string
  customer_name: string
  total_cents: number
  paid_cents: number
  status: string // 'void' sends nothing
  fulfilment: string | null
  payload: unknown // the builder form: date, validUntil, customer.phone
}
export interface SmsStore { name: string; phone: string; address: string; suburb: string }

// ---------- Phone numbers ----------
/** An Australian mobile in E.164 (+614xxxxxxxx), or null. Landlines cannot take a text, so they are refused. */
export function auMobile(raw: string): string | null {
  const s = String(raw ?? '').replace(/[\s().-]/g, '')
  let m: RegExpExecArray | null
  if ((m = /^\+614(\d{8})$/.exec(s))) return `+614${m[1]}`
  if ((m = /^00614(\d{8})$/.exec(s))) return `+614${m[1]}`
  if ((m = /^614(\d{8})$/.exec(s))) return `+614${m[1]}`
  if ((m = /^04(\d{8})$/.exec(s))) return `+614${m[1]}`
  if ((m = /^4(\d{8})$/.exec(s))) return `+614${m[1]}`
  return null
}
/** +61412345678 shown the way people write it: 0412 345 678. */
export const showMobile = (e164: string) => {
  const d = '0' + e164.slice(3)
  return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
}

// ---------- Characters and parts ----------
const GSM = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXT = '^{}\\[~]|€' // each takes two places

/** Swaps the characters that would push a message out of the GSM alphabet (and cut each part from 160 to 70) for plain ones. */
export function plain(s: string): string {
  return s
    .replace(/[‘’‚′`]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   \t]/g, ' ')
    .replace(/[^\n -~]/g, (c) => (GSM.includes(c) || GSM_EXT.includes(c) ? c : c.normalize('NFD').replace(/[̀-ͯ]/g, '')))
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** How many parts a message is sent as, and the characters it counts. Each part is charged as one SMS. */
export function segments(body: string): { parts: number; chars: number; unicode: boolean } {
  const unicode = [...body].some((c) => !GSM.includes(c) && !GSM_EXT.includes(c))
  if (unicode) {
    const chars = body.length // UTF-16 code units, as the network counts them
    return { parts: chars <= 70 ? 1 : Math.ceil(chars / 67), chars, unicode }
  }
  const chars = [...body].reduce((a, c) => a + (GSM_EXT.includes(c) ? 2 : 1), 0)
  return { parts: chars <= 160 ? 1 : Math.ceil(chars / 153), chars, unicode }
}

// ---------- Values in a message ----------
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof'])
/** "Mrs JANE SMITH" -> "Jane", "Smith, Jane" -> "Jane". Blank -> "there". */
export function firstName(full: string): string {
  let n = String(full ?? '').trim()
  if (!n) return 'there'
  if (n.includes(',')) n = n.split(',').slice(1).join(' ').trim() || n.split(',')[0].trim()
  const words = n.split(/\s+/).filter((w) => !TITLES.has(w.replace(/\./g, '').toLowerCase()))
  const f = words[0] ?? n.split(/\s+/)[0]
  return f === f.toUpperCase() || f === f.toLowerCase() ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : f
}
export const dollars = (cents: number) =>
  '$' + (cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 2027-01-16 -> "16 Jan 2027". */
export const dayText = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
const isIso = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The quote's valid-until date, or the order's expected-by date: the date on the document, else its date + the default days (as the PDF shows). */
export function secondDate(payload: unknown, createdIso: string): string {
  const p = (payload ?? {}) as { date?: unknown; validUntil?: unknown }
  if (isIso(p.validUntil)) return p.validUntil
  return addDays(isIso(p.date) ? p.date : createdIso.slice(0, 10), DEFAULT_VALID_DAYS)
}
/** The customer phone saved on the document. */
export const docPhone = (payload: unknown): string =>
  String(((payload ?? {}) as { customer?: { phone?: unknown } }).customer?.phone ?? '').trim()

// ---------- Which messages a document can have ----------
/**
 * The messages that make sense for this document right now. Nothing for invoices, measurements, void documents, expired quotes or
 * collected orders, so the app never offers a message that would be wrong.
 */
export function templatesFor(doc: SmsDoc, createdIso: string, todayIso: string): SmsTemplate[] {
  if (doc.status === 'void') return []
  if (doc.doc_type === 'Quote') return secondDate(doc.payload, createdIso) >= todayIso ? ['quote_sent', 'quote_reminder'] : []
  if (doc.doc_type !== 'Customer Order') return []
  switch (doc.fulfilment) {
    case 'to_order': return ['order_placed']
    case 'ordered': return ['order_ordered', 'order_placed']
    case 'arrived': return ['order_ready', 'order_reminder']
    default: return []
  }
}
/** Why a document has no messages, for the dialog. */
export function noTemplatesReason(doc: SmsDoc, createdIso: string): string {
  if (doc.status === 'void') return 'This document is void.'
  if (doc.doc_type === 'Quote') return `This quote expired on ${dayText(secondDate(doc.payload, createdIso))}.`
  if (doc.doc_type === 'Customer Order' && doc.fulfilment === 'collected') return 'This order has been collected.'
  return 'Texts are for quotes and customer orders.'
}

// ---------- The messages ----------
export function smsBody(t: SmsTemplate, doc: SmsDoc, store: SmsStore, createdIso: string, todayIso: string): string {
  const hi = `Hi ${firstName(doc.customer_name)},`
  const hsw = `Howards Storage World ${store.name.trim()}`
  const call = store.phone.trim() ? ` Questions? Call ${store.phone.trim()}` : ''
  const where = [store.address.trim(), store.suburb.trim()].filter(Boolean).join(' ')
  const at = where ? `${hsw}, ${where}` : hsw
  const balance = doc.total_cents - doc.paid_cents
  const owing = balance > 0 ? ` Balance to pay: ${dollars(balance)}.` : ''
  const date = secondDate(doc.payload, createdIso)
  const n = doc.doc_number
  let s: string
  switch (t) {
    case 'quote_sent':
      s = `${hi} thanks for visiting ${hsw}. Your quote ${n} for ${dollars(doc.total_cents)} is valid until ${dayText(date)}.${call}`
      break
    case 'quote_reminder':
      s = `${hi} a reminder from ${hsw}: your quote ${n} for ${dollars(doc.total_cents)} is valid until ${dayText(date)}.${call}`
      break
    case 'order_placed':
      s = `${hi} thanks for your order ${n} with ${hsw}.${doc.paid_cents > 0 ? ` Deposit received: ${dollars(doc.paid_cents)}.` : ''}` +
        `${date >= todayIso ? ` We expect it by ${dayText(date)} and` : ' We'} will text you when it is ready to collect.${call}`
      break
    case 'order_ordered':
      s = `${hi} your order ${n} with ${hsw} has been ordered from our supplier. We will text you when it arrives in store.${call}`
      break
    case 'order_ready':
      s = `${hi} your order ${n} is ready to collect from ${at}.${owing}${call}`
      break
    case 'order_reminder':
      s = `${hi} a reminder that your order ${n} is waiting for you at ${at}.${owing}${call}`
      break
  }
  return plain(s)
}

/**
 * A message the staff member changed. It still has to say who it is from (the Spam Act needs the sender identified, and it keeps this a
 * store-to-customer message), and fit in MAX_SEGMENTS parts. Returns the text that will go out, made plain as the templates are.
 */
export function checkEdited(raw: string): { ok: true; body: string } | { ok: false; error: string } {
  const body = plain(String(raw ?? '')).slice(0, 2000)
  if (!body) return { ok: false, error: 'The message is empty.' }
  if (!/howards storage world/i.test(body)) return { ok: false, error: 'Keep "Howards Storage World" in the message so the customer knows who it is from.' }
  if (segments(body).parts > MAX_SEGMENTS) return { ok: false, error: `The message is too long. Keep it to ${MAX_SEGMENTS} texts.` }
  return { ok: true, body }
}

// ---------- ClickSend's answer ----------
const STATUS_TEXT: Record<string, string> = {
  INVALID_RECIPIENT: 'That mobile number cannot receive texts. Check it with the customer.',
  INSUFFICIENT_CREDIT: 'The text account is out of credit. Ask the admin to top up ClickSend.',
  INVALID_SENDER_ID: 'The sender name is not accepted. Ask the admin to check the ClickSend sender ID.',
  REGISTRATION_NEEDED: 'The sender name needs registering before texts can go out. Ask the admin.',
  THROTTLED: 'The same text was just sent to this number. Wait a few minutes before sending it again.',
  COUNTRY_NOT_ENABLED: 'Texts to this country are not turned on in ClickSend.',
  ACCOUNT_NOT_ACTIVATED: 'The ClickSend account is not active yet. Ask the admin.',
  INVALID_CREDENTIALS: 'The ClickSend login is wrong. Ask the admin to check the text message settings.',
}
/**
 * Reads the reply to POST /v3/sms/send. ClickSend answers 200 SUCCESS for the request even when the one message failed (a bad number),
 * so the message's own status is what counts.
 */
export function readSendReply(httpStatus: number, reply: unknown):
  { ok: true; messageId: string; price: string | null } | { ok: false; code: string; error: string } {
  const r = (reply ?? {}) as { response_code?: string; response_msg?: string; data?: { messages?: { status?: string; message_id?: string; message_price?: string }[] } }
  const m = r.data?.messages?.[0]
  const code = String(m?.status ?? r.response_code ?? (httpStatus === 401 ? 'INVALID_CREDENTIALS' : `HTTP_${httpStatus}`))
  if (httpStatus >= 200 && httpStatus < 300 && code === 'SUCCESS' && m?.message_id) {
    return { ok: true, messageId: m.message_id, price: m.message_price ? String(m.message_price).slice(0, 20) : null } // ClickSend's own figure, as given
  }
  return { ok: false, code, error: STATUS_TEXT[code] ?? 'The text could not be sent. Try again, or call the customer.' }
}
