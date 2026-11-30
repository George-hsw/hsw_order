// What the person has chosen on the screen they are looking at (the store, and on Order the vendor), so George answers about that without being told
// again. Only a hint: the server still checks the store against the signed-in person, and clear words in the question win over the vendor.
import { useEffect, useSyncExternalStore } from 'react'

export interface ScreenContext { storeId?: string; vendor?: string }

const NONE: ScreenContext = {}
let current = NONE
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => { subscribers.add(cb); return () => { subscribers.delete(cb) } }

export function setScreenContext(next: ScreenContext) {
  if (current.storeId === next.storeId && current.vendor === next.vendor) return
  current = next
  subscribers.forEach((f) => f())
}

export const screenContext = () => current

/** A screen says what is chosen on it. It is forgotten when the person leaves the screen. */
export function useShareScreen(storeId: string, vendor?: string) {
  useEffect(() => {
    setScreenContext({ ...(storeId ? { storeId } : {}), ...(vendor ? { vendor } : {}) })
    return () => setScreenContext(NONE)
  }, [storeId, vendor])
}

export const useScreenContext = () => useSyncExternalStore(subscribe, screenContext, () => NONE)
