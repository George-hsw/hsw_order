// Turns the text OCR read off a product label or box into item codes and barcodes to look up. Pure and unit-tested: OCR is noisy, so this is
// forgiving about look-alike characters but strict about what counts as a code, and a barcode must pass its check digit.

// HSW item codes are 2 or 3 letters then 3 to 9 digits (ANA0001, TAN040, A123456), sometimes with a space.
const CODE = /\b([A-Z]{2,3})[ -]?([0-9OIlS]{3,9})\b/g
const LOOKALIKE: Record<string, string> = { O: '0', I: '1', l: '1', S: '5' }

/** EAN-13 / UPC-A check digit: the last digit must match the weighted sum of the others. */
export function validBarcode(digits: string): boolean {
  if (!/^\d{12,13}$/.test(digits)) return false
  const d = digits.padStart(13, '0').split('').map(Number)
  const sum = d.slice(0, 12).reduce((t, n, i) => t + n * (i % 2 === 0 ? 1 : 3), 0)
  return (10 - (sum % 10)) % 10 === d[12]
}

export interface Found { codes: string[]; barcodes: string[] }

export function extractCodes(text: string, max = 5): Found {
  const codes: string[] = []
  const upper = text.replace(/\s+/g, ' ')
  for (const m of upper.matchAll(CODE)) {
    const digits = m[2].replace(/[OIlS]/g, (c) => LOOKALIKE[c])
    if (!/^\d{3,9}$/.test(digits)) continue
    const code = `${m[1]}${digits}`
    if (!codes.includes(code)) codes.push(code)
  }
  const barcodes: string[] = []
  for (const m of upper.replace(/(\d)[ -](?=\d)/g, '$1').matchAll(/\b\d{12,13}\b/g)) if (validBarcode(m[0]) && !barcodes.includes(m[0])) barcodes.push(m[0])
  return { codes: codes.slice(0, max), barcodes: barcodes.slice(0, max) }
}

/** The line added to the question when a label was read, e.g. "Label text shows: ANA0001, barcode 9300000000008". Empty when nothing useful was found. */
export function labelLine(f: Found): string {
  const parts = [...f.codes, ...f.barcodes.map((b) => `barcode ${b}`)]
  return parts.length ? `Label text shows: ${parts.join(', ')}.` : ''
}
