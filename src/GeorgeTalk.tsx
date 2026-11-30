import { useEffect, useRef, useState } from 'react'
import GeorgeStar from './GeorgeStar'
import { NO_VOICE, aussie, bargeWatcher, hush, say, startRecording, turnWatcher, unlockAudio, type Recording } from './lib/ai/voice'

export interface Spoken { text: string; check: boolean; plain: boolean } // check: something to look at in the chat; plain: a real answer, not a refusal or failure

type Stage = 'starting' | 'listening' | 'thinking' | 'speaking' | 'paused'
const SAYS: Record<Stage, string> = { starting: 'Starting the microphone…', listening: 'Listening', thinking: 'Hang on a tick…', speaking: 'George is speaking', paused: 'Paused' }
const TAP: Record<Stage, string> = { starting: 'Starting', listening: 'Send now', thinking: 'Thinking', speaking: 'Stop George and talk', paused: 'Start talking' }

interface Props {
  clip: (speech: { text: string; voice: string }) => Promise<string> // the words, as a recording
  hear: (audio: { data: string; format: string }) => Promise<string> // the recording, as words
  answer: (words: string) => Promise<Spoken | null> // null: the chat has taken over
  onDone: () => void
}

const BARGE_KEY = 'hsw:george:barge' // may George be talked over on this device (off unless chosen)

/** Talk mode: listen until the person pauses, send, say the answer, listen again. Everything said is also in the chat. */
export default function GeorgeTalk(props: Props) {
  const [stage, setStage] = useState<Stage>('starting')
  const [heard, setHeard] = useState('')
  const [reply, setReply] = useState('')
  const [problem, setProblem] = useState('')
  const [barge, setBarge] = useState(() => { try { return localStorage.getItem(BARGE_KEY) === '1' } catch { return false } })
  const bargeOn = useRef(barge)
  bargeOn.current = barge
  const chooseBarge = (on: boolean) => { setBarge(on); try { localStorage.setItem(BARGE_KEY, on ? '1' : '0') } catch { /* the choice just is not remembered */ } }
  const orb = useRef<HTMLButtonElement>(null)
  const recording = useRef<Recording | null>(null)
  const answered = useRef(0) // picks a different opener each time
  const turn = useRef(0) // a newer turn, or closing, makes anything still on its way from an older one count for nothing
  const latest = useRef(props)
  latest.current = props
  const level = (v: number) => orb.current?.style.setProperty('--level', String(v))

  function drop() { turn.current++; recording.current?.cancel(); recording.current = null; hush(); level(0) }
  function pause(why = '') { drop(); setProblem(why); setStage('paused') }

  // George's natural voice; the computer's own voice takes over if it cannot be had.
  const aloud = (text: string, after: () => void) => {
    let silent = false
    void say(text, (piece) => latest.current.clip({ text: piece, voice: 'george' }), () => (silent ? pause(NO_VOICE) : after()), () => { silent = true })
    if (bargeOn.current) void watchForBarge(turn.current)
  }

  // Talking over George stops him and listens. What is heard meanwhile is thrown away, never sent.
  async function watchForBarge(mine: number) {
    const watch = bargeWatcher()
    const from = performance.now()
    try {
      const r = await startRecording(() => undefined, (v) => { if (mine === turn.current && watch(v, performance.now() - from)) void listen() })
      if (mine !== turn.current) { r.cancel(); return }
      recording.current = r // the next turn, a tap or closing releases the microphone
    } catch { /* no microphone: George just finishes speaking */ }
  }

  async function listen() {
    drop()
    const mine = turn.current
    setProblem(''); setStage('starting')
    const watch = turnWatcher()
    const from = performance.now()
    let ended = false
    const end = (send: boolean) => {
      if (ended || mine !== turn.current) return
      ended = true
      if (send) void finish(mine)
      else pause('Didn’t catch anything, mate. Tap the star to have a yarn.')
    }
    try {
      const r = await startRecording(() => end(true), (v) => {
        level(Math.min(1, v * 6))
        const verdict = watch(v, performance.now() - from)
        if (verdict !== 'wait') end(verdict === 'send')
      })
      if (mine !== turn.current) { r.cancel(); return }
      recording.current = r
      setStage('listening')
    } catch { if (mine === turn.current) pause('The microphone is not available. Allow it for this site, or type your question.') }
  }

  async function finish(mine: number) {
    const r = recording.current
    if (!r) return
    recording.current = null
    level(0); setStage('thinking')
    try {
      const audio = await r.stop()
      if (mine !== turn.current) return
      if (!audio) { pause('Nothing was recorded. Tap the star to try again.'); return }
      const words = await latest.current.hear(audio)
      if (mine !== turn.current) return
      setHeard(words); setReply('')
      const said = await latest.current.answer(words)
      if (mine !== turn.current || !said) return
      const line = aussie(said.text, said.plain, answered.current++)
      setReply(line); setStage('speaking')
      const after = () => { if (mine !== turn.current) return; if (said.check) latest.current.onDone(); else void listen() }
      aloud(said.check ? `${line} Have a squiz in the chat.` : line, after)
    } catch (e) { if (mine === turn.current) pause(e instanceof Error ? e.message : 'Voice did not work. Type your question instead.') }
  }

  useEffect(() => { void listen(); return drop }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Every tap unlocks sound again (a phone call or locking the screen can take it away).
  const tap = () => { if (stage === 'listening') { unlockAudio(); void finish(turn.current) } else { hush(); unlockAudio(); void listen() } }

  return (
    <div className="george-talk">
      <button ref={orb} type="button" className={`george-orb ${stage}`} aria-label={TAP[stage]} disabled={stage === 'starting' || stage === 'thinking'} onClick={tap}>
        <i /><i /><GeorgeStar />
      </button>
      <p role="status"><b>{SAYS[stage]}</b></p>
      {problem && <p>{problem}</p>}
      <div className="george-talk-words" aria-live="polite">
        {heard && <small className="muted">You said: {heard}</small>}
        {reply && <p>{reply}</p>}
      </div>
      <label className="george-draft-keep"><input type="checkbox" checked={barge} onChange={(e) => chooseBarge(e.target.checked)} /><span>Let me talk over George (trial)</span></label>
      <button type="button" className="btn" onClick={() => latest.current.onDone()} autoFocus>End and show chat</button>
    </div>
  )
}
