import { describe, expect, it } from 'vitest'
import { extractCodes, labelLine, validBarcode } from './labels'
import { fitWithin, isImageFile } from './image'
import { readLabel } from './ocr'

describe('barcodes', () => {
  it('accepts a correct EAN-13 and UPC-A and rejects a wrong check digit or length', () => {
    expect(validBarcode('9300675024235')).toBe(true) // known good EAN-13
    expect(validBarcode('036000291452')).toBe(true) // known good UPC-A
    expect(validBarcode('9300675024236')).toBe(false)
    expect(validBarcode('93006750242')).toBe(false)
    expect(validBarcode('abcdefghijklm')).toBe(false)
  })
})

describe('extractCodes', () => {
  it('finds item codes in noisy label text and ignores ordinary words and numbers', () => {
    const f = extractCodes('TOWEL TO GO\nItem: ANA0001   Qty 12\nMade in China  AB 12')
    expect(f.codes).toEqual(['ANA0001'])
  })
  it('forgives look-alike characters in the digits, and a space or dash inside the code', () => {
    expect(extractCodes('TAN04O').codes).toEqual(['TAN040'])
    expect(extractCodes('code ANA 0O01').codes).toEqual(['ANA0001'])
    expect(extractCodes('TAN-051').codes).toEqual(['TAN051'])
  })
  it('does not turn a plain word into a code, and de-duplicates and caps the list', () => {
    expect(extractCodes('STORAGE WORLD HOWARDS').codes).toEqual([])
    expect(extractCodes('ANA0001 ANA0001 ANA0002').codes).toEqual(['ANA0001', 'ANA0002'])
    expect(extractCodes(Array.from({ length: 12 }, (_, i) => `ABC${1000 + i}`).join(' ')).codes).toHaveLength(5)
  })
  it('keeps only barcodes that pass the check digit, even when OCR splits them with spaces', () => {
    expect(extractCodes('9300675024235').barcodes).toEqual(['9300675024235'])
    expect(extractCodes('9300 6750 24235').barcodes).toEqual(['9300675024235'])
    expect(extractCodes('9300675024236').barcodes).toEqual([])
  })
  it('builds the line added to the question, empty when nothing was found', () => {
    expect(labelLine({ codes: ['ANA0001'], barcodes: ['9300675024235'] })).toBe('Label text shows: ANA0001, barcode 9300675024235.')
    expect(labelLine({ codes: [], barcodes: [] })).toBe('')
  })
})

describe('image sizing', () => {
  it('shrinks the longer side to the limit, keeps the shape, and never scales up', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1024, height: 768 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 768, height: 1024 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(0, 0)).toEqual({ width: 1, height: 1 })
  })
  it('accepts common photo types up to a sane size only', () => {
    expect(isImageFile({ type: 'image/jpeg', size: 3_000_000 })).toBe(true)
    expect(isImageFile({ type: 'image/heic', size: 3_000_000 })).toBe(true)
    expect(isImageFile({ type: 'image/svg+xml', size: 100 })).toBe(false)
    expect(isImageFile({ type: 'application/pdf', size: 100 })).toBe(false)
    expect(isImageFile({ type: 'image/png', size: 40_000_000 })).toBe(false)
    expect(isImageFile({ type: 'image/png', size: 0 })).toBe(false)
  })
})

describe('readLabel', () => {
  it('turns OCR text into codes and a line for the question', async () => {
    const r = await readLabel(new Blob(['x']), async () => 'Item ANA0001')
    expect(r.found.codes).toEqual(['ANA0001']); expect(r.line).toBe('Label text shows: ANA0001.')
  })
  it('never throws: a failed read is just "nothing found"', async () => {
    const r = await readLabel(new Blob(['x']), async () => { throw new Error('wasm failed') })
    expect(r).toEqual({ found: { codes: [], barcodes: [] }, line: '' })
  })
})
