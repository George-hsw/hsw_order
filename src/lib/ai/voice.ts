// Talking to George. The microphone records a short question, the server turns it into words (nothing is stored), and the words land in the message box for the
// person to check and send. Reading answers aloud uses a voice that is built into the device, so an answer's figures are never sent anywhere to be spoken.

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

/** Starts the microphone. onLimit fires if the person is still recording at the time limit. Throws when the microphone is refused. */
export async function startRecording(onLimit: () => void): Promise<Recording> {
  const kind = pickFormat((t) => MediaRecorder.isTypeSupported(t))
  if (!kind) throw new Error('This browser cannot record.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const rec = new MediaRecorder(stream, { mimeType: kind.mime, audioBitsPerSecond: 32_000 })
  const parts: Blob[] = []
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
  rec.start()
  const timer = window.setTimeout(onLimit, MAX_RECORD_SECONDS * 1000)
  const release = () => { window.clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()) } // the microphone light goes out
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

/** Answers as they should sound: no source markers or markup read out. */
export const speakable = (text: string): string => text.replace(/\[\d+\]/g, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 600)

export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && !!localVoice(window.speechSynthesis.getVoices())

export function speak(text: string): void {
  const voice = localVoice(window.speechSynthesis.getVoices())
  const words = speakable(text)
  if (!voice || !words) return
  const u = new SpeechSynthesisUtterance(words)
  u.voice = voice as SpeechSynthesisVoice
  u.lang = voice.lang
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(u)
}

export const hush = (): void => { if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel() }
