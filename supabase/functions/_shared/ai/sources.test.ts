import { describe, expect, it } from 'vitest'
import { buildSources } from './sources'

const at = '2026-11-20T00:00:00.000Z'
describe('sources: where an answer came from', () => {
  it('names each tool that returned data in plain words, with its data time and row count', () => {
    const s = buildSources([{ tool: 'get_sales_report', result: { rows: [{}], as_of: at, row_count: 1 } }, { tool: 'get_stock', result: { rows: [{}, {}], as_of: at, row_count: 2 } }])
    expect(s).toEqual([
      { n: 1, label: 'Weekly sales report', as_of: at, rows: 1, detail: [] },
      { n: 2, label: 'Store stock', as_of: at, rows: 2, detail: [] },
    ])
  })
  it('leaves out a tool that found nothing: there is nothing to cite', () => {
    expect(buildSources([{ tool: 'get_stock', result: { rows: [], as_of: at, row_count: 0 } }])).toEqual([])
  })
  it('lists each manual passage with its document, version and section, matching the [n] in the answer', () => {
    const s = buildSources([{ tool: 'latest_manual', result: { rows: [{ n: 1, doc_title: 'Opening checklist', version: '3', heading: 'Cash up' }, { n: 2, doc_title: 'Returns', version: '1', heading: '' }], as_of: at, row_count: 2 } }])
    expect(s[0].label).toBe('Operations manuals')
    expect(s[0].detail).toEqual(['[1] Opening checklist (version 3), Cash up', '[2] Returns (version 1)'])
  })
  it('shows a tool with no friendly name by its own name, not blank', () => {
    expect(buildSources([{ tool: 'some_new_tool', result: { rows: [{}], as_of: null, row_count: 1 } }])[0].label).toBe('Some new tool')
  })
})
