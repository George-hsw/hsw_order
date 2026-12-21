import { useEffect, useMemo, useRef, useState } from 'react'
import GeorgeStar from './GeorgeStar'
import { NO_VOICE, aussie, bargeWatcher, hush, pieces, playClip, pronounceCodes, speak, startRecording, turnWatcher, unlockAudio } from './lib/ai/voice'
import { TalkSession, type AnswerCtx, type Spoken, type TalkMode, type TalkState, type TalkView } from './lib/ai/talkSession'

export type { Spoken }

const SAYS: Record<TalkState, string> = { idle: 'Talk is off', starting: 'Starting the microphone…', listening: 'Listening', thinking: 'Hang on a tick…', speaking: 'George is speaking', paused: 'Paused' }
const TAP: Record<TalkState, string> = { idle: 'Start talking', starting: 'Starting', listening: 'Send now', thinking: 'Thinking', speaking: 'Stop George and talk', paused: 'Start talking' }

interface Props {
  clip: (speech: { text: string; voice: string }) => Promise<string> // the words, as a recording (used only when the voice did not come with the answer)
  hear: (audio: { data: string; format: string }) => Promise<string> // the recording, as words
  answer: (words: string, voice: AnswerCtx) => Promise<Spoken | null> // null: the chat has taken over
  onDone: () => void
}

const BARGE_KEY = 'hsw:george:barge' // may George be talked over on this device (off unless chosen)

/** Talk mode. The conversation itself lives in TalkSession (src/lib/ai/talkSession.ts); this only shows its state and passes taps on. Everything said is also in the chat. */
export default function GeorgeTalk(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const orb = useRef<HTMLButtonElement>(null)
  const silent = useRef<() => void>(() => undefined)
  const session = useMemo(() => new TalkSession({
    record: (onLimit, onLevel) => startRecording(onLimit, onLevel),
    hear: (a) => latest.current.hear(a),
    answer: (w, ctx) => latest.current.answer(w, ctx),
    clip: (piece) => latest.current.clip({ text: pronounceCodes(piece), voice: 'george' }),
    player: {
      play: (audio, done, failed) => playClip(audio, done, failed),
      say: (words, done) => { speak(words, done, () => silent.current()); return hush },
      silence: hush,
    },
    pieces, turnWatcher, bargeWatcher,
    line: (t, plain, n) => aussie(t, plain, n),
    now: () => performance.now(),
    after: (fn, ms) => window.setTimeout(fn, ms),
    cancel: (h) => window.clearTimeout(h as number),
    onChange: (v) => { setView(v); orb.current?.style.setProperty('--level', String(v.level)) },
    onDone: () => latest.current.onDone(),
  }), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = useState<TalkView>(() => session.view())
  silent.current = () => session.pause(NO_VOICE)

  useEffect(() => {
    try { session.setBarge(localStorage.getItem(BARGE_KEY) === '1') } catch { /* off */ }
    void session.start()
    return () => session.stop()
  }, [session])

  // Talking over George needs the microphone open while he speaks: it is only listened to for a confirmed interruption, and what is heard meanwhile is thrown away.
  const chooseBarge = (on: boolean) => { session.setBarge(on); try { localStorage.setItem(BARGE_KEY, on ? '1' : '0') } catch { /* the choice just is not remembered */ } }
  const tap = () => { unlockAudio(); if (view.state === 'speaking') session.bargeIn(); else session.tap() }
  const mode = (m: TalkMode) => session.setMode(m)

  return (
    <div className="george-talk">
      <button ref={orb} type="button" data-hold={view.mode === 'hold' ? '' : undefined} className={`george-orb ${view.state}`} aria-label={TAP[view.state]} disabled={view.state === 'starting' || view.state === 'thinking'}
        onClick={view.mode === 'hold' ? undefined : tap}
        onPointerDown={view.mode === 'hold' ? (e) => { unlockAudio(); e.currentTarget.setPointerCapture?.(e.pointerId); void session.holdStart() } : undefined}
        onPointerUp={view.mode === 'hold' ? () => session.holdEnd() : undefined}
        onPointerCancel={view.mode === 'hold' ? () => session.holdCancel() : undefined}>
        <i /><i /><GeorgeStar />
      </button>
      <p role="status"><b>{SAYS[view.state]}</b></p>
      {view.problem && <p role="alert">{view.problem}</p>}
      <div className="george-talk-words" aria-live="polite">
        {view.heard && <small className="muted">You said: {view.heard}</small>}
        {view.reply && <p>{view.reply}</p>}
      </div>
      <div className="george-talk-switches">
        <label className="george-draft-keep"><input type="checkbox" checked={view.mode === 'hold'} onChange={(e) => mode(e.target.checked ? 'hold' : 'hands-free')} /><span>Hold the star to talk</span></label>
        <label className="george-draft-keep"><input type="checkbox" checked={view.micMuted} onChange={() => session.toggleMic()} /><span>Mute my microphone</span></label>
        <label className="george-draft-keep"><input type="checkbox" checked={view.speakerMuted} onChange={() => session.toggleSpeaker()} /><span>Mute George’s voice (captions stay)</span></label>
        <label className="george-draft-keep"><input type="checkbox" checked={view.barge} onChange={(e) => chooseBarge(e.target.checked)} /><span>Let me talk over George (trial)</span></label>
      </div>
      <button type="button" className="btn" onClick={() => latest.current.onDone()} autoFocus>End and show chat</button>
    </div>
  )
}
