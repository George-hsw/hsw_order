// A way for a screen to hand George a question ("What is the outlook for item X?") without owning George. George announces when it is available for this
// person (the assistant is switched on for them), so a screen only offers the button to people who can use it.
import { useSyncExternalStore } from 'react'

let available = false
const subscribers = new Set<() => void>()

export function setGeorgeAvailable(on: boolean) {
  if (available === on) return
  available = on
  subscribers.forEach((f) => f())
}

export function useGeorgeAvailable(): boolean {
  return useSyncExternalStore((cb) => { subscribers.add(cb); return () => { subscribers.delete(cb) } }, () => available, () => false)
}

export const GEORGE_ASK = 'george-ask'
/** Opens George and asks it this. Does nothing if George is not on the page. */
export function askGeorge(text: string) {
  window.dispatchEvent(new CustomEvent<{ text: string }>(GEORGE_ASK, { detail: { text } }))
}
