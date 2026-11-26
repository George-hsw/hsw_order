import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from 'react'
import AlexStar from './AlexStar'
import Reveal from './Reveal'
import { byTime, nextChips, AGENT_LABEL } from './lib/ai/chips'
import { staleNote } from './lib/ai/fresh'
import { ALEX_ASK, setAlexAvailable } from './lib/ai/ask'
import { statusFor } from './lib/ai/stream'
import { agentForPage } from './lib/ai/page'
import { supabase, DEMO } from './lib/supabase'
import { useToast } from './Toast'
import { ask, loadChips, measurePhoto, sendFeedback } from './lib/ai/chat'
import type { AlexEvent, Source, Start } from './lib/ai/chat'
import { isImageFile, prepareImage } from './lib/ai/image'
import { readLabel } from './lib/ai/ocr'
import SpaceMeasure from './SpaceMeasure'
import AlexChart from './AlexChart'
import { chartFor, type ChartSpec } from './lib/ai/chartFor'
import AlexDraft from './AlexDraft'
import AlexReminder, { type ReminderDraft } from './AlexReminder'
import AlexLabelType, { type LabelTypeDraft } from './AlexLabelType'
import type { DraftLine, DraftMeta } from './lib/ai/draft'
import { useConfirm } from './Confirm'
import { deleteChat, listChats, openChat, toShown } from './lib/ai/history'
import type { ChatSummary } from './lib/ai/history'

interface Turn { noRetry?: boolean; chart?: ChartSpec; revealed?: boolean; at?: number; agent?: string; id: number; who: 'me' | 'alex'; text: string; restored?: boolean; status?: string; note?: string; conf?: { level: 'high' | 'medium' | 'low'; reasons: string[] }; sources?: Source[]; draft?: { meta: DraftMeta; lines: DraftLine[] }; reminder?: ReminderDraft; labelType?: LabelTypeDraft; failed?: boolean; trace?: string; question?: string; rated?: boolean; photo?: string }
interface Attached { url: string; dataUrl: string; line: Promise<string> } // line: label codes read in the browser (the photo itself stays on the device for this)
interface Request { text: string; image?: string; line: string }

// Only an answer George is not sure about says so; a confident one needs no label.
const UNSURE = { medium: 'Fairly sure', low: 'Not sure, please check' } as const
const URL_ = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''}/functions/v1/ai-chat`
// The earlier-chats helpers only need select, delete and equality, so they take a small shape instead of the whole client type.
const history = supabase as unknown as Parameters<typeof listChats>[0]
const api = { url: URL_, token: async () => (await supabase?.auth.getSession())?.data.session?.access_token ?? null }

/** George, the assistant. The launcher only appears when the server says it is switched on for this person; the chips come from the server too. */
const STORE_KEY = 'hsw.alex.store'

export default function Alex({ page }: { page?: string }) {
  const hint = agentForPage(page) // the agent for the screen the person is on
  const [start, setStart] = useState<Start | null>(null) // null: not available, so nothing shows
  // The store being asked about. Only people who see every store (admin, operations, area managers) are offered a choice; the server checks it again.
  const [storeSel, setStoreSel] = useState<string | undefined>(() => { try { return localStorage.getItem(STORE_KEY) || undefined } catch { return undefined } })
  const store = start?.stores?.some((x) => x.id === storeSel) ? storeSel : start?.storeId
  const [open, setOpen] = useState(false)
  const [peek, setPeek] = useState(false) // the star is tapped and its suggestions are showing
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [attached, setAttached] = useState<Attached | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [measuring, setMeasuring] = useState(false)
  const [view, setView] = useState<'chat' | 'history'>('chat')
  const [chats, setChats] = useState<ChatSummary[] | null>(null) // null: loading
  const [confirmAsk, confirmDialog] = useConfirm()
  const chatId = useRef<string | null>(null) // the stored chat this conversation belongs to; the server gives it back after the first answer
  const toast = useToast()
  const next = useRef(1)
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const abort = useRef<AbortController | null>(null)
  const last = useRef<Request | null>(null)

  useEffect(() => {
    if (DEMO || !supabase) return
    let live = true
    // Ask the database first (a cheap call): only people the assistant is switched on for wake the assistant function at all.
    Promise.resolve(supabase.rpc('ai_ok')).then((r) => (r.data === true ? loadChips(api, fetch, hint, storeSel) : null)).catch(() => null).then((s) => { if (live) setStart(s) })
    return () => { live = false; abort.current?.abort() }
  }, [])
  useEffect(() => { if (open) input.current?.focus() }, [open])
  // Other screens can hand George a question ("Ask George about this item"); they only offer it while George is available to this person.
  const asked = useRef<(text: string) => void>(() => undefined)
  const available = start !== null
  useEffect(() => { setAlexAvailable(available); return () => setAlexAvailable(false) }, [available])
  useEffect(() => {
    const on = (e: Event) => { const t = (e as CustomEvent<{ text?: string }>).detail?.text; if (t) asked.current(t) }
    window.addEventListener(ALEX_ASK, on)
    return () => window.removeEventListener(ALEX_ASK, on)
  }, [])
  // The suggestions follow the screen: when the person moves to another one, ask for the chips that fit it (only once George is available at all).
  const shownFor = useRef(hint)
  useEffect(() => {
    if (shownFor.current === hint) return
    shownFor.current = hint
    if (start === null) return
    let live = true
    loadChips(api, fetch, hint, store).then((s) => { if (live && s) setStart(s) }).catch(() => undefined)
    return () => { live = false }
  }, [hint]) // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the chat puts focus back on the star (it is not on screen while the chat is open, so this waits for it to return).
  const wasOpen = useRef(false)
  useEffect(() => { if (wasOpen.current && !open) launcher.current?.focus(); wasOpen.current = open }, [open])
  // The suggestions fold away on Escape or a tap anywhere else.
  useEffect(() => {
    if (!peek) return
    const away = (e: PointerEvent) => { if (!dock.current?.contains(e.target as Node)) setPeek(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPeek(false); launcher.current?.focus() } }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [peek])
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [turns])
  useEffect(() => () => { if (attached) URL.revokeObjectURL(attached.url) }, [attached])

  if (start === null) return null
  const chips = byTime(start.chips, new Date(), hint)
  const lastAlex = [...turns].reverse().find((x) => x.who === 'alex' && x.text)?.id // the rating buttons belong to the newest answer only
  const follow = nextChips(chips, turns.flatMap((t) => (t.who === 'me' ? [t.text] : [])), [...turns].reverse().find((t) => t.who === 'alex' && t.agent)?.agent)

  const close = () => setOpen(false)
  const enter = () => { setPeek(false); setOpen(true) }

  const newChat = () => { if (busy) return; setTurns([]); chatId.current = null; last.current = null; setView('chat'); input.current?.focus() }
  // Another store is another set of figures, so the conversation starts again and the suggestions are fetched for it.
  function changeStore(id: string) {
    if (busy || id === store) return
    setStoreSel(id)
    try { localStorage.setItem(STORE_KEY, id) } catch { /* the choice just is not remembered */ }
    setTurns([]); chatId.current = null; last.current = null; setView('chat')
    loadChips(api, fetch, hint, id).then((s) => { if (s) setStart(s) }).catch(() => undefined)
    toast.info(`George now answers for ${start?.stores?.find((x) => x.id === id)?.name ?? 'that store'}.`)
  }
  async function showHistory() { setView('history'); setChats(null); setChats(await listChats(history)) }
  async function reopen(c: ChatSummary) {
    if (busy) return
    const stored = await openChat(history, c.id)
    if (!stored) { toast.error('That chat could not be opened.'); setChats((all) => (all ?? []).filter((x) => x.id !== c.id)); return }
    setTurns(toShown(stored)); next.current = stored.length * 2 + 2; chatId.current = c.id; last.current = null; setView('chat')
  }
  async function remove(c: ChatSummary) {
    if (!(await confirmAsk({ title: 'Delete this chat?', body: <p>“{c.title || 'Chat'}” is removed for good. Nobody else could see it.</p>, confirmLabel: 'Delete chat', danger: true }))) return
    if (!(await deleteChat(history, c.id))) { toast.error('Could not delete that chat.'); return }
    setChats((all) => (all ?? []).filter((x) => x.id !== c.id))
    if (chatId.current === c.id) { setTurns([]); chatId.current = null }
  }

  async function attach(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!isImageFile(file)) { toast.error('Choose a photo (JPEG, PNG or WebP).'); return }
    setPreparing(true)
    try {
      const p = await prepareImage(file)
      setAttached({ url: URL.createObjectURL(p.blob), dataUrl: p.dataUrl, line: readLabel(p.blob).then((r) => r.line) })
    } catch (err) { toast.error(err instanceof Error ? err.message : 'That photo could not be used.') }
    finally { setPreparing(false) }
  }

  async function run(req: Request) {
    const id = next.current++
    last.current = req
    setView('chat')
    setBusy(true)
    const shown = req.text || 'What is this item?'
    setTurns((t) => [...t, { id, who: 'me', text: shown, photo: req.image ? 'Photo attached' : req.line ? 'Label read from photo' : undefined }, { id: id + 0.5, who: 'alex', text: '', at: Date.now() }])
    const patch = (f: (t: Turn) => Turn) => setTurns((all) => all.map((t) => (t.id === id + 0.5 ? f(t) : t)))
    abort.current = new AbortController()
    const onEvent = (e: AlexEvent) => {
      // A reminder or a label type George prepared reaches the screen as a card to check and save. George saves neither.
      if (e.type === 'tool_end' && e.result.reminder) { const r = e.result.reminder; patch((t) => ({ ...t, reminder: r })) }
      if (e.type === 'tool_end' && e.result.label_type) { const lt = e.result.label_type; patch((t) => ({ ...t, labelType: lt })) }
      const status = statusFor(e)
      if (status) patch((t) => (t.text ? t : { ...t, status }))
      if (e.type === 'chat') chatId.current = e.chatId
      else if (e.type === 'start' && e.traceId) patch((t) => ({ ...t, trace: e.traceId, question: shown, agent: e.agent }))
      else if (e.type === 'token') patch((t) => ({ ...t, text: t.text ? `${t.text} ${e.text}` : e.text }))
      else if (e.type === 'tool_end' && !e.result.draft && chartFor(e.tool, e.result)) patch((t) => ({ ...t, chart: chartFor(e.tool, e.result) ?? t.chart }))
      else if (e.type === 'tool_end' && e.result.draft && Array.isArray(e.result.rows)) patch((t) => ({ ...t, draft: { meta: e.result.draft!, lines: e.result.rows as DraftLine[] } }))
      else if (e.type === 'tool_end' && e.result.as_of) patch((t) => ({ ...t, note: staleNote(e.result.as_of) ?? t.note }))
      else if (e.type === 'sources') patch((t) => ({ ...t, sources: e.items }))
      else if (e.type === 'confidence') patch((t) => ({ ...t, conf: { level: e.level, reasons: e.reasons } }))
      // A held-back answer is followed by its own plain-words text, so that block says nothing on screen; every other block is the message itself.
      else if ((e.type === 'guardrail_block' && e.layer !== 'output') || e.type === 'breakpoint') patch((t) => ({ ...t, text: e.reason }))
      else if (e.type === 'error') patch((t) => ({ ...t, text: e.message, failed: true, noRetry: e.retryable === false })) // asking again cannot help when the setup is wrong or the request was refused
      else if (e.type === 'end' && e.degraded) patch((t) => ({ ...t, note: t.note ? `${t.note}. Showing figures only, the assistant is busy.` : 'Showing figures only, the assistant is busy.' }))
    }
    const message = [req.text, req.line].filter(Boolean).join('\n')
    try { await ask(api, message, onEvent, abort.current.signal, fetch, req.image, chatId.current ?? undefined, hint, store) }
    catch (err) { if (!abort.current.signal.aborted) patch((t) => ({ ...t, text: err instanceof Error ? err.message : 'George could not answer. Please try again.', failed: true })) }
    finally { setBusy(false); input.current?.focus() }
  }

  async function send(message: string) {
    const q = message.trim()
    if (busy || preparing || (!q && !attached)) return
    const photo = attached
    setText(''); setAttached(null)
    const line = photo ? await photo.line : ''
    // The photo goes to the server only when a vision model is available; the label codes read here travel as plain words either way.
    if (photo && !start!.photo && !line) toast.info('Photo search is not switched on, and I could not read a code on the label. Type what you are looking for.')
    if (!q && !line && !(photo && start!.photo)) return
    await run({ text: q, image: photo && start!.photo ? photo.dataUrl : undefined, line })
  }
  async function rate(t: Turn, rating: 1 | -1) {
    if (!t.trace || t.rated) return
    setTurns((all) => all.map((x) => (x.id === t.id ? { ...x, rated: true } : x)))
    // A thumbs-down sends this question and answer to be reviewed (and may become a test question); a thumbs-up sends only the rating.
    const ok = await sendFeedback(supabase, t.trace, rating, rating === -1 ? { question: t.question ?? '', answer: t.text } : undefined)
    if (ok) toast.success(rating === 1 ? 'Thanks for letting us know.' : 'Thanks. This answer will be reviewed.')
    else { toast.error('Could not save your feedback.'); setTurns((all) => all.map((x) => (x.id === t.id ? { ...x, rated: false } : x))) }
  }
  const pick = (c: { question: string; prefill?: boolean }) => { if (c.prefill) { setText(c.question); input.current?.focus() } else void send(c.question) }
  const submit = (e: FormEvent) => { e.preventDefault(); void send(text) }
  asked.current = (t) => { setPeek(false); setView('chat'); setOpen(true); if (!busy) void send(t) }
  const retry = () => { if (last.current) { setTurns((t) => t.filter((x) => !x.failed)); void run(last.current) } }

  return (
    <>
      {!open && (
        // The star in the corner. Tapping it tilts the star and the suggestions slide up out of it; tapping a suggestion opens the chat and asks it.
        <div ref={dock} className={`alex-dock${peek ? ' on' : ''}`}>
          <button ref={launcher} type="button" className="alex-launch" aria-label="Ask George" aria-expanded={peek} aria-controls="alex-peek" onClick={() => setPeek((p) => !p)}><AlexStar /></button>
          <div id="alex-peek" className="alex-peek" role="group" aria-label="Suggestions">
            {/* Two quick questions and a way to type: the same few pills most assistants show, so the corner stays light. The rest are inside the chat. */}
            <button type="button" className="alex-peek-item alex-peek-own" style={{ '--i': 0 } as CSSProperties} onClick={enter}>Ask anything</button>
            {chips.filter((c) => !c.prefill).slice(0, 2).map((c, i) => <button key={c.id} type="button" className="alex-peek-item" style={{ '--i': i + 1 } as CSSProperties} onClick={() => { enter(); pick(c) }}>{c.label}</button>)}
          </div>
        </div>
      )}
      {open && (
        <section className="alex" role="dialog" aria-label="George, your assistant" onKeyDown={(e) => { if (e.key === 'Escape' && !measuring) close() }}>
          <header className="alex-head">
            <h2><AlexStar className="alex-mark" /><span>George</span></h2>
            <div className="alex-tools">
              <button type="button" className="quiet" aria-pressed={view === 'history'} onClick={() => (view === 'history' ? setView('chat') : void showHistory())}>History</button>
              {turns.length > 0 && <button type="button" className="quiet" disabled={busy} onClick={newChat}>New chat</button>}
            </div>
            <button type="button" className="modal-x alex-x" aria-label="Close George" onClick={close}>×</button>
          </header>
          {start.stores && (
            <label className="alex-store"><span>Store</span>
              <select name="alexStore" value={store ?? ''} disabled={busy} onChange={(e) => changeStore(e.target.value)}>{start.stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </label>
          )}
          <div className="alex-log" ref={log} role="log" aria-live="polite">
            {view === 'history' ? (
              <div className="alex-history">
                <p className="muted">Your earlier chats. Only you can see them, and they are removed after 90 days.</p>
                {chats === null ? <div className="skeleton" aria-label="Loading your chats"><i /><i /></div>
                  : chats.length === 0 ? <p>No earlier chats yet.</p>
                  : <ul>{chats.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="alex-hist-open" onClick={() => void reopen(c)}><b>{c.title || 'Chat'}</b><small>{new Date(c.updated_at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}</small></button>
                      <button type="button" className="quiet" aria-label={`Delete the chat ${c.title || 'Chat'}`} onClick={() => void remove(c)}>Delete</button>
                    </li>
                  ))}</ul>}
              </div>
            ) : <>
            {turns.length === 0 && (
              <div className="alex-hello">
                <p>Ask about your store's sales, stock, orders and quotes, or attach a photo of an item or its label.</p>
                <small className="muted">Answers only from what you can see in this app.</small>
                {chips.length === 0 ? <p>There are no quick questions for your account yet. Type your own below.</p>
                  : <ul className="alex-try" aria-label="Suggested questions">
                    {chips.map((c) => <li key={c.id} style={{ "--i": chips.indexOf(c) } as CSSProperties}><button type="button" onClick={() => pick(c)}><span>{c.label}{c.prefill ? '…' : ''}</span><small>{AGENT_LABEL[c.agent] ?? ''}</small></button></li>)}
                    {chips.some((c) => c.id === 'space-fit') && <li><button type="button" onClick={() => setMeasuring(true)}><span>Measure a space from a photo</span><small>Space</small></button></li>}
                  </ul>}
              </div>
            )}
            {turns.map((t) => (
              <div key={t.id} className={`alex-turn from-${t.who}${t.failed ? ' error' : ''}`}>
                {t.who === 'alex' && !t.text && busy ? <div className="alex-wait" role="status" aria-label="George is working"><AlexStar className="alex-working" />{t.status && <small className="alex-status" aria-hidden="true">{t.status}</small>}</div>
                  : t.who === 'alex' && t.text && !t.restored && !t.revealed ? <Reveal text={t.text} final={!busy} onDone={() => setTurns((all) => all.map((x) => (x.id === t.id ? { ...x, revealed: true } : x)))} onGrow={() => log.current?.scrollTo({ top: log.current.scrollHeight })} /> : <p>{t.text}</p>}
                {t.photo && <small>{t.photo}</small>}
                {t.chart && <AlexChart spec={t.chart} />}
                {t.draft && <AlexDraft key={t.draft.meta.id} meta={t.draft.meta} lines={t.draft.lines} />}
                {t.reminder && <AlexReminder draft={t.reminder} />}
                {t.labelType && <AlexLabelType draft={t.labelType} />}
                {t.who === 'alex' && t.text && !t.failed && (t.at || t.note || (t.conf && t.conf.level !== 'high') || (t.sources && t.agent === 'ops') || (t.trace && t.id === lastAlex && !busy)) && (
                  <footer className="alex-foot">
                    {t.at && <small className="alex-meta">George · {new Date(t.at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}</small>}
                    {t.note && <small className="alex-note">{t.note}</small>}
                    {t.conf && t.conf.level !== 'high' && <details className="alex-conf"><summary>{UNSURE[t.conf.level]}</summary><small>{t.conf.reasons.join(' ')}</small></details>}
                    {t.sources && t.agent === 'ops' && (
                      <details className="alex-src"><summary>Sources</summary>
                        <ol>{t.sources.map((s) => <li key={s.n}>{s.label}{s.detail.map((d) => <div key={d}>{d}</div>)}</li>)}</ol>
                      </details>
                    )}
                    {t.trace && t.id === lastAlex && !busy && (
                      <span className="alex-rate">
                        {t.rated ? <small>Thanks</small> : <><button type="button" className="quiet" onClick={() => void rate(t, 1)}>Helpful</button><button type="button" className="quiet" onClick={() => void rate(t, -1)}>Not helpful</button></>}
                      </span>
                    )}
                  </footer>
                )}
                {t.failed && !t.noRetry && <div className="actions"><button type="button" className="btn" onClick={retry}>Try again</button></div>}
              </div>
            ))}
            </>}
          </div>
          {view === 'chat' && turns.length > 0 && follow.length > 0 && !busy && <div className="alex-more" role="group" aria-label="What next">{follow.map((c) => <button key={c.id} type="button" className="alex-pill" onClick={() => pick(c)}>{c.label}{c.prefill ? '…' : ''}</button>)}{chips.some((c) => c.id === 'space-fit') && <button type="button" className="alex-pill" onClick={() => setMeasuring(true)}>Measure a space</button>}</div>}
          {(attached || preparing) && (
            <div className="alex-attached">
              {attached ? <img src={attached.url} alt="The photo you attached" /> : <span className="skeleton"><i /></span>}
              <small>{preparing ? 'Getting the photo ready' : start.photo ? 'Read here for label codes. The photo is also sent to describe the item, and is not kept.' : 'Read here for label codes. The photo stays on this device.'}</small>
              {attached && <button type="button" className="quiet" onClick={() => setAttached(null)}>Remove</button>}
            </div>
          )}
          {measuring && <SpaceMeasure onMeasure={(photo) => measurePhoto(api, photo, store)} onClose={() => setMeasuring(false)} onUse={(q) => { setMeasuring(false); setText(q); input.current?.focus() }} />}
          <form className="alex-form" onSubmit={submit}>
            <label className="visually-hidden" htmlFor="alex-q">Your question</label>
            <input id="alex-q" ref={input} value={text} maxLength={500} autoComplete="off" placeholder="Message George" onChange={(e) => setText(e.target.value)} disabled={busy} />
            <div className="alex-form-row">
              <label className="alex-attach" aria-label="Attach a photo" aria-disabled={busy || preparing}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                <input type="file" accept="image/*" className="visually-hidden" onChange={(e) => void attach(e)} disabled={busy || preparing} />
              </label>
              <button type="submit" className="alex-send" aria-label="Send" disabled={busy || preparing || (!text.trim() && !attached)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
              </button>
            </div>
          </form>
          {confirmDialog}
        </section>
      )}
    </>
  )
}
