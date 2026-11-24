// OCR runs in the browser (Tesseract compiled to WebAssembly), so the photo itself never leaves the device for this step: only the short
// codes found in it are used. The engine is loaded the first time it is needed, and an injected engine keeps this testable.
import { extractCodes, labelLine } from './labels'
import type { Found } from './labels'

export type OcrEngine = (image: Blob) => Promise<string>

export const tesseractEngine: OcrEngine = async (image) => {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try { return (await worker.recognize(image)).data.text } finally { await worker.terminate() }
}

/** Reads a label photo. Never throws: a failed read just means no codes (the photo can still go to the vision model). */
export async function readLabel(image: Blob, engine: OcrEngine = tesseractEngine): Promise<{ found: Found; line: string }> {
  try {
    const found = extractCodes(await engine(image))
    return { found, line: labelLine(found) }
  } catch {
    return { found: { codes: [], barcodes: [] }, line: '' }
  }
}
