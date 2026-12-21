import { describe, expect, it } from 'vitest'
import { parseSizes } from './ai/sizes'
import { parseClosure } from './closures/parse'
import { pushLinesFromRows } from './labelPush'
import { LABELS_TEMPLATE, SIZES_TEMPLATE, STOCK_TEMPLATE, templateXlsx } from './template'
import { readWorkbook } from './xlsx'

const rowsOf = (t: typeof STOCK_TEMPLATE, rows: (string | number)[][]) => readWorkbook(templateXlsx({ ...t, rows })).sheets[0].rows

describe('upload templates', () => {
  it('the stock template is read by the closure and push upload', () => {
    const p = parseClosure(rowsOf(STOCK_TEMPLATE, [['00123', 'Box', 4], ['ARTA01', '', 2]]))
    expect(p.headerRow).toBe(0)
    expect(p.lines).toEqual([{ code: '00123', description: 'Box', qty: 4 }, { code: 'ARTA01', description: '', qty: 2 }])
  })

  it('the labels template is read by the price update upload', () => {
    expect(pushLinesFromRows(rowsOf(LABELS_TEMPLATE, [['ARTA01'], ['00123']]))?.map((l) => l.code)).toEqual(['ARTA01', '00123'])
  })

  it('the sizes template is read as millimetres', () => {
    const p = parseSizes(rowsOf(SIZES_TEMPLATE, [['ARTA01', 400, 300, 200, 'Y']]))
    expect(p.headerRow).toBe(0)
    expect(p.unitStated).toBe(true)
    expect(p.lines[0]).toMatchObject({ code: 'ARTA01', width_mm: 400, depth_mm: 300, height_mm: 200, stackable: true })
  })

  it('a blank template has only its headings and escapes them', () => {
    const rows = readWorkbook(templateXlsx({ file: 'x.xlsx', head: ['A & B', '<C>'] })).sheets[0].rows
    expect(rows).toEqual([['A & B', '<C>']])
  })
})
