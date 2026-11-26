// Getting a phone photo ready for George: shrink it in the browser so it is small, fast to send and cheap to read. Nothing is stored.
export const MAX_SIDE = 1024
export const MAX_DATA_URL = 600_000 // the server accepts up to 700,000 characters; stay clear of it

/** Scale (width, height) down so the longer side is at most `max`, keeping the shape. Never scales up. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

export const isImageFile = (f: { type: string; size: number }) => /^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) && f.size > 0 && f.size <= 25_000_000

export interface Prepared { dataUrl: string; blob: Blob; width: number; height: number }

/** Draws the photo onto a canvas at most 1024 on the longer side and re-encodes it as JPEG, lowering quality until it is small enough. */
export async function prepareImage(file: Blob): Promise<Prepared> {
  const bmp = await createImageBitmap(file)
  const { width, height } = fitWithin(bmp.width, bmp.height)
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot prepare the photo.')
  ctx.drawImage(bmp, 0, 0, width, height)
  bmp.close()
  for (const q of [0.8, 0.65, 0.5, 0.35]) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', q))
    if (!blob) continue
    const dataUrl = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('read failed')); r.readAsDataURL(blob) })
    if (dataUrl.length <= MAX_DATA_URL) return { dataUrl, blob, width, height }
  }
  throw new Error('That photo is too big to send. Try a closer, simpler shot.')
}
