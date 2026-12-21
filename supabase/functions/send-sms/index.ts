// Texts a customer about their quote or customer order through ClickSend (https://developers.clicksend.com/docs).
// Each message starts from a template (../_shared/sms.ts) filled in here from the saved document. Staff may change the text before sending,
// but it only ever goes to that document's customer, must still name Howards Storage World, and is logged word for word.
//   { action: 'status' }                                   -> { configured }        is ClickSend set up (the app hides texting if not)
//   { action: 'preview', document_id }                     -> the messages this document can have now, its phone, and its texts so far
//   { action: 'send', document_id, template, to_phone, body? } -> sends one (body: the staff member's changed text), logged in document_sms
// Needs secrets: CLICKSEND_USERNAME and CLICKSEND_API_KEY (ClickSend dashboard, API Credentials). Optional: CLICKSEND_FROM, the sender
// shown on the customer's phone (up to 11 letters or digits, no spaces, registered with ClickSend); without it ClickSend uses a shared number.
// Pilot: until CLICKSEND_LIVE is "on", only admins can text (and see texting), so it can be tried on the live app before stores get it.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors, json } from '../_shared/cors.ts'
import { accessOf, canActOnDoc, aalOf } from '../_shared/access.ts'
import { staffCheck } from '../_shared/staff.ts'
import {
  MAX_SEGMENTS, TEMPLATE_LABEL, auMobile, checkEdited, docPhone, noTemplatesReason, readSendReply, segments, smsBody, templatesFor,
  type SmsDoc, type SmsTemplate,
} from '../_shared/sms.ts'

const HOURLY_LIMIT = 30 // texts per signed-in user per hour
const CLICKSEND = 'https://rest.clicksend.com/v3/sms/send'

/** Today in Melbourne/Sydney time, as yyyy-mm-dd: a quote valid until today is still valid this evening. */
const todayAU = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date())

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
    const { data: u } = await admin.auth.getUser(token)
    const callerEmail = u.user?.email?.toLowerCase()
    if (!callerEmail) return json({ error: 'Not signed in' }, 401)

    const user = Deno.env.get('CLICKSEND_USERNAME') ?? ''
    const key = Deno.env.get('CLICKSEND_API_KEY') ?? ''
    const access = await accessOf(admin, u.user?.id, callerEmail, aalOf(token))
    const configured = !!(user && key) && ((Deno.env.get('CLICKSEND_LIVE') ?? '').trim() === 'on' || !!access?.admin)
    const b = await req.json().catch(() => ({}))
    if (b.action === 'status') return json({ configured })

    const { data: doc } = await admin.from('documents').select('*, stores(*), payments(amount_cents)').eq('id', b.document_id).single()
    if (!doc) return json({ error: 'Document not found. Save it first.' }, 404)
    if (!canActOnDoc(access, doc, callerEmail))
      return json({ error: 'Not allowed for this document' }, 403)
    const st = await staffCheck(admin, u.user!.id, req, doc.store_id)
    if (!st.ok) return json({ error: st.error, code: st.code }, st.status)

    const store = { name: String(doc.stores?.name ?? ''), phone: String(doc.stores?.phone ?? ''), address: String(doc.stores?.address ?? ''), suburb: String(doc.stores?.suburb ?? '') }
    const smsDoc: SmsDoc = {
      doc_type: doc.doc_type, doc_number: doc.doc_number, customer_name: doc.customer_name, total_cents: doc.total_cents,
      paid_cents: (doc.payments ?? []).reduce((a: number, p: { amount_cents: number }) => a + p.amount_cents, 0),
      status: doc.status, fulfilment: doc.fulfilment ?? null, payload: doc.payload,
    }
    const today = todayAU()
    const allowed = templatesFor(smsDoc, doc.created_at, today)

    if (b.action === 'preview') {
      const { data: history } = await admin.from('document_sms').select('template,sent_to,sent_by,sent_at,status,error,edited')
        .eq('document_id', doc.id).order('sent_at', { ascending: false }).limit(20)
      return json({
        configured,
        phone: docPhone(doc.payload),
        reason: allowed.length ? '' : noTemplatesReason(smsDoc, doc.created_at),
        templates: allowed.map((t) => { const body = smsBody(t, smsDoc, store, doc.created_at, today); return { key: t, label: TEMPLATE_LABEL[t], body, ...segments(body) } }),
        history: history ?? [],
      })
    }

    if (b.action !== 'send') return json({ error: 'Unknown action' }, 400)
    if (!configured) return json({ error: 'Text messages are not set up yet. Ask the admin.' }, 503)
    const template = String(b.template ?? '') as SmsTemplate
    if (!allowed.includes(template)) return json({ error: 'That message does not fit this document any more. Close and open it again.' }, 409)
    const to = auMobile(String(b.to_phone ?? ''))
    if (!to) return json({ error: 'Enter an Australian mobile number, like 0412 345 678.' }, 400)
    let body = smsBody(template, smsDoc, store, doc.created_at, today)
    let edited = false
    if (typeof b.body === 'string') {
      const checked = checkEdited(b.body)
      if (!checked.ok) return json({ error: checked.error }, 400)
      edited = checked.body !== body
      body = checked.body
    }
    const parts = segments(body).parts
    if (parts > MAX_SEGMENTS) return json({ error: 'This message is too long to text. Check the store address in Stores.' }, 400)

    const { data: slot, error: slotErr } = await admin.rpc('reserve_document_sms', {
      p_document: doc.id, p_store: doc.store_id, p_template: template, p_sent_by: callerEmail, p_sent_to: to, p_body: body, p_edited: edited, p_limit: HOURLY_LIMIT,
    })
    if (slotErr) throw slotErr
    if (slot?.error === 'repeat') return json({ error: 'This exact text was sent for this document in the last 10 minutes.' }, 429)
    if (!slot?.id) return json({ error: 'Too many texts sent this hour. Try again later.' }, 429)
    if (st.staff) {
      const { error: staffErr } = await admin.from('document_sms').update({ staff_id: st.staff.id }).eq('id', slot.id)
      if (staffErr) throw staffErr
    }

    const from = (Deno.env.get('CLICKSEND_FROM') ?? '').trim()
    let result: ReturnType<typeof readSendReply>
    try {
      const res = await fetch(CLICKSEND, {
        method: 'POST',
        headers: { authorization: `Basic ${btoa(`${user}:${key}`)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ source: 'hsw-orders', body, to, ...(from ? { from } : {}), custom_string: slot.id }] }),
        signal: AbortSignal.timeout(15_000),
      })
      result = readSendReply(res.status, await res.json().catch(() => null))
    } catch (e) {
      console.error(e)
      result = { ok: false, code: 'NETWORK', error: 'ClickSend could not be reached. Try again in a minute.' }
    }
    await admin.from('document_sms').update(result.ok
      ? { status: 'sent', message_id: result.messageId, price: result.price }
      : { status: 'failed', error: result.code }).eq('id', slot.id)
    if (!result.ok) return json({ error: result.error, code: result.code }, 502)
    return json({ ok: true, sent_to: to, parts })
  } catch (e) {
    console.error(e)
    return json({ error: 'Something went wrong sending the text' }, 500)
  }
})
