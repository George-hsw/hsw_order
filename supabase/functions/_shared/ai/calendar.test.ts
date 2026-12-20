import { describe, expect, it } from 'vitest'
import { expectedWeeks, lastCompletedSunday, niceDate, resolveWeeks } from './calendar'

describe('trading calendar', () => {
  it('a Sunday is not complete until it is over', () => {
    expect(lastCompletedSunday('2026-12-13')).toBe('2026-12-06') // Sunday: today's week is not finished
    expect(lastCompletedSunday('2026-12-14')).toBe('2026-12-13') // Monday: yesterday's Sunday closed the week
    expect(lastCompletedSunday('2026-12-16')).toBe('2026-12-13') // Wednesday
    expect(lastCompletedSunday('2026-12-19')).toBe('2026-12-13') // Saturday
  })
  it('lists N Monday to Sunday weeks, newest first, with no gaps', () => {
    const w = expectedWeeks('2026-12-16', 3)
    expect(w).toEqual([{ from: '2026-12-07', to: '2026-12-13' }, { from: '2026-11-30', to: '2026-12-06' }, { from: '2026-11-23', to: '2026-11-29' }])
  })
  const cal = (ends: string[], fy: number, first: number) => ends.map((e, i) => ({ fy, week: first + i, week_start: null, week_end: e }))
  it('maps weeks to fiscal keys by date, across the financial-year rollover', () => {
    // FY2026 ends with week 52 on 2026-06-28, FY2027 week 1 starts the next day (synthetic calendar)
    const c = [{ fy: 2026, week: 51, week_start: null, week_end: '2026-06-14' }, { fy: 2026, week: 52, week_start: null, week_end: '2026-06-21' }, { fy: 2027, week: 1, week_start: null, week_end: '2026-06-28' }, { fy: 2027, week: 2, week_start: null, week_end: '2026-07-05' }]
    const r = resolveWeeks('2026-07-08', 4, c)
    expect(r.weeks.map((x) => x.wk)).toEqual([202702, 202701, 202652, 202651])
    expect(r.missing).toEqual([])
  })
  it('reports a week missing from the calendar instead of substituting an older one', () => {
    const c = cal(['2026-11-29', '2026-12-06'], 2026, 48) // 2026-12-13 (the newest completed week) is not loaded
    const r = resolveWeeks('2026-12-16', 3, c)
    expect(r.known.map((x) => x.wk)).toEqual([202649, 202648])
    expect(r.missing).toEqual([{ wk: null, from: '2026-12-07', to: '2026-12-13' }])
  })
  it('formats dates for people', () => { expect(niceDate('2026-11-29')).toBe('29 Nov 2026'); expect(niceDate(null)).toBe('') })
})
