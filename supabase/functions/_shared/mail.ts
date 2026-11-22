// What every email the app sends has in common: the sender, one branded layout, and the call to Resend.
// Needs secrets: RESEND_API_KEY, MAIL_FROM (e.g. "Howards Storage World <quotes@hsw.com.au>", an address on a Resend-verified domain).

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const TEAL = '#0092A9'
const INK = '#262626'
const MUTED = '#6D6E71'

export interface Brand {
  name: string
  phone?: string | null
  email?: string | null
  address?: string | null
  suburb?: string | null
  legal_name?: string | null
  abn?: string | null
}

/** The bare address out of "Name <a@b.com>", or the value itself when it is just an address. */
export const addressOf = (mailFrom: string) => (/<([^>]+)>/.exec(mailFrom)?.[1] ?? mailFrom).trim()

/** "Howards Storage World Artarmon" <quotes@hsw.com.au>: the store's name, on the one verified sending address. */
export function senderOf(mailFrom: string, storeName: string): string {
  const name = `Howards Storage World ${storeName}`.replace(/["\\<>\r\n]/g, '').replace(/\s+/g, ' ').trim()
  return `"${name}" <${addressOf(mailFrom)}>`
}

/** What to tell the person when Resend refuses a send: the cause when it is one an admin can fix, else a plain fallback. */
export function explainResendError(status: number, body: string): string {
  const t = body.toLowerCase()
  if (status === 401 || t.includes('api key')) return 'The email service key is not valid. Ask the admin to check the Resend key.'
  if (t.includes('domain') && (t.includes('not verified') || t.includes('verify'))) return 'The sending domain is not verified yet. Ask the admin to finish the domain setup in Resend.'
  if (status === 429) return 'The email service is busy. Try again in a minute.'
  if (status === 400 || status === 422) return 'The email service did not accept the message. Check the email address and try again.'
  return 'The email could not be sent. Try again, or use your own email app.'
}

export const row = (label: string, value: string, bold = false) =>
  `<tr><td style="padding:6px 16px 6px 0;color:${MUTED};vertical-align:top">${label}</td><td style="padding:6px 0;${bold ? 'font-weight:bold;font-size:16px' : ''}">${value}</td></tr>`

/** One look for every email: the teal band with the store, the content, and a footer with who is sending it. */
export function layout(o: { preheader: string; heading: string; body: string; store: Brand }): string {
  const s = o.store
  const place = [s.address, s.suburb].map((x) => (x ?? '').trim()).filter(Boolean).join(', ')
  const who = `${s.legal_name?.trim() || `Howards Storage World ${s.name}`}${s.abn?.trim() ? ` · ABN ${s.abn.trim()}` : ''}`
  const contact = [s.phone && `Phone ${esc(s.phone)}`, s.email && esc(s.email)].filter(Boolean).join(' · ')
  const footer = [esc(who), place && esc(place), contact].filter(Boolean).join('<br>')
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.heading)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f2">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:${INK};font-size:15px;line-height:1.55">
<tr><td style="background:${TEAL};padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">Howards Storage World<span style="font-weight:normal"> · ${esc(s.name)}</span></td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:${INK}">${esc(o.heading)}</h1>${o.body}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e6e6e3;color:${MUTED};font-size:12px;line-height:1.6">${footer}</td></tr>
</table></td></tr></table></body></html>`
}

export interface Sent { ok: boolean; error: string | null; message: string }

/** Sends through Resend. error is the raw reply (for the log); message is what to show the person. */
export async function sendViaResend(payload: Record<string, unknown>): Promise<Sent> {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key || !Deno.env.get('MAIL_FROM')) return { ok: false, error: 'RESEND_API_KEY or MAIL_FROM is not set', message: 'Email is not set up yet. Ask the admin to finish the email setup.' }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.ok) return { ok: true, error: null, message: '' }
    const body = (await res.text()).slice(0, 500)
    return { ok: false, error: body, message: explainResendError(res.status, body) }
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 500), message: 'The email service could not be reached. Try again in a minute.' }
  }
}
