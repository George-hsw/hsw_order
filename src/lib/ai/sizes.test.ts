import { describe, expect, it } from 'vitest'
import { parseSizes, unknownCodes } from './sizes'
import type { Row } from '../xlsx'

const rows = (...r: Row[]): Row[] => r

describe('finding the columns', () => {
  it('reads separate width, depth and height columns, with the unit in the header', () => {
    const r = parseSizes(rows(['Item No.', 'Description', 'Width (mm)', 'Depth (mm)', 'Height (mm)'], ['ANA0001', 'Towel', 400, 300, 250], ['TAN040', 'Rack', 560, 480, 120]))
    expect(r).toMatchObject({ headerRow: 0, unit: 'mm', unitStated: true, dataRows: 2 })
    expect(r.lines).toEqual([
      { code: 'ANA0001', width_mm: 400, depth_mm: 300, height_mm: 250, stackable: false, row: 2 },
      { code: 'TAN040', width_mm: 560, depth_mm: 480, height_mm: 120, stackable: false, row: 3 },
    ])
    expect(r.problems).toEqual([])
  })
  it('finds a header that is not on the first row, and ignores a title above it and a totals row below', () => {
    const r = parseSizes(rows(['Product sizes, November'], [], ['SKU', 'W', 'L', 'H (cm)'], ['abc123', 40, 30, 25], ['Total', '', '', '']))
    expect(r.headerRow).toBe(2); expect(r.unit).toBe('cm')
    expect(r.lines).toEqual([{ code: 'ABC123', width_mm: 400, depth_mm: 300, height_mm: 250, stackable: false, row: 4 }])
  })
  it('reads one combined size column ("400 x 300 x 250", "400×300×250", "40,5 x 30 x 25")', () => {
    const r = parseSizes(rows(['Code', 'Dimensions (mm)'], ['A1', '400 x 300 x 250'], ['A2', '400×300×250'], ['A3', '40,5 x 30 x 25']))
    expect(r.lines.map((l) => [l.width_mm, l.depth_mm, l.height_mm])).toEqual([[400, 300, 250], [400, 300, 250], [41, 30, 25]])
  })
  it('reads a Unit column and a stackable column', () => {
    const r = parseSizes(rows(['Item Code', 'Width', 'Depth', 'Height', 'Unit', 'Stackable'], ['A1', 0.4, 0.3, 0.25, 'm', 'Yes'], ['A2', 0.5, 0.3, 0.2, 'm', 'no']))
    expect(r.unit).toBe('m'); expect(r.lines.map((l) => [l.width_mm, l.stackable])).toEqual([[400, true], [500, false]])
  })
  it('returns nothing, with no header row, when the sheet has no item code and sizes', () => {
    expect(parseSizes(rows(['Name', 'Colour'], ['x', 'y']))).toMatchObject({ headerRow: -1, lines: [] })
    expect(parseSizes([])).toMatchObject({ headerRow: -1 })
  })
})

describe('the unit', () => {
  const sheet = rows(['Item', 'Width', 'Depth', 'Height'], ['A1', 40, 30, 25])
  it('is millimetres with a warning when the file does not say, and the person can override it', () => {
    const r = parseSizes(sheet)
    expect(r).toMatchObject({ unit: 'mm', unitStated: false })
    expect(r.problems[0]).toMatchObject({ severity: 'warn' })
    expect(r.problems[0].why).toContain('does not say')
    const cm = parseSizes(sheet, { unit: 'cm' })
    expect(cm.lines[0]).toMatchObject({ width_mm: 400, depth_mm: 300, height_mm: 250 }); expect(cm.unitStated).toBe(true); expect(cm.problems).toEqual([])
  })
})

describe('checking each row', () => {
  const head: Row = ['Item No.', 'Width (mm)', 'Depth (mm)', 'Height (mm)']
  it('keeps bad rows out and says why, with the sheet row number', () => {
    const r = parseSizes(rows(head, ['A1', 400, 300, 250], ['A2', 'wide', 300, 250], ['A3', 0, 300, 250], ['A4', 9000, 300, 250], ['A5', 2, 300, 250], ['A6', 400, 300]))
    expect(r.lines.map((l) => l.code)).toEqual(['A1'])
    expect(r.problems.map((p) => [p.row, p.code, p.severity])).toEqual([[3, 'A2', 'error'], [4, 'A3', 'error'], [5, 'A4', 'error'], [6, 'A5', 'error'], [7, 'A6', 'error']])
    expect(r.problems[2].why).toContain('too big'); expect(r.problems[3].why).toContain('too small')
  })
  it('a repeated code with the same size is a warning; with a different size it is an error and the first is kept', () => {
    const r = parseSizes(rows(head, ['A1', 400, 300, 250], ['a1', 400, 300, 250], ['A1', 500, 300, 250]))
    expect(r.lines).toHaveLength(1); expect(r.lines[0].width_mm).toBe(400)
    expect(r.problems.map((p) => p.severity)).toEqual(['warn', 'error'])
  })
  it('rounds to whole millimetres and skips blank-code rows', () => {
    const r = parseSizes(rows(head, ['A1', 400.4, 300.6, 250], ['', 1, 1, 1]))
    expect(r.lines).toEqual([{ code: 'A1', width_mm: 400, depth_mm: 301, height_mm: 250, stackable: false, row: 2 }])
  })
  it('flags codes the catalogue does not have, but does not drop them', () => {
    const r = parseSizes(rows(head, ['A1', 400, 300, 250], ['ZZZ9', 1, 1, 1].map((v, i) => (i ? 100 : v))))
    const unknown = unknownCodes(r.lines, new Set(['A1']))
    expect(unknown).toEqual([{ row: 3, code: 'ZZZ9', why: 'not in the item catalogue', severity: 'warn' }])
    expect(r.lines).toHaveLength(2)
  })
})
