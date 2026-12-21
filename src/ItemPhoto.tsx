import { useEffect, useId, useState } from 'react'
import Modal from './Modal'
import { api } from './lib/api'

// One request to NAV per item for as long as the app is open: opening the same item again shows its photo at once.
const asked = new Map<string, Promise<Blob | null>>()
const photoOf = (code: string) => {
  let p = asked.get(code)
  if (!p) { p = api.itemImage(code).catch(() => null); asked.set(code, p) }
  return p
}

/**
 * The item's photo from NAV. Shows nothing while it loads and nothing when NAV has no photo, so there is never an empty frame.
 * Pressing the photo opens it larger; `name` is the item's name, shown as that popup's title.
 */
export default function ItemPhoto({ code, name }: { code: string; name: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  const titleId = useId()
  useEffect(() => {
    let live = true
    let made: string | null = null
    setUrl(null); setBig(false)
    void photoOf(code).then((blob) => { if (live && blob) { made = URL.createObjectURL(blob); setUrl(made) } })
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [code])
  if (!url) return null
  return (
    <>
      <button type="button" className="itemphoto-btn" aria-label={`Show the photo of ${name} larger`} onClick={() => setBig(true)}>
        <img className="itemphoto" src={url} alt={`Photo of ${name}`} width="112" height="112" onError={() => setUrl(null)} />
      </button>
      {big && (
        <Modal labelledBy={titleId} onClose={() => setBig(false)} onClick={(e) => { if (e.target === e.currentTarget) setBig(false) }}>
          <div className="modalbox">
            <button type="button" className="modal-x" aria-label="Close" onClick={() => setBig(false)}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>
            <h2 id={titleId}>{name}</h2>
            <img className="itemphoto-big" src={url} alt={`Photo of ${name}`} />
          </div>
        </Modal>
      )}
    </>
  )
}
