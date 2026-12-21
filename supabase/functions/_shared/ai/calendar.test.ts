import { describe, expect, it } from 'vitest'
import { expectedWeeks, lastCompletedEnd, lastCompletedSunday, niceDate, resolveWeeks, weekEndDow } from './calendar'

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

describe('weeks that do not end on a Sunday (HSW: Tuesday to Monday, as on live)', () => {
  // The live calendar: week 24 is Tue 8 Dec to Mon 14 Dec 2026, week 23 Tue 1 Dec to Mon 7 Dec, ...
  const live = [24, 23, 22, 21].map((week, k) => ({ fy: 2027, week, week_start: `2026-${['12-08', '12-01', '11-24', '11-17'][k]}`, week_end: `2026-${['12-14', '12-07', '11-30', '11-23'][k]}` }))
  it('reads the weekday the weeks end on from the calendar, Sunday when nothing is dated', () => {
    expect(weekEndDow(live)).toBe(1)
    expect(weekEndDow([{ week_end: null }])).toBe(0)
  })
  it('a Monday-ending week is complete once its Monday is over', () => {
    expect(lastCompletedEnd('2026-12-21', 1)).toBe('2026-12-14') // Monday 21 Dec: this week is still running
    expect(lastCompletedEnd('2026-12-22', 1)).toBe('2026-12-21') // Tuesday: yesterday's Monday closed it
    expect(lastCompletedEnd('2026-12-20', 1)).toBe('2026-12-14') // Sunday
    expect(lastCompletedEnd('2026-12-14', 0)).toBe(lastCompletedSunday('2026-12-14'))
  })
  it('matches every loaded live week (they were all reported as not loaded when weeks were assumed to end on Sunday)', () => {
    const r = resolveWeeks('2026-12-21', 4, live)
    expect(r.missing).toEqual([])
    expect(r.known.map((w) => [w.wk, w.from, w.to])).toEqual([[202724, '2026-12-08', '2026-12-14'], [202723, '2026-12-01', '2026-12-07'], [202722, '2026-11-24', '2026-11-30'], [202721, '2026-11-17', '2026-11-23']])
  })
  it('a week missing from the calendar is still reported missing, by its real dates', () => {
    const r = resolveWeeks('2026-12-21', 5, live)
    expect(r.missing.map((w) => [w.from, w.to])).toEqual([['2026-11-10', '2026-11-16']])
  })
})
