import { useEffect, useRef, useState } from 'react'
import { advance } from './lib/ai/stream'

/**
 * An answer that has already passed every check, shown a few words at a time so the reply feels alive instead of landing all at once.
 * Screen readers get the whole text at once (the moving copy is hidden from them), and anyone who prefers reduced motion gets it instantly.
 */
export default function Reveal({ text, onGrow }: { text: string; onGrow?: () => void }) {
  const calm = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const [shown, setShown] = useState(calm ? text.length : 0)
  const grow = useRef(onGrow)
  grow.current = onGrow
  useEffect(() => {
    if (calm) { setShown(text.length); return }
    if (shown > text.length) { setShown(0); return } // the text was replaced by a shorter one
    if (shown >= text.length) return
    const id = requestAnimationFrame(() => { setShown((s) => advance(s, text)); grow.current?.() })
    return () => cancelAnimationFrame(id)
  }, [shown, text, calm])
  return <p><span aria-hidden="true">{text.slice(0, shown)}</span><span className="visually-hidden">{text}</span></p>
}
