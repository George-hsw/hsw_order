import { describe, expect, it } from 'vitest'
import { addPushLine, pushLinesFromRows } from './labelPush'

describe('price update list', () => {
  it('reads item numbers from a sheet', () => {
    expect(pushLinesFromRows([['Price changes'], ['Item No', 'Description'], ['A1', 'Box'], ['00123', 'Tub'], [undefined, ''], ['Total', '']])).toEqual([{ code: 'A1' }, { code: '00123' }])
  })
  it('ignores a quantity column: the store decides how many labels', () => {
    expect(pushLinesFromRows([['SKU', 'Qty'], ['A1', 3], ['B2', 0]])).toEqual([{ code: 'A1' }, { code: 'B2' }])
  })
  it('keeps a repeated item once', () => {
    expect(pushLinesFromRows([['Code', 'Qty'], ['A1', 2], ['A1', 5]])).toEqual([{ code: 'A1' }])
  })
  it('gives null when there is no item number column', () => {
    expect(pushLinesFromRows([['Name', 'Price'], ['Box', 4]])).toBeNull()
    expect(pushLinesFromRows([])).toBeNull()
  })
  it('adds an item once', () => {
    const one = addPushLine([], { code: 'A1' })
    expect(addPushLine(one, { code: 'B2' })).toEqual([{ code: 'A1' }, { code: 'B2' }])
    expect(addPushLine(one, { code: 'A1' })).toEqual([{ code: 'A1' }])
  })
})
