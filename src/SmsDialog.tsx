import { useEffect, useState } from 'react'
import Modal from './Modal'
import { useToast } from './Toast'
import { paidOf } from './PaymentDialog'
import { DEMO, isoDate, supabase, type DocRow } from './lib/supabase'
import { demoStores } from './lib/demo'
import { track } from './lib/analytics/track'
import {
  TEMPLATE_LABEL, auMobile, checkEdited, docPhone, plain, noTemplatesReason, segments, showMobile, smsBody, templatesFor, type SmsDoc, type SmsTemplate,
} from '../supabase/functions/_shared/sms'

interface Option { key: SmsTemplate; label: string; body: string; parts: number; chars: number }
interface Sent { template: SmsTemplate; sent_to: string; sent_by: string; sent_at: string; status: 'sending' | 'sent' | 'failed'; error: string | null; edited?: boolean }
interface Preview { configured: boolean; phone: string; reason: string; templates: Option[]; history: Sent[] }

/** Error text from a function call that failed, whichever way it failed. */
async function errorOf(data: { error?: string } | null, error: unknown, fallback: string) {
  let msg = data?.error
  if (!msg && error && typeof error === 'object' && 'context' in error) msg = (await (error as { context: Response }).context.json().catch(() => null))?.error
  return msg ?? fallback
}

let ready: Promise<boolean> | null = null
/** Is texting set up (ClickSend keys on the server)? Asked once per session; until it answers, and if it is not, no Text button shows. */
export function useSmsReady(): boolean {
  const [ok, setOk] = useState(DEMO)
  useEffect(() => {
    if (DEMO || !supabase) return
    ready ??= supabase.functions.invoke('send-sms', { body: { action: 'status' } })
      .then(({ data }) => !!data?.configured).catch(() => false)
    let live = true
    ready.then((v) => { if (live) setOk(v) })
    return () => { live = false }
  }, [])
  return ok
}

/** Demo mode: the same messages, built here, for the first demo store. Nothing is sent. */
function demoPreview(doc: DocRow): Preview {
  const s = demoStores().find((x) => x.id === doc.store_id) ?? demoStores()[0]
  const d: SmsDoc = { ...doc, paid_cents: paidOf(doc), fulfilment: doc.fulfilment ?? null }
  const today = isoDate(new Date())
  const keys = templatesFor(d, doc.created_at, today)
  return {
    configured: true, phone: docPhone(doc.payload) || '0412 345 678', reason: keys.length ? '' : noTemplatesReason(d, doc.created_at), history: [],
    templates: keys.map((k) => { const body = smsBody(k, d, s, doc.created_at, today); return { key: k, label: TEMPLATE_LABEL[k], body, ...segments(body) } }),
  }
}

const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Texts the customer about this quote or customer order: a standard message, which staff may change before sending (send-sms, through ClickSend). */
export default function SmsDialog({ doc, initial, onClose }: { doc: DocRow; initial?: SmsTemplate; onClose: () => void }) {
  const toast = useToast()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [failed, setFailed] = useState('')
  const [pick, setPick] = useState<SmsTemplate | null>(null)
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [sendError, setSendError] = useState('')
  const [text, setText] = useState('')

  const load = async () => {
    setFailed('')
    let p: Preview
    if (DEMO || !supabase) p = demoPreview(doc)
    else {
      const { data, error } = await supabase.functions.invoke('send-sms', { body: { action: 'preview', document_id: doc.id } })
      if (error || data?.error) { setFailed(await errorOf(data, error, 'The messages could not be loaded.')); return }
      p = data as Preview
    }
    setPreview(p)
    setPhone((x) => x || p.phone)
    const first = p.templates.find((t) => t.key === initial) ?? p.templates[0]
    setPick((x) => x ?? first?.key ?? null)
    setText((t) => t || first?.body || '') // a reload after a failed send keeps what was typed
  }
  /** Picking a message starts the text again from it. */
  const choose = (t: Option) => { setPick(t.key); setText(t.body) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])

  const chosen = preview?.templates.find((t) => t.key === pick) ?? null
  const mobile = auMobile(phone)
  const edited = !!chosen && plain(text) !== chosen.body
  const checked = checkEdited(text)
  const count = segments(plain(text))
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!chosen || !mobile || !checked.ok || busy) return
    setSendError('')
    if (DEMO || !supabase) { toast.success(`Demo mode: the text to ${showMobile(mobile)} was not sent.`); onClose(); return }
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('send-sms', { body: { action: 'send', document_id: doc.id, template: chosen.key, to_phone: mobile, ...(edited ? { body: text } : {}) } })
    setBusy(false)
    if (error || data?.error) { setSendError(await errorOf(data, error, 'The text could not be sent.')); void load(); return }
    track('customer_sms', { template: chosen.key, edited }, doc.store_id)
    toast.success(`Texted ${doc.customer_name} on ${showMobile(data.sent_to)}.`)
    onClose()
  }

  const close = () => { if (!busy) onClose() }
  return (
    <Modal labelledBy="sms-title" onClose={close}>
      <div className="modalbox wide">
        <button type="button" className="modal-x" aria-label="Close" onClick={close} disabled={busy}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <h2 id="sms-title">Text {doc.customer_name}</h2>
        <p className="muted">{doc.doc_type === 'Customer Order' ? 'Customer order' : 'Quote'} {doc.doc_number}</p>

        {failed ? (
          <div className="state error" role="alert">
            <p>The messages could not be loaded.</p>
            <p className="muted">{failed}</p>
            <div className="actions"><button type="button" className="btn" onClick={() => void load()}>Try again</button></div>
          </div>
        ) : !preview ? (
          <div className="skeleton" aria-busy="true" aria-label="Loading messages"><i /><i /><i /></div>
        ) : preview.templates.length === 0 ? (
          <div className="state">
            <p>There is no text to send for this right now.</p>
            <p className="muted">{preview.reason}</p>
            <div className="actions"><button type="button" className="btn" data-autofocus="" onClick={onClose}>Close</button></div>
          </div>
        ) : (
          <form onSubmit={send}>
            <div className="grid one">
              <label>Customer mobile <small>{mobile ? showMobile(mobile) : 'Australian mobile, like 0412 345 678'}</small>
                <input name="smsPhone" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={!mobile && phone.trim() !== ''} />
              </label>
              <fieldset className="plain">
                <legend>Message</legend>
                {preview.templates.map((t) => (
                  <label key={t.key} className="inline"><input type="radio" name="smsTemplate" checked={pick === t.key} onChange={() => choose(t)} /> <span>{t.label}</span></label>
                ))}
              </fieldset>
            </div>
            {chosen && (
              <div className="grid one" style={{ marginTop: 'var(--space-md)' }}>
                <label>Text <small>{edited ? 'changed from the standard message' : 'you can change it before sending'}</small>
                  <textarea name="smsBody" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!checked.ok} aria-describedby="sms-count" />
                </label>
                <p className="muted" id="sms-count" aria-live="polite">
                  <small>{count.chars} characters, sent as {count.parts === 1 ? 'one text' : `${count.parts} texts joined`}.{count.unicode ? ' A special character makes each text hold 70 characters, not 160.' : ''}</small>
                  {edited && <> <button type="button" className="btn" onClick={() => setText(chosen.body)}>Use the standard message</button></>}
                </p>
                {!checked.ok && text.trim() !== '' && <p className="bad">{checked.error}</p>}
              </div>
            )}
            {!mobile && phone.trim() !== '' && <p className="bad">That is not an Australian mobile number. Landlines cannot receive texts.</p>}
            {sendError && <p className="bad" role="alert">{sendError}</p>}
            {preview.history.length > 0 && (
              <>
                <h3 style={{ marginTop: 'var(--space-md)' }}>Texts sent</h3>
                <ul className="barlist">
                  {preview.history.map((h, i) => (
                    <li key={i}>
                      <small>{when(h.sent_at)}: {TEMPLATE_LABEL[h.template] ?? h.template}{h.edited ? ' (edited)' : ''} to {h.sent_to.startsWith('+614') ? showMobile(h.sent_to) : h.sent_to}</small>{' '}
                      <span className={'chip' + (h.status === 'sent' ? ' paid' : h.status === 'failed' ? ' bad' : '')}>{h.status === 'sent' ? 'Sent' : h.status === 'failed' ? 'Not sent' : 'Sending'}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="actions" style={{ marginTop: 'var(--space-md)' }}>
              <button type="submit" className="btn primary" disabled={!chosen || !mobile || !checked.ok || busy}>{busy ? 'Sending…' : 'Send text'}</button>
              <button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  )
}
