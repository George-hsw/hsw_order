import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from 'react'
import GeorgeQuote from './GeorgeQuote'
import GeorgeTalk from './GeorgeTalk'
import { resultCsv, scopeChips } from './lib/ai/scope'
import type { AnswerCtx, Spoken } from './lib/ai/talkSession'
import { NO_VOICE, canRecord, canSpeak, hush, speak, startRecording, unlockAudio, type Recording } from './lib/ai/voice'
import { answerFlow, startFlow, startIntent, summary, type Flow, type Option, type QuoteContext, type Reply } from './lib/ai/quoteFlow'
import { loadQuoteContext } from './lib/ai/quoteContext'
import { saveNewDocument } from './lib/quoteSave'
import type { Computed, QuoteInput } from './lib/quote'
import GeorgeStar from './GeorgeStar'
import Reveal, { Words } from './Reveal'
import { byTime, nextChips, AGENT_LABEL } from './lib/ai/chips'
import { staleNote } from './lib/ai/fresh'
import { GEORGE_ASK, setGeorgeAvailable } from './lib/ai/ask'
import { statusFor } from './lib/ai/stream'
import { agentForPage } from './lib/ai/page'
import { screenContext } from './lib/ai/screen'
import { supabase, DEMO } from './lib/supabase'
import { useToast } from './Toast'
import { ask, fetchSpeech, loadChips, measurePhoto, sendFeedback, transcribeAudio } from './lib/ai/chat'
import type { GeorgeEvent, Source, Start } from './lib/ai/chat'
import { isImageFile, prepareImage } from './lib/ai/image'
import { readLabel } from './lib/ai/ocr'
import SpaceMeasure from './SpaceMeasure'
import GeorgeChart from './GeorgeChart'
import GeorgeMemory from './GeorgeMemory'
import { chartAsk, chartFor, reportCsv, reshape, shaped, type ChartSpec } from './lib/ai/chartFor'
import GeorgeDraft from './GeorgeDraft'
import GeorgeReminder, { type ReminderDraft } from './GeorgeReminder'
import type { DraftLine, DraftMeta } from './lib/ai/draft'
import { useConfirm } from './Confirm'
import { deleteChat, latestChat, listChats, openChat, toShown } from './lib/ai/history'
import type { ChatSummary } from './lib/ai/history'
import { saveOrShare } from './lib/native'

interface Turn { scope?: { chips: string[]; rows: Record<string, unknown>[] }; report?: { rows: Record<string, unknown>[]; comparable: boolean; follow: { label: string; question: string }[] }; options?: Option[]; card?: { quote: QuoteInput; computed: Computed }; noRetry?: boolean; chart?: ChartSpec; revealed?: boolean; at?: number; agent?: string; id: number; who: 'me' | 'george'; text: string; restored?: boolean; status?: string; note?: string; conf?: { level: 'high' | 'medium' | 'low'; reasons: string[] }; sources?: Source[]; draft?: { meta: DraftMeta; lines: DraftLine[] }; more?: { meta: DraftMeta; lines: DraftLine[] }[]; reminder?: ReminderDraft; failed?: boolean; trace?: string; question?: string; rated?: boolean; photo?: string }
interface Attached { url: string; dataUrl: string; line: Promise<string> } // line: label codes read in the browser (the photo itself stays on the device for this)
interface Request { text: string; image?: string; line: string }

// Only an answer George is not sure about says so; a confident one needs no label.
const UNSURE = { medium: 'Fairly sure', low: 'Not sure, please check' } as const
const URL_ = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''}/functions/v1/ai-chat`
// The earlier-chats helpers only need select, delete and equality, so they take a small shape instead of the whole client type.
const history = supabase as unknown as Parameters<typeof listChats>[0]
const api = { url: URL_, token: async () => (await supabase?.auth.getSession())?.data.session?.access_token ?? null }

/** The rows behind a typed answer as a spreadsheet file, made on the device from what is already on screen. */
function downloadRows(rows: Record<string, unknown>[]) {
  void saveOrShare(new Blob(['\uFEFF', resultCsv(rows)], { type: 'text/csv' }), `george-${new Date().toLocaleDateString('en-CA')}.csv`)
}

/** The report as a spreadsheet file, made on the device from the rows already on screen. */
function downloadReport(r: { rows: Record<string, unknown>[]; comparable: boolean }) {
  void saveOrShare(new Blob(['\uFEFF', reportCsv(r.rows, r.comparable)], { type: 'text/csv' }), `sales-report-${new Date().toLocaleDateString('en-CA')}.csv`)
}

/** George, the assistant. The launcher only appears when the server says it is switched on for this person; the chips come from the server too. */
const ALOUD_KEY = 'hsw.george.aloud'

export default function George({ page }: { page?: string }) {
  const hint = agentForPage(page) // the agent for the screen the person is on
  const [start, setStart] = useState<Start | null>(null) // null: not available, so nothing shows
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
  const told = useRef<string>() // the screen's store as of the last answered question: a different one now outranks the store the chat was about
  const toast = useToast()
  const next = useRef(1)
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const abort = useRef<AbortController | null>(null)
  // A quote or customer order being made by chatting (lib/ai/quoteFlow). It runs here in the browser: nothing typed during it goes to the server or a model.
  const flow = useRef<Flow | null>(null)
  const flowData = useRef<{ ctx: QuoteContext; ids: Map<string, string> } | null>(null)
  const [making, setMaking] = useState(false)
  // Voice: one recording at a time; the words come back into the message box to be checked before they are sent.
  const recording = useRef<Recording | null>(null)
  const [voice, setVoice] = useState<'idle' | 'starting' | 'recording' | 'hearing'>('idle')
  const [talking, setTalking] = useState(false) // talk mode: speak, hear the answer, speak again
  const [aloud, setAloud] = useState(() => { try { return localStorage.getItem(ALOUD_KEY) === '1' } catch { return false } })
  const toggleAloud = () => { const on = !aloud; setAloud(on); if (!on) hush(); try { localStorage.setItem(ALOUD_KEY, on ? '1' : '0') } catch { /* the choice just is not remembered */ } }
  async function finishRecording() {
    const r = recording.current
    if (!r) return
    recording.current = null
    setVoice('hearing')
    try {
      const audio = await r.stop()
      if (!audio) { toast.info('Nothing was recorded. Try again.'); return }
      const words = await transcribeAudio(api, audio)
      setText((t) => (t.trim() ? `${t.trim()} ${words}` : words).slice(0, 500))
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Voice did not work. Type your question instead.') }
    finally { setVoice('idle'); window.setTimeout(() => input.current?.focus(), 0) }
  }
  async function mic() {
    if (voice === 'recording') { void finishRecording(); return }
    if (voice !== 'idle') return
    hush()
    setVoice('starting')
    try { recording.current = await startRecording(() => void finishRecording()); setVoice('recording') }
    catch { setVoice('idle'); toast.error('The microphone is not available. Allow it for this site, or type your question.') }
  }
  useEffect(() => () => { recording.current?.cancel(); hush() }, [])
  const endFlow = () => { flow.current = null; setMaking(false) }

  function showReply(shown: string, r: Reply) {
    const id = next.current++
    flow.current = r.flow.step === 'cancelled' ? null : r.flow
    setMaking(flow.current !== null)
    const data = flowData.current
    const card = r.review && data ? { quote: r.flow.quote, computed: summary(r.flow, data.ctx) } : undefined
    setTurns((t) => [...t.map((x) => (x.options ? { ...x, options: undefined } : x)), { id, who: 'me', text: shown }, { id: id + 0.5, who: 'george', text: r.say, at: Date.now(), revealed: true, options: r.options, card }])
    setView('chat')
  }
  async function beginFlow(shown: string, docType: Reply['flow']['quote']['docType'] | null) {
    setBusy(true)
    try {
      flowData.current = await loadQuoteContext()
      showReply(shown, startFlow(docType, flowData.current.ctx))
    } catch { toast.error('Could not start it: the stores or the price list did not load. Try again.') }
    finally { setBusy(false); input.current?.focus() }
  }
  const stepFlow = (value: string, shown = value) => { if (flow.current && flowData.current) showReply(shown, answerFlow(flow.current, value, flowData.current.ctx)) }
  async function saveFlow(): Promise<string> {
    const f = flow.current, data = flowData.current
    const storeId = f && data ? data.ids.get(f.quote.storeName) : undefined
    if (!f || !data || !storeId) throw new Error('This one can no longer be saved. Start it again.')
    const saved = await saveNewDocument(f.quote, storeId, (q) => summary({ ...f, quote: q }, data.ctx))
    endFlow()
    setTurns((t) => t.map((x) => (x.options ? { ...x, options: undefined } : x))) // it is saved: nothing left to add to it
    return saved.docNumber
  }
  const lastCard = [...turns].reverse().find((x) => x.card)?.id
  const last = useRef<Request | null>(null)

  useEffect(() => {
    if (DEMO || !supabase) return
    let live = true
    // Ask the database first (a cheap call): only people the assistant is switched on for wake the assistant function at all.
    Promise.resolve(supabase.rpc('ai_ok')).then((r) => (r.data === true ? loadChips(api, fetch, hint) : null)).catch(() => null).then((s) => { if (live) setStart(s) })
    return () => { live = false; abort.current?.abort() }
  }, [])
  useEffect(() => { if (open) input.current?.focus() }, [open])
  // After a reload, or the app reopened, the chat from earlier today carries on where it stopped. Anything older waits under History.
  const resumed = useRef(false)
  useEffect(() => {
    if (!start || resumed.current) return
    resumed.current = true
    void latestChat(history).then((c) => {
      if (!c || chatId.current || next.current > 1) return // a new question was already asked: leave that chat alone
      setTurns(toShown(c.turns)); next.current = c.turns.length * 2 + 2; chatId.current = c.id
    })
  }, [start])
  // Other screens can hand George a question ("Ask George about this item"); they only offer it while George is available to this person.
  const asked = useRef<(text: string) => void>(() => undefined)
  const available = start !== null
  useEffect(() => { setGeorgeAvailable(available); return () => setGeorgeAvailable(false) }, [available])
  useEffect(() => {
    const on = (e: Event) => { const t = (e as CustomEvent<{ text?: string }>).detail?.text; if (t) asked.current(t) }
    window.addEventListener(GEORGE_ASK, on)
    return () => window.removeEventListener(GEORGE_ASK, on)
  }, [])
  // The suggestions follow the screen: when the person moves to another one, ask for the chips that fit it (only once George is available at all).
  const shownFor = useRef(hint)
  useEffect(() => {
    if (shownFor.current === hint) return
    shownFor.current = hint
    if (start === null) return
    let live = true
    loadChips(api, fetch, hint).then((s) => { if (live && s) setStart(s) }).catch(() => undefined)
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
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [turns, talking])
  useEffect(() => () => { if (attached) URL.revokeObjectURL(attached.url) }, [attached])

  if (start === null) return null
  const chips = byTime(start.chips, new Date(), hint)
  const lastGeorge = [...turns].reverse().find((x) => x.who === 'george' && x.text)?.id // the rating buttons belong to the newest answer only
  const follow = nextChips(chips, turns.flatMap((t) => (t.who === 'me' ? [t.text] : [])), [...turns].reverse().find((t) => t.who === 'george' && t.agent)?.agent)

  const close = () => { recording.current?.cancel(); recording.current = null; setVoice('idle'); setTalking(false); hush(); setOpen(false) }
  const enter = () => { setPeek(false); setOpen(true) }

  const newChat = () => { if (busy) return; setTalking(false); hush(); endFlow(); setTurns([]); chatId.current = null; told.current = undefined; last.current = null; setView('chat'); input.current?.focus() }
  async function showHistory() { setTalking(false); setView('history'); setChats(null); setChats(await listChats(history)) }
  async function reopen(c: ChatSummary) {
    if (busy) return
    const stored = await openChat(history, c.id)
    if (!stored) { toast.error('That chat could not be opened.'); setChats((all) => (all ?? []).filter((x) => x.id !== c.id)); return }
    endFlow(); setTurns(toShown(stored)); next.current = stored.length * 2 + 2; chatId.current = c.id; told.current = undefined; last.current = null; setView('chat')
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

  /** Sends one question. Returns what to say back; with quiet, the caller does the saying. */
  async function run(req: Request, quiet = false, voice?: AnswerCtx): Promise<Spoken> {
    const id = next.current++
    last.current = req
    setView('chat')
    setBusy(true)
    const shown = req.text || 'What is this item?'
    setTurns((t) => [...t, { id, who: 'me', text: shown, photo: req.image ? 'Photo attached' : req.line ? 'Label read from photo' : undefined }, { id: id + 0.5, who: 'george', text: '', at: Date.now() }])
    const patch = (f: (t: Turn) => Turn) => setTurns((all) => all.map((t) => (t.id === id + 0.5 ? f(t) : t)))
    abort.current = new AbortController()
    const screen = screenContext() // the store (and vendor) chosen on the screen behind George
    const onEvent = (e: GeorgeEvent) => {
      // A reminder George prepared reaches the screen as a card to check and save. George does not save it.
      if (e.type === 'tool_end' && e.result.report) { const r = e.result.report; patch((t) => ({ ...t, report: { rows: (e.result.rows ?? []) as Record<string, unknown>[], comparable: r.comparable, follow: r.follow } })) }
      if (e.type === 'tool_end' && e.result.evidence && !e.result.draft && !e.result.reminder && Array.isArray(e.result.rows) && e.result.rows.length > 0) { const chips = scopeChips(e.result.evidence); const rs = e.result.rows as Record<string, unknown>[]; patch((t) => ({ ...t, scope: { chips, rows: rs } })) }
      if (e.type === 'tool_end' && e.result.reminder) { const r = e.result.reminder; patch((t) => ({ ...t, reminder: r })) }
      const status = statusFor(e)
      if (status) patch((t) => (t.text ? t : { ...t, status }))
      if (e.type === 'chat') { chatId.current = e.chatId; told.current = screen.storeId }
      else if (e.type === 'start' && e.traceId) patch((t) => ({ ...t, trace: e.traceId, question: shown, agent: e.agent }))
      else if (e.type === 'token') patch((t) => ({ ...t, text: t.text ? `${t.text} ${e.text}` : e.text }))
      else if (e.type === 'tool_end' && !e.result.draft && chartFor(e.tool, e.result)) patch((t) => ({ ...t, chart: shaped(chartFor(e.tool, e.result), shown) ?? t.chart }))
      else if (e.type === 'tool_end' && e.result.draft && Array.isArray(e.result.rows)) patch((t) => { const all = (e.result.drafts?.length ? e.result.drafts : [e.result.draft!]); const lines = e.result.rows as DraftLine[]; const mine = (m: DraftMeta) => (all.length > 1 ? lines.filter((l) => l.vendor_no === m.vendor_no) : lines); return { ...t, draft: { meta: all[0], lines: mine(all[0]) }, more: all.slice(1).map((m) => ({ meta: m, lines: mine(m) })) } })
      else if (e.type === 'tool_end' && e.result.as_of) patch((t) => ({ ...t, note: staleNote(e.result.as_of) ?? t.note }))
      else if (e.type === 'no_answer') patch((t) => ({ ...t, chart: undefined, report: undefined, scope: undefined, draft: undefined, more: undefined, reminder: undefined, note: undefined }))
      else if (e.type === 'sources') patch((t) => ({ ...t, sources: e.items }))
      else if (e.type === 'confidence') patch((t) => ({ ...t, conf: { level: e.level, reasons: e.reasons } }))
      // A held-back answer is followed by its own plain-words text, so that block says nothing on screen; every other block is the message itself.
      else if ((e.type === 'guardrail_block' && e.layer !== 'output') || e.type === 'breakpoint') patch((t) => ({ ...t, text: e.reason }))
      else if (e.type === 'error') patch((t) => ({ ...t, text: e.message, failed: true, noRetry: e.retryable === false })) // asking again cannot help when the setup is wrong or the request was refused
      else if (e.type === 'end' && e.degraded) patch((t) => ({ ...t, note: t.note ? `${t.note}. Showing figures only, the assistant is busy.` : 'Showing figures only, the assistant is busy.' }))
    }
    let spoken = '' // the answer's words, to read aloud once it has all arrived
    let instead = '' // what the screen says when there is no answer (refused, or failed)
    let check = false // the answer came with something to look at and save
    let held = false // refused or failed: said exactly as written
    const message = [req.text, req.line].filter(Boolean).join('\n')
    const listen = (e: GeorgeEvent) => {
      if (e.type === 'speech') { voice?.onSpeech(e); return } // the voice belongs to Talk mode's one player; nothing else in the chat reads it
      if (e.type === 'token') spoken = `${spoken} ${e.text}`
      else if (e.type === 'no_answer') { held = true; check = false }
      else if (e.type === 'breakpoint' || (e.type === 'guardrail_block' && e.layer !== 'output')) instead = e.reason
      else if (e.type === 'error') instead = e.message
      else if (e.type === 'tool_end' && (e.result.draft || e.result.reminder)) check = true
      else if (e.type === 'end' && voice) voice.onEnd({ text: spoken.trim() || instead, check, plain: !held })
      else if (e.type === 'end' && aloud && !quiet) speak(spoken, undefined, () => toast.error(NO_VOICE))
      if (e.type === 'breakpoint' || e.type === 'guardrail_block' || e.type === 'error') held = true
      onEvent(e)
    }
    try { await ask(api, message, listen, (voice?.signal ?? abort.current.signal), fetch, req.image, chatId.current ?? undefined, hint, { ...screen, changed: screen.storeId !== told.current }, voice?.speak) }
    catch (err) { if (!abort.current.signal.aborted) { held = true; instead = err instanceof Error ? err.message : 'George could not answer. Please try again.'; patch((t) => ({ ...t, text: instead, failed: true })) } }
    finally { setBusy(false); input.current?.focus() }
    return { text: spoken.trim() || instead, check, plain: !held }
  }

  async function send(message: string) {
    const q = message.trim()
    if (busy || preparing || (!q && !attached)) return
    const photo = attached
    if (!photo) {
      if (flow.current) { setText(''); stepFlow(q); return }
      const intent = startIntent(q)
      if (intent) { setText(''); await beginFlow(q, intent.docType); return }
      // "Line chart?" redraws the chart just shown from the same figures: nothing is looked up again and no model is asked.
      const shape = chartAsk(q)
      const shown = shape ? [...turns].reverse().find((t) => t.who === 'george' && t.chart)?.chart : undefined
      if (shape && shown) {
        const r = reshape(shown, shape), id = next.current++
        setText('')
        setTurns((t) => [...t, { id, who: 'me', text: q }, { id: id + 0.5, who: 'george', text: r.say, at: Date.now(), revealed: true, ...(r.chart ? { chart: r.chart } : {}) }])
        return
      }
    }
    setText(''); setAttached(null)
    const line = photo ? await photo.line : ''
    // The photo goes to the server only when a vision model is available; the label codes read here travel as plain words either way.
    if (photo && !start!.photo && !line) toast.info('Photo search is not switched on, and I could not read a code on the label. Type what you are looking for.')
    if (!q && !line && !(photo && start!.photo)) return
    await run({ text: q, image: photo && start!.photo ? photo.dataUrl : undefined, line })
  }
  // A spoken question in talk mode. Making a quote moves back to the chat, where customer details are typed.
  async function answerAloud(words: string, voice: AnswerCtx): Promise<Spoken | null> {
    const intent = startIntent(words)
    if (intent) { setTalking(false); await beginFlow(words, intent.docType); return null }
    return run({ text: words.slice(0, 500), line: '' }, true, voice)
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
        <div ref={dock} className={`george-dock${peek ? ' on' : ''}`}>
          <button ref={launcher} type="button" className="george-launch" data-tourtarget="george" aria-label="Ask George" aria-expanded={peek} aria-controls="george-peek" onClick={() => setPeek((p) => !p)}><GeorgeStar /></button>
          <div id="george-peek" className="george-peek" role="group" aria-label="Suggestions">
            {/* Two quick questions and a way to type: the same few pills most assistants show, so the corner stays light. The rest are inside the chat. */}
            <button type="button" className="george-peek-item george-peek-own" style={{ '--i': 0 } as CSSProperties} onClick={enter}>Ask anything</button>
            {chips.filter((c) => !c.prefill).slice(0, 2).map((c, i) => <button key={c.id} type="button" className="george-peek-item" style={{ '--i': i + 1 } as CSSProperties} onClick={() => { enter(); pick(c) }}>{c.label}</button>)}
          </div>
        </div>
      )}
      {open && (
        <section className="george" role="dialog" aria-label="George, your assistant" onKeyDown={(e) => { if (e.key === 'Escape' && !measuring) close() }}>
          <header className="george-head">
            <h2><GeorgeStar className="george-mark" /><span>George</span></h2>
            <div className="george-tools">
              {canSpeak() && (
                <button type="button" className="quiet george-aloud" aria-pressed={aloud} aria-label="Read answers aloud" title={aloud ? 'Reading answers aloud' : 'Read answers aloud'} onClick={toggleAloud}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={aloud ? 'M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13' : 'M11 5 6 9H3v6h3l5 4zM16 9.5l5 5M21 9.5l-5 5'} /></svg>
                </button>
              )}
              <button type="button" className="quiet" aria-pressed={view === 'history'} onClick={() => (view === 'history' ? setView('chat') : void showHistory())}>History</button>
              {turns.length > 0 && <button type="button" className="quiet" disabled={busy} onClick={newChat}>New chat</button>}
            </div>
            <button type="button" className="modal-x george-x" aria-label="Close George" onClick={close}>×</button>
          </header>
          {talking && <GeorgeTalk clip={(speech) => fetchSpeech(api, speech)} hear={(audio) => transcribeAudio(api, audio)} answer={answerAloud} onDone={() => setTalking(false)} />}
          <div className="george-log" ref={log} role="log" aria-live="polite" hidden={talking}>
            {view === 'history' ? (
              <div className="george-history">
                <GeorgeMemory />
                <p className="muted">Your earlier chats. Only you can see them, and they are removed after 90 days.</p>
                {chats === null ? <div className="skeleton" aria-label="Loading your chats"><i /><i /></div>
                  : chats.length === 0 ? <p>No earlier chats yet.</p>
                  : <ul>{chats.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="george-hist-open" onClick={() => void reopen(c)}><b>{c.title || 'Chat'}</b><small>{new Date(c.updated_at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}</small></button>
                      <button type="button" className="quiet" aria-label={`Delete the chat ${c.title || 'Chat'}`} onClick={() => void remove(c)}>Delete</button>
                    </li>
                  ))}</ul>}
              </div>
            ) : <>
            {turns.length === 0 && (
              <div className="george-hello">
                <p>{start.many ? 'Ask about sales, stock, orders and quotes: I answer for the store chosen on your screen. Name another store, or say “all stores”. You can also' : 'Ask about your store’s sales, stock, orders and quotes, or'} attach a photo of an item or its label. To make one, say “new quote” or “new customer order”.</p>
                <small className="muted">Answers only from what you can see in this app.</small>
                {chips.length === 0 ? <p>There are no quick questions for your account yet. Type your own below.</p>
                  : <ul className="george-try" aria-label="Suggested questions">
                    {chips.map((c) => <li key={c.id} style={{ "--i": chips.indexOf(c) } as CSSProperties}><button type="button" onClick={() => pick(c)}><span>{c.label}{c.prefill ? '…' : ''}</span><small>{AGENT_LABEL[c.agent] ?? ''}</small></button></li>)}
                    {chips.some((c) => c.id === 'space-fit') && <li><button type="button" onClick={() => setMeasuring(true)}><span>Measure a space from a photo</span><small>Space</small></button></li>}
                  </ul>}
              </div>
            )}
            {turns.map((t) => (
              <div key={t.id} className={`george-turn from-${t.who}${t.failed ? ' error' : ''}`}>
                {t.who === 'george' && !t.text && busy ? <div className="george-wait" role="status" aria-label="George is working"><GeorgeStar className="george-working" />{t.status && <small className="george-status" aria-hidden="true">{t.status}</small>}</div>
                  : t.who === 'george' && t.text && !t.restored && !t.revealed ? <Reveal text={t.text} final={!busy} onDone={() => setTurns((all) => all.map((x) => (x.id === t.id ? { ...x, revealed: true } : x)))} onGrow={() => log.current?.scrollTo({ top: log.current.scrollHeight })} /> : <p>{t.who === 'george' ? <Words text={t.text} /> : t.text}</p>}
                {t.photo && <small>{t.photo}</small>}
                {t.chart && <GeorgeChart spec={t.chart} />}
                {t.report && t.report.rows.length > 0 && (
                  <div className="george-options" role="group" aria-label="More on this report">
                    {t.report.follow.map((f) => <button key={f.label} type="button" className="george-pill" disabled={busy} onClick={() => void send(f.question)}>{f.label}</button>)}
                    <button type="button" className="george-pill" onClick={() => downloadReport(t.report!)}>Download CSV</button>
                  </div>
                )}
                {t.scope && (
                  <div className="george-options" role="group" aria-label="What this answer covers">
                    {t.scope.chips.length > 0 && <small className="george-note">Covers: {t.scope.chips.join(' · ')}</small>}
                    <button type="button" className="george-pill" onClick={() => downloadRows(t.scope!.rows)}>Download CSV</button>
                  </div>
                )}
                {t.draft && <GeorgeDraft key={t.draft.meta.id} meta={t.draft.meta} lines={t.draft.lines} />}
                {t.more?.map((m) => <GeorgeDraft key={m.meta.id} meta={m.meta} lines={m.lines} />)}
                {t.reminder && <GeorgeReminder draft={t.reminder} />}
                {t.card && <GeorgeQuote quote={t.card.quote} computed={t.card.computed} onSave={saveFlow} active={t.id === lastCard} />}
                {t.options && <div className="george-options" role="group" aria-label="Choose one">{t.options.map((o) => <button key={o.value} type="button" className="george-pill" onClick={() => stepFlow(o.value, o.label)}>{o.label}</button>)}</div>}
                {t.who === 'george' && t.text && !t.failed && (t.at || t.note || (t.conf && t.conf.level !== 'high') || (t.sources && t.agent === 'ops') || (t.trace && t.id === lastGeorge && !busy)) && (
                  <footer className="george-foot">
                    {t.at && <small className="george-meta">George · {new Date(t.at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}</small>}
                    {t.note && <small className="george-note">{t.note}</small>}
                    {t.conf && t.conf.level !== 'high' && <details className="george-conf"><summary>{UNSURE[t.conf.level]}</summary><small>{t.conf.reasons.join(' ')}</small></details>}
                    {t.sources && t.agent === 'ops' && (
                      <details className="george-src"><summary>Sources</summary>
                        <ol>{t.sources.map((s) => <li key={s.n}>{s.label}{s.detail.map((d) => <div key={d}>{d}</div>)}</li>)}</ol>
                      </details>
                    )}
                    {t.trace && t.id === lastGeorge && !busy && (
                      <span className="george-rate">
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
          {!talking && view === 'chat' && turns.length > 0 && follow.length > 0 && !busy && !making && <div className="george-more" role="group" aria-label="What next">{follow.map((c) => <button key={c.id} type="button" className="george-pill" onClick={() => pick(c)}>{c.label}{c.prefill ? '…' : ''}</button>)}{chips.some((c) => c.id === 'space-fit') && <button type="button" className="george-pill" onClick={() => setMeasuring(true)}>Measure a space</button>}</div>}
          {(attached || preparing) && (
            <div className="george-attached">
              {attached ? <img src={attached.url} alt="The photo you attached" /> : <span className="skeleton"><i /></span>}
              <small>{preparing ? 'Getting the photo ready' : start.photo ? 'Read here for label codes. The photo is also sent to describe the item, and is not kept.' : 'Read here for label codes. The photo stays on this device.'}</small>
              {attached && <button type="button" className="quiet" onClick={() => setAttached(null)}>Remove</button>}
            </div>
          )}
          {measuring && <SpaceMeasure onMeasure={(photo) => measurePhoto(api, photo)} onClose={() => setMeasuring(false)} onUse={(q) => { setMeasuring(false); setText(q); input.current?.focus() }} />}
          <form className="george-form" onSubmit={submit} hidden={talking}>
            <label className="visually-hidden" htmlFor="george-q">Your question</label>
            <input id="george-q" ref={input} value={text} maxLength={500} autoComplete="off" placeholder="Message George" onChange={(e) => setText(e.target.value)} disabled={busy} />
            <div className="george-form-row">
              <label className="george-attach" aria-label="Attach a photo" aria-disabled={busy || preparing}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                <input type="file" accept="image/*" className="visually-hidden" onChange={(e) => void attach(e)} disabled={busy || preparing} />
              </label>
              {/* Not offered while a quote is being made: a customer's details are typed, never spoken to a model. */}
              {start.voice && canRecord() && !making && (
                <button type="button" className={`george-mic${voice === 'recording' ? ' on' : ''}`} aria-pressed={voice === 'recording'} aria-label={voice === 'recording' ? 'Stop recording' : 'Ask by voice'} disabled={busy || voice === 'starting' || voice === 'hearing'} onClick={() => void mic()}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3" /></svg>
                </button>
              )}
              {start.voice && canRecord() && !making && (
                <button type="button" className="george-mic george-talk-start" aria-label="Talk with George" title="Talk with George" disabled={busy || preparing || voice !== 'idle'} onClick={() => { hush(); unlockAudio(); setView('chat'); setTalking(true) }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4" /></svg>
                </button>
              )}
              {voice !== 'idle' && <small className="george-voice" role="status">{voice === 'recording' ? 'Listening. Tap the microphone to stop.' : voice === 'hearing' ? 'Writing it down…' : 'Starting the microphone…'}</small>}
              <button type="submit" className="george-send" aria-label="Send" disabled={busy || preparing || (!text.trim() && !attached)}>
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
