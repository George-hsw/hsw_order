import { useEffect, useRef, useState } from 'react'
import { advance } from './lib/ai/stream'

/** George's words, with each "- " line set as a list line whose wrapped text lines up under itself. The bubble keeps the other line breaks. */
export function Words({ text }: { text: string }) {
  const lines = text.split('\n')
  const item = (l?: string) => !!l?.startsWith('- ')
  return <>{lines.map((l, i) => (item(l) ? <span key={i} className="george-li">{l.slice(2)}</span> : `${l}${i < lines.length - 1 && !item(lines[i + 1]) ? '\n' : ''}`))}</>
}

/**
 * An answer that has already passed every check, shown a few words at a time so the reply feels alive instead of landing all at once.
 * Screen readers get the whole text at once (the moving copy is hidden from them), and anyone who prefers reduced motion gets it instantly.
 * onDone fires once the whole text is showing and the answer is final, so the screen can remember it was shown and never type it out a second time.
 */
export default function Reveal({ text, onGrow, final = true, onDone }: { text: string; onGrow?: () => void; final?: boolean; onDone?: () => void }) {
  const calm = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const [shown, setShown] = useState(calm ? text.length : 0)
  const grow = useRef(onGrow)
  grow.current = onGrow
  const done = useRef(onDone)
  done.current = onDone
  const isFinal = useRef(final)
  isFinal.current = final
  // Closing the panel part-way through a finished answer counts as having read it: reopening shows it whole instead of typing it out again.
  useEffect(() => () => { if (isFinal.current) done.current?.() }, [])
  useEffect(() => {
    if (calm) { setShown(text.length); return }
    if (shown > text.length) { setShown(0); return } // the text was replaced by a shorter one
    if (shown >= text.length) { if (final) done.current?.(); return }
    const id = requestAnimationFrame(() => { setShown((s) => advance(s, text)); grow.current?.() })
    return () => cancelAnimationFrame(id)
  }, [shown, text, calm, final])
  return <p><span aria-hidden="true"><Words text={text.slice(0, shown)} /></span><span className="visually-hidden">{text}</span></p>
}
