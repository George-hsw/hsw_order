import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import Modal from './Modal'
import { useToast } from './Toast'
import { isImageFile, prepareImage } from './lib/ai/image'
import { spaceQuestion, type Measured } from './lib/ai/measure'

/**
 * Measure a space with the camera: it opens straight away, one photo is taken, and a model estimates the width and height from what is in the picture (a door, a power
 * point, a sheet of paper). The numbers are an estimate and can be corrected before they go into George. The photo is sent once to be measured and is not kept.
 */
export default function SpaceMeasure({ onMeasure, onUse, onClose }: { onMeasure: (photo: string) => Promise<Measured>; onUse: (question: string) => void; onClose: () => void }) {
  const toast = useToast()
  const [cam, setCam] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Measured | null>(null)
  const [error, setError] = useState('')
  const [f, setF] = useState({ w: '', h: '', d: '', levels: '1' })
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const phoneCamera = useRef<HTMLInputElement>(null)
  const stopStream = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }
  const closeCamera = () => { stopStream(); setCam(false) }

  // The camera opens as soon as this screen does. If the browser or the person says no, the phone's own camera app takes the photo instead.
  async function openCamera() {
    if (stream.current) return
    setError('')
    if (!navigator.mediaDevices?.getUserMedia) { phoneCamera.current?.click(); return }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false })
      setCam(true)
    } catch { phoneCamera.current?.click() }
  }
  useEffect(() => { void openCamera(); return stopStream }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cam && video.current && stream.current) { video.current.srcObject = stream.current; void video.current.play().catch(() => undefined) } }, [cam])

  async function measure(photo: Blob) {
    setBusy(true); setError(''); setResult(null)
    try {
      const prepared = await prepareImage(photo) // shrunk on this device before it is sent
      const r = await onMeasure(prepared.dataUrl)
      setResult(r)
      setF({ w: String(r.width_mm), h: String(r.height_mm), d: r.depth_mm ? String(r.depth_mm) : '', levels: '1' })
    } catch (e) { setError(e instanceof Error ? e.message : 'That could not be measured. Try again, or use a tape measure.') } finally { setBusy(false) }
  }

  function snap() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    closeCamera()
    c.toBlob((b) => { if (b) void measure(b); else setError('That photo could not be taken.') }, 'image/jpeg', 0.9)
  }
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!isImageFile(file)) { toast.error('Choose a photo (JPEG, PNG or WebP).'); return }
    closeCamera()
    await measure(file)
  }

  const w = Number(f.w), h = Number(f.h), d = Number(f.d), lv = Math.max(1, Math.floor(Number(f.levels) || 1))
  const canUse = !!result && w > 0 && h > 0 && d > 0 && d <= 20000 && w <= 20000 && h <= 20000

  return (
    <Modal labelledBy="sm-title" onClose={onClose} className="wide">
      <div className="modalbox wide">
        <button type="button" className="modal-x" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="sm-title">Measure a space</h2>
        <p className="muted">Stand square to the front of the shelf or cupboard and take one photo. Having something of known size in the picture, like a door, a power point or a sheet of paper, makes the estimate better.</p>

        {busy && <p className="note" role="status">Measuring…</p>}
        {error && <p className="note bad" role="alert">{error}</p>}

        {result && (
          <div className="state">
            <p>About {result.width_mm} mm wide and {result.height_mm} mm high</p>
            <p className="muted">Could be about {result.uncertainty_pct}% off{result.reference && result.reference !== 'none' ? `. Judged by: ${result.reference}` : ''}.</p>
            {result.warnings.map((x) => <p key={x} className={result.confidence === 'low' ? 'note bad' : 'muted'} role={result.confidence === 'low' ? 'alert' : undefined}>{x}</p>)}
            <div className="grid">
              <label>Width (mm)<input inputMode="numeric" value={f.w} onChange={(e) => setF({ ...f, w: e.target.value })} /></label>
              <label>Height (mm)<input inputMode="numeric" value={f.h} onChange={(e) => setF({ ...f, h: e.target.value })} /></label>
              <label>Depth (mm)<small>A photo from the front cannot see depth: measure it with a tape.</small><input inputMode="numeric" value={f.d} onChange={(e) => setF({ ...f, d: e.target.value })} /></label>
              <label>Number of shelves<input inputMode="numeric" value={f.levels} onChange={(e) => setF({ ...f, levels: e.target.value })} /></label>
            </div>
          </div>
        )}

        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void openCamera()}>{result || error ? 'Take another photo' : 'Open camera'}</button>
          <label className="btn">Choose a photo<input type="file" accept="image/*" className="visually-hidden" aria-label="Choose a photo to measure" disabled={busy} onChange={(e) => void pick(e)} /></label>
          <input ref={phoneCamera} type="file" accept="image/*" capture="environment" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e)} />
          <button type="button" className="btn primary" disabled={!canUse || busy} onClick={() => onUse(spaceQuestion({ width_mm: w, height_mm: h, uncertainty_pct: result?.uncertainty_pct ?? 30 }, d, lv))}>Use in George</button>
        </div>
      </div>
      {cam && createPortal(
        <div className="sm-cam" role="dialog" aria-label="Camera" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeCamera() } }}>
          <video ref={video} playsInline muted aria-label="Live camera" />
          <div className="sm-guide" aria-hidden="true" />
          <p className="sm-hint">Stand square to the front. Fit the whole opening in the frame, with a door or a sheet of paper in view if you can.</p>
          <div className="sm-bar">
            <button type="button" className="btn" onClick={closeCamera}>Cancel</button>
            <button type="button" className="sm-shutter" aria-label="Take the photo" onClick={snap} autoFocus><span /></button>
            <span className="sm-bar-gap" />
          </div>
        </div>, document.body)}
    </Modal>
  )
}
