// Talking to George. The microphone records a short question and the server turns it into words (nothing is stored). From the microphone button the words land in the
// message box for the person to check and send; in talk mode (GeorgeTalk) a pause sends them and the answer is spoken. Talk mode can use a natural voice, which sends the
// answer to a speech service that keeps nothing; the read-aloud button, and the backup, use a voice built into the device, which sends nothing.

export const MAX_RECORD_SECONDS = 60

export const canRecord = (): boolean => typeof window !== 'undefined' && typeof window.MediaRecorder === 'function' && !!navigator.mediaDevices?.getUserMedia

/** The first recording type this browser can make, with the name the speech service knows it by. */
export function pickFormat(supported: (type: string) => boolean): { mime: string; format: 'webm' | 'm4a' | 'ogg' } | null {
  const choices = [['audio/webm;codecs=opus', 'webm'], ['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/ogg;codecs=opus', 'ogg']] as const
  const found = choices.find(([mime]) => supported(mime))
  return found ? { mime: found[0], format: found[1] } : null
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export interface Recording { stop: () => Promise<{ data: string; format: string } | null>; cancel: () => void }

const PAUSE_MS = 1500 // this much quiet after speech ends the question: long enough to think mid-sentence
const GIVE_UP_MS = 8000 // this long with no speech at all ends the turn with nothing sent
const BURST_MS = 150 // a shorter burst of sound is a click or a knock and counts for nothing
const SPEECH_MS = 350 // this much speech in all before a recording is worth sending

/** Decides from the microphone's loudness (0 to 1) when a spoken question is over. The bar for speech rises with steady background noise. */
export function turnWatcher(): (level: number, ms: number) => 'wait' | 'send' | 'quit' {
  let floor = 1, voiced = 0, burst = 0, previous = 0, lastVoice = 0
  return (level, ms) => {
    floor = Math.min(floor, level)
    if (level > Math.min(Math.max(floor * 3, 0.02), 0.08)) {
      const step = ms - previous
      const counted = burst >= BURST_MS
      burst += step
      if (burst >= BURST_MS) { voiced += counted ? step : burst; lastVoice = ms }
    } else burst = 0
    previous = ms
    if (voiced >= SPEECH_MS) return ms - lastVoice >= PAUSE_MS ? 'send' : 'wait'
    return ms >= GIVE_UP_MS ? 'quit' : 'wait'
  }
}

/** While George speaks: true once someone has talked over him. The bar is higher and longer than for a question, so his own voice from the speaker, a knock or a cough does not stop him. */
export function bargeWatcher(): (level: number, ms: number) => boolean {
  let since = -1
  return (level, ms) => {
    if (ms < 600 || level < 0.12) { since = -1; return false }
    if (since < 0) since = ms
    return ms - since >= 400
  }
}

/** Reports the microphone's loudness about twenty times a second until the returned function is called. */
function meter(stream: MediaStream, onLevel: (level: number) => void): () => void {
  const audio = new AudioContext()
  const analyser = audio.createAnalyser()
  analyser.fftSize = 1024
  audio.createMediaStreamSource(stream).connect(analyser)
  void audio.resume()
  const wave = new Float32Array(analyser.fftSize)
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(wave)
    onLevel(Math.sqrt(wave.reduce((sum, x) => sum + x * x, 0) / wave.length))
  }, 50)
  return () => { window.clearInterval(timer); void audio.close() }
}

/** Starts the microphone. onLimit fires if the person is still recording at the time limit; onLevel, if given, hears how loud it is. Throws when the microphone is refused. */
export async function startRecording(onLimit: () => void, onLevel?: (level: number) => void): Promise<Recording> {
  const kind = pickFormat((t) => MediaRecorder.isTypeSupported(t))
  if (!kind) throw new Error('This browser cannot record.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  const rec = new MediaRecorder(stream, { mimeType: kind.mime, audioBitsPerSecond: 32_000 })
  const parts: Blob[] = []
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
  rec.start()
  const timer = window.setTimeout(onLimit, MAX_RECORD_SECONDS * 1000)
  const unmeter = onLevel ? meter(stream, onLevel) : null
  let released = false
  const release = () => { if (released) return; released = true; window.clearTimeout(timer); unmeter?.(); stream.getTracks().forEach((t) => t.stop()) } // the microphone light goes out
  return {
    stop: () => new Promise((resolve) => {
      if (rec.state === 'inactive') { release(); resolve(null); return }
      rec.onstop = async () => {
        release()
        const bytes = new Uint8Array(await new Blob(parts, { type: kind.mime }).arrayBuffer())
        resolve(bytes.length > 200 ? { data: toBase64(bytes), format: kind.format } : null)
      }
      rec.stop()
    }),
    cancel: () => { try { rec.onstop = null; if (rec.state !== 'inactive') rec.stop() } finally { release() } },
  }
}

/** Only voices that run on the device. A browser's "online" voices send the text away to be spoken, so they are never used. */
export function localVoice(voices: { lang: string; localService: boolean; name: string }[]): { lang: string; localService: boolean; name: string } | null {
  const local = voices.filter((v) => v.localService && /^en\b|^en-/i.test(v.lang))
  return local.find((v) => /en-AU/i.test(v.lang)) ?? local.find((v) => /en-GB/i.test(v.lang)) ?? local[0] ?? null
}

// Talk mode speaks like a local. Code adds a few words around an answer and never rewrites it, so a figure cannot change.
const OPENERS = ['Righto.', 'No worries.', 'Too easy.', 'Here you go, mate.']
const SWAPS: [RegExp, string][] = [[/^You are welcome\./, 'No worries, mate.'], [/^Bye for now\./, 'See ya later.'], [/^Sorry, I did not quite get that\./, 'Sorry mate, I didn\u2019t quite catch that.']]
// An answer that says something is missing or could not be done gets no cheery opener.
const NOT_CHEERY = /^(sorry|i (am|could|can|do|did)|there (is|are) no|you have no|that\b)/i

/** plain: a real answer, not a refusal or a failure (those are said exactly as written). turn picks the opener, so it varies. */
export function aussie(text: string, plain: boolean, turn: number): string {
  const swap = SWAPS.find(([from]) => from.test(text))
  if (swap) return text.replace(swap[0], swap[1])
  return !plain || !text || NOT_CHEERY.test(text) ? text : `${OPENERS[turn % OPENERS.length]} ${text}`
}

/** Answers as they should sound: no source markers or markup read out. */
export const speakable = (text: string): string => text.replace(/\[\d+\]/g, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 600)

/** Item codes said one character at a time ("ELF001" becomes "E L F 0 0 1"), so a voice does not read a code as a word or as a number. Left alone when it would make the piece too long to send. */
export const pronounceCodes = (text: string): string => { const out = text.replace(/\b([A-Z]{2,5})(\d{3,9})\b/g, (_m, l: string, d: string) => `${[...l].join(' ')} ${[...d].join(' ')}`); return out.length <= 600 ? out : text }

export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && !!localVoice(window.speechSynthesis.getVoices())

let current: SpeechSynthesisUtterance | null = null // held so the browser cannot drop it before it reports that it has finished

export const NO_VOICE = 'I could not say that aloud: no voice is available on this device. The answer is in the chat.'

/** A browser loads its voices after the page does: asked too early the list is empty, so wait a moment for it. */
function voicesReady(then: () => void): void {
  const synth = window.speechSynthesis
  let done = false
  const go = () => { if (done) return; done = true; window.clearTimeout(timer); synth.removeEventListener('voiceschanged', go); then() }
  const timer = window.setTimeout(go, 1500)
  synth.addEventListener('voiceschanged', go)
}

/** Says the text. onEnd fires once, when it has been said or cannot be (not after hush or a newer speak). onSilent: there is no voice to say it with. */
export function speak(text: string, onEnd?: () => void, onSilent?: () => void): void {
  const words = speakable(text)
  if (!words) { onEnd?.(); return }
  const has = typeof window !== 'undefined' && 'speechSynthesis' in window
  if (has && !window.speechSynthesis.getVoices().length) { const mine = saying; voicesReady(() => { if (mine === saying) utter(words, onEnd, onSilent) }); return }
  utter(words, onEnd, onSilent)
}
function utter(words: string, onEnd?: () => void, onSilent?: () => void): void {
  const voice = canSpeak() ? localVoice(window.speechSynthesis.getVoices()) : null
  if (!voice) { onSilent?.(); onEnd?.(); return }
  const u = new SpeechSynthesisUtterance(pronounceCodes(words))
  u.voice = voice as SpeechSynthesisVoice
  u.lang = voice.lang
  window.speechSynthesis.cancel()
  current = u
  u.onend = u.onerror = () => { if (current === u) { current = null; onEnd?.() } }
  window.speechSynthesis.speak(u)
}

/** An answer in at most two pieces, so a long one starts playing while the rest is still being made. A decimal point never splits. */
export function pieces(text: string): string[] {
  const words = speakable(text)
  const cut = words.length > 160 ? [...words.matchAll(/[.!?] (?=[A-Z])/g)].map((m) => m.index + 1).find((i) => i >= 40) : undefined
  return !words ? [] : cut ? [words.slice(0, cut), words.slice(cut + 1)] : [words]
}

let player: HTMLAudioElement | null = null // one for the life of the page: the one a tap has unlocked
let saying = 0 // hush() or a newer say() makes an older one stop
const QUIET = 'data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA'

/**
 * Call from inside a tap. An iPhone lets a page make sound only through something a tap has started, and George's answer arrives seconds after the tap:
 * so the tap plays a moment of silence on the player every answer will use, and wakes the device voice that stands in for it.
 */
export function unlockAudio(): void {
  player ??= new Audio()
  const p = player
  p.onended = p.onerror = null
  p.src = QUIET
  void p.play()?.catch(() => undefined)
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''))
}

/** Says the text in a natural voice from clip(), falling back to the device voice for whatever could not be fetched or played. onEnd fires once, unless hushed. */
export async function say(text: string, clip: (piece: string) => Promise<string>, onEnd: () => void, onSilent?: () => void): Promise<void> {
  hush()
  const mine = saying
  const parts = pieces(text)
  const clips = parts.map((p) => { const c = clip(pronounceCodes(p)); c.catch(() => undefined); return c }) // asked for together, played in order
  for (let i = 0; i < parts.length; i++) {
    try {
      const data = await clips[i]
      if (mine !== saying) return
      await new Promise<void>((done, failed) => {
        const p = (player ??= new Audio())
        p.onended = () => done()
        p.onerror = () => failed(new Error('could not play'))
        p.src = `data:audio/mpeg;base64,${data}`
        p.play().catch(failed)
      })
      if (mine !== saying) return
    } catch { if (mine === saying) speak(parts.slice(i).join(' '), onEnd, onSilent); return }
  }
  onEnd()
}

export const hush = (): void => { saying++; player?.pause(); current = null; if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel() }

/** Plays one clip (base64 mp3) on the page's one player. Returns a function that stops it. Used by Talk mode's session, which owns the order and the interruption. */
export function playClip(data: string, done: () => void, failed: () => void): () => void {
  const p = (player ??= new Audio())
  let over = false
  const end = (f: () => void) => () => { if (over) return; over = true; p.onended = p.onerror = null; f() }
  p.onended = end(done); p.onerror = end(failed)
  p.src = `data:audio/mpeg;base64,${data}`
  p.play().catch(end(failed))
  return () => { over = true; p.onended = p.onerror = null; p.pause() }
}
