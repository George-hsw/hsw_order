import { useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import Modal from './Modal'
import { useToast } from './Toast'
import { MAX_SIDE, isImageFile } from './lib/ai/image'
import { PRESETS, measureOpening, spaceQuestion, type Pt, type Quad } from './lib/ai/measure'

const STEPS = [
  ...['top left', 'top right', 'bottom right', 'bottom left'].map((c) => ({ key: 'ref', text: `Reference sheet: tap its ${c} corner` })),
  { key: 'w1', text: 'Width of the opening: tap the left edge' }, { key: 'w2', text: 'Width of the opening: tap the right edge' },
  { key: 'h1', text: 'Height of the opening: tap the top edge' }, { key: 'h2', text: 'Height of the opening: tap the bottom edge' },
]
const COLOURS = ['#e0f', '#e0f', '#e0f', '#e0f', '#08f', '#08f', '#f80', '#f80']

/** Measure the front of a shelf unit or cupboard from one photo. The photo stays on this device: nothing here is uploaded. */
export default function SpaceMeasure({ onUse, onClose }: { onUse: (question: string) => void; onClose: () => void }) {
  const toast = useToast()
  const canvas = useRef<HTMLCanvasElement>(null)
  const bmp = useRef<ImageBitmap | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [taps, setTaps] = useState<Pt[]>([])
  const [zoom, setZoom] = useState(1)
  const [preset, setPreset] = useState(PRESETS[0].id)
  const [custom, setCustom] = useState({ w: '', h: '' })
  const [depth, setDepth] = useState('')
  const [levels, setLevels] = useState('1')
  // The camera opens as soon as this screen does, like a measuring app. If the browser or the person says no, the phone's own camera app takes the photo instead.
  const [cam, setCam] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const phoneCamera = useRef<HTMLInputElement>(null)
  const stopStream = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }
  const closeCamera = () => { stopStream(); setCam(false) }
  async function openCamera() {
    if (stream.current) return
    if (!navigator.mediaDevices?.getUserMedia) { phoneCamera.current?.click(); return }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false })
      setCam(true)
    } catch { phoneCamera.current?.click() }
  }
  useEffect(() => { void openCamera(); return stopStream }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (cam && video.current && stream.current) { video.current.srcObject = stream.current; void video.current.play().catch(() => undefined) }
  }, [cam])
  function snap() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    createImageBitmap(c).then((b) => { bmp.current?.close(); bmp.current = b; setTaps([]); setLoaded(true); setZoom(1); closeCamera() }).catch(() => toast.error('That photo could not be taken.'))
  }

  const size = useMemo(() => {
    if (preset === 'custom') return { w: Number(custom.w), h: Number(custom.h) }
    const p = PRESETS.find((x) => x.id === preset)!
    return { w: p.w, h: p.h }
  }, [preset, custom])

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!isImageFile(f)) { toast.error('Choose a photo (JPEG, PNG or WebP).'); return }
    try {
      bmp.current?.close()
      bmp.current = await createImageBitmap(f)
      setTaps([]); setLoaded(true); setZoom(1)
    } catch { toast.error('That photo could not be opened.') }
  }

  // Draw the photo (at most 2000 px on the longer side, so taps are precise) and the taps so far.
  useEffect(() => {
    const c = canvas.current, b = bmp.current
    if (!c || !b || !loaded) return
    const k = Math.min(1, (MAX_SIDE * 2) / Math.max(b.width, b.height))
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k)
    const g = c.getContext('2d')!
    g.drawImage(b, 0, 0, c.width, c.height)
    const r = Math.max(5, c.width / 150)
    taps.forEach((p, i) => {
      g.fillStyle = COLOURS[i]; g.strokeStyle = '#fff'; g.lineWidth = r / 3
      g.beginPath(); g.arc(p.x, p.y, r, 0, 2 * Math.PI); g.fill(); g.stroke()
    })
    g.strokeStyle = COLOURS[0]; g.lineWidth = r / 3
    if (taps.length >= 2) { g.beginPath(); g.moveTo(taps[0].x, taps[0].y); taps.slice(1, 4).forEach((p) => g.lineTo(p.x, p.y)); if (taps.length >= 4) g.closePath(); g.stroke() }
    for (const [a, z, col] of [[4, 5, COLOURS[4]], [6, 7, COLOURS[6]]] as const) if (taps.length > z) { g.strokeStyle = col; g.beginPath(); g.moveTo(taps[a].x, taps[a].y); g.lineTo(taps[z].x, taps[z].y); g.stroke() }
  }, [taps, loaded, zoom])
  useEffect(() => () => { bmp.current?.close() }, [])

  function tap(e: PointerEvent<HTMLCanvasElement>) {
    const c = canvas.current
    if (!c || taps.length >= STEPS.length) return
    const r = c.getBoundingClientRect()
    setTaps((t) => [...t, { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height }])
  }

  const done = taps.length === STEPS.length
  const refOk = size.w > 0 && size.h > 0
  const result = useMemo(() => {
    if (!done || !refOk || !canvas.current) return null
    try {
      const img = { w: canvas.current.width, h: canvas.current.height }
      return { ok: measureOpening(taps.slice(0, 4) as Quad, size, [taps[4], taps[5]], [taps[6], taps[7]], img) as ReturnType<typeof measureOpening>, error: '' }
    } catch (e) { return { ok: null, error: e instanceof Error ? e.message : 'That could not be measured.' } }
  }, [done, refOk, taps, size])

  const d = Number(depth), lv = Math.max(1, Math.floor(Number(levels) || 1))
  const canUse = !!result?.ok?.usable && d > 0 && d <= 20000

  return (
    <Modal labelledBy="sm-title" onClose={onClose} className="wide">
      <div className="modalbox wide">
        <button type="button" className="modal-x" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="sm-title">Measure a space from a photo</h2>
        <p className="muted">Stand square to the front of the shelf unit or cupboard. Hold a sheet of known size (an A4 sheet or a bank card) flat against the opening and take one photo. The photo stays on this device.</p>

        <div className="grid">
          <label>Reference
            <select value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="custom">Something else (type its size)</option>
            </select>
          </label>
          {preset === 'custom' && <>
            <label>Width across the top (mm)<input inputMode="decimal" value={custom.w} onChange={(e) => setCustom({ ...custom, w: e.target.value })} /></label>
            <label>Height down the side (mm)<input inputMode="decimal" value={custom.h} onChange={(e) => setCustom({ ...custom, h: e.target.value })} /></label>
          </>}
        </div>

        <div className="actions">
          <button type="button" className="btn primary" onClick={() => void openCamera()}>{loaded ? 'Take another photo' : 'Open camera'}</button>
          <label className="btn">
            Choose a photo
            <input type="file" accept="image/*" className="visually-hidden" aria-label="Choose the photo to measure" onChange={(e) => void pick(e)} />
          </label>
          <input ref={phoneCamera} type="file" accept="image/*" capture="environment" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e)} />
        </div>

        {loaded && (
          <>
            <p className="note" role="status">{done ? 'All points tapped.' : `Step ${taps.length + 1} of ${STEPS.length}. ${STEPS[taps.length].text}.`}</p>
            <label>Zoom in to tap accurately<input type="range" min="1" max="4" step="0.5" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
            <div className="sm-stage"><canvas ref={canvas} style={{ width: `${zoom * 100}%` }} onPointerUp={tap} aria-label="The photo. Tap the points asked for above." /></div>
            <div className="actions">
              <button type="button" className="btn" disabled={!taps.length} onClick={() => setTaps((t) => t.slice(0, -1))}>Undo last tap</button>
              <button type="button" className="btn" disabled={!taps.length} onClick={() => setTaps([])}>Start again</button>
            </div>
          </>
        )}

        {result?.error && <p className="note bad" role="alert">{result.error}</p>}
        {result?.ok && (
          <div className="state">
            <p>{result.ok.width_mm} mm wide, {result.ok.height_mm} mm high</p>
            <p className="muted">About {Math.ceil(result.ok.uncertaintyPct)}% either way. This measures the flat front only.</p>
            {result.ok.warnings.map((w) => <p key={w} className={result.ok!.usable ? 'muted' : 'note bad'} role={result.ok!.usable ? undefined : 'alert'}>{w}</p>)}
            {result.ok.usable && (
              <div className="grid">
                <label>Depth (mm), measured with a tape<small>A photo from the front cannot show depth.</small><input inputMode="numeric" value={depth} onChange={(e) => setDepth(e.target.value)} /></label>
                <label>Number of shelves<input inputMode="numeric" value={levels} onChange={(e) => setLevels(e.target.value)} /></label>
              </div>
            )}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={!canUse} onClick={() => onUse(spaceQuestion(result!.ok!, d, lv))}>Use in Alex</button>
        </div>
      </div>
      {cam && createPortal(
        <div className="sm-cam" role="dialog" aria-label="Camera" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeCamera() } }}>
          <video ref={video} playsInline muted aria-label="Live camera" />
          <div className="sm-guide" aria-hidden="true" />
          <p className="sm-hint">Stand square to the front. Hold the sheet flat against the opening so both fit in the frame.</p>
          <div className="sm-bar">
            <button type="button" className="btn" onClick={closeCamera}>Cancel</button>
            <button type="button" className="sm-shutter" aria-label="Take the photo" onClick={snap} autoFocus><span /></button>
            <span className="sm-bar-gap" />
          </div>
        </div>, document.body)}
    </Modal>
  )
}
