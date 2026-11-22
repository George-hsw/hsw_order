// Emails a saved quote / tax invoice (the PDF the app just built) either to the customer, with a copy to the
// store and replies going to the store, or to the store only so the store can forward it themselves.
// Needs secrets: RESEND_API_KEY, MAIL_FROM (e.g. "HSW Quotes <quotes@hsw.com.au>", a Resend-verified domain).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors, json } from '../_shared/cors.ts'
import { accessOf, canActOnDoc, managerEmails } from '../_shared/access.ts'
import { esc, layout, row, senderOf, sendViaResend } from '../_shared/mail.ts'

const MAX_PDF_BYTES = 3_000_000 // decoded size
const HOURLY_LIMIT = 40 // sends per signed-in user per hour: this is not a bulk mailer
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/

const aud = (cents: number) =>
  '$' + (cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateAU = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric' })
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof'])
const firstName = (full: string) => {
  let n = full.trim()
  if (!n) return 'there'
  if (n.includes(',')) n = n.split(',').slice(1).join(' ').trim() || n.split(',')[0].trim()
  const w = n.split(/\s+/).filter((x) => !TITLES.has(x.replace(/\./g, '').toLowerCase()))
  const f = w[0] ?? n.split(/\s+/)[0]
  return f === f.toUpperCase() || f === f.toLowerCase() ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : f
}
const safeName = (s: string) => s.replace(/[^\w\-. ]/g, '').trim() || 'document'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
    const { data: u } = await admin.auth.getUser(token)
    const callerEmail = u.user?.email?.toLowerCase()
    if (!callerEmail) return json({ error: 'Not signed in' }, 401)

    const b = await req.json()
    const kind = b.to === 'store' ? 'store' : 'customer'
    const pdf = typeof b.pdf_base64 === 'string' ? b.pdf_base64 : ''
    if (!pdf.startsWith('JVBERi0')) return json({ error: 'The PDF is missing or not valid' }, 400) // "%PDF-" in base64
    if (pdf.length * 0.75 > MAX_PDF_BYTES) return json({ error: 'The PDF is too large to email' }, 413)

    const { data: doc } = await admin.from('documents').select('*, stores(*)').eq('id', b.document_id).single()
    if (!doc) return json({ error: 'Document not found. Save it first.' }, 404)
    const store = doc.stores
    if (!canActOnDoc(await accessOf(admin, u.user?.id, callerEmail), doc, callerEmail))
      return json({ error: 'Not allowed for this document' }, 403)

    // Recipients
    const managers = await managerEmails(admin, doc.store_id)
    const storeCopy = EMAIL.test(String(store.email ?? '')) ? [String(store.email)] : managers // the store's mailbox, else its managers
    let to: string
    if (kind === 'store') {
      to = storeCopy.join(', ')
      if (!to) return json({ error: 'This store has no email or manager yet. Ask the admin to add one.' }, 400)
    } else {
      to = String(b.to_email ?? doc.customer_email ?? '').trim()
      if (!EMAIL.test(to)) return json({ error: 'Enter a valid customer email address' }, 400)
    }
    const bcc = kind === 'customer' && storeCopy.length ? storeCopy : undefined
    const replyTo = EMAIL.test(String(store.email ?? '')) ? String(store.email) : callerEmail

    // From: the one verified sending address, shown under the store's name
    const from = senderOf(Deno.env.get('MAIL_FROM') ?? '', store.name)

    const isInvoice = doc.doc_type === 'Tax Invoice'
    const isOrder = doc.doc_type === 'Customer Order'
    const label = isInvoice ? 'tax invoice' : isOrder ? 'customer order' : 'quote'
    const subject = `${isInvoice ? 'Tax invoice' : isOrder ? 'Customer order' : 'Quote'} ${doc.doc_number} from Howards Storage World ${store.name}`
    const note = String(b.message ?? '').trim().slice(0, 1500)

    let balanceLine = ''
    if (isInvoice) {
      const { data: pays } = await admin.from('payments').select('amount_cents').eq('document_id', doc.id)
      const paid = (pays ?? []).reduce((a: number, p: { amount_cents: number }) => a + p.amount_cents, 0)
      const bal = doc.total_cents - paid
      balanceLine = row('Balance due', bal > 0 ? `<b>${aud(bal)}</b>${doc.due_date ? ` by ${dateAU(doc.due_date)}` : ''}` : '<b>Nil, paid in full</b>')
    }
    const forwardNote = kind === 'store'
      ? `<p style="background:#f3f7f8;padding:10px 12px;margin:0 0 12px"><b>Copy for ${esc(store.name)}.</b> Forward this to ${esc(doc.customer_name)} when you are ready.</p>`
      : ''
    const kindWord = isInvoice ? 'Tax invoice' : isOrder ? 'Customer order' : 'Quote'
    const body = `${forwardNote}
<p style="margin:0 0 12px">Hi ${esc(firstName(doc.customer_name))},</p>
<p style="margin:0 0 12px">Please find your ${label} <b>${esc(doc.doc_number)}</b> attached as a PDF.</p>
${note ? `<p style="white-space:pre-wrap;margin:0 0 12px">${esc(note)}</p>` : ''}
<table role="presentation" style="border-collapse:collapse;margin:8px 0 16px">${row(kindWord, esc(doc.doc_number))}${row('Total (incl GST)', `<b>${aud(doc.total_cents)}</b>`)}${balanceLine}</table>
<p style="margin:0">If you have any questions, reply to this email${store.phone ? ` or call us on ${esc(store.phone)}` : ''}.</p>`
    const html = layout({ preheader: `Your ${label} ${doc.doc_number} is attached. Total ${aud(doc.total_cents)}.`, heading: `${kindWord} ${doc.doc_number}`, body, store })
    const text = `${kind === 'store' ? `Copy for ${store.name}. Forward this to ${doc.customer_name} when you are ready.\n\n` : ''}Hi ${firstName(doc.customer_name)},\n\nPlease find your ${label} ${doc.doc_number} attached as a PDF.\n${note ? `\n${note}\n` : ''}\nTotal (incl GST): ${aud(doc.total_cents)}\n\nIf you have any questions, reply to this email${store.phone ? ` or call us on ${store.phone}` : ''}.\n\nHowards Storage World ${store.name}${store.phone ? `\nPhone: ${store.phone}` : ''}${store.email ? `\nEmail: ${store.email}` : ''}`

    // Hourly limit per signed-in user: the slot is counted and logged in one database step before sending, so parallel requests cannot all pass.
    const { data: slot, error: slotErr } = await admin.rpc('reserve_document_email', {
      p_document: doc.id, p_store: doc.store_id, p_kind: kind, p_sent_by: callerEmail, p_sent_to: to, p_limit: HOURLY_LIMIT,
    })
    if (slotErr) throw slotErr
    if (!slot) return json({ error: 'Too many emails sent this hour. Try again later.' }, 429)

    const sent = await sendViaResend({
      from, to: to.split(', '), bcc, reply_to: replyTo, subject, html, text,
      attachments: [{ filename: `${safeName(`${doc.doc_number} ${doc.customer_name}`)}.pdf`, content: pdf }],
      tags: [{ name: 'type', value: isInvoice ? 'tax_invoice' : isOrder ? 'customer_order' : 'quote' }],
    })
    if (sent.error) await admin.from('document_emails').update({ error: sent.error }).eq('id', slot)
    if (!sent.ok) return json({ error: sent.message }, 502)
    return json({ ok: true, sent_to: to, bcc: bcc?.[0] ?? null })
  } catch (e) {
    console.error(e)
    return json({ error: 'Something went wrong sending the email' }, 500)
  }
})
