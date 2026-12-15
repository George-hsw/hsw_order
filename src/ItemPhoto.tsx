import { useEffect, useState } from 'react'
import { api } from './lib/api'

// One request to NAV per item for as long as the app is open: opening the same item again shows its photo at once.
const asked = new Map<string, Promise<Blob | null>>()
const photoOf = (code: string) => {
  let p = asked.get(code)
  if (!p) { p = api.itemImage(code).catch(() => null); asked.set(code, p) }
  return p
}

/** The item's photo from NAV. Shows nothing while it loads and nothing when NAV has no photo, so there is never an empty frame. */
export default function ItemPhoto({ code, alt }: { code: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let made: string | null = null
    setUrl(null)
    void photoOf(code).then((blob) => { if (live && blob) { made = URL.createObjectURL(blob); setUrl(made) } })
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [code])
  if (!url) return null
  return <img className="itemphoto" src={url} alt={alt} width="112" height="112" onError={() => setUrl(null)} />
}
