// The trading calendar for "the last N weeks". A week is COMPLETE only once its last day has passed. Which weekday ends a week comes from the
// uploaded calendar (sales_weeks): HSW's weeks run Tuesday to Monday; Monday to Sunday is only the fallback when no week has dates.
// The N weeks are fixed by date, not by whatever happens to be loaded, so a week whose upload is missing is reported as missing and the next
// older loaded week is never quietly put in its place. Matching by date also makes the fiscal-year rollover (week 52/53 into week 1) a non-event.

export interface CalWeek { fy: number; week: number; week_start: string | null; week_end: string | null }
export interface Span { wk: number | null; from: string; to: string }

const DAY = 86_400_000
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)

/** The Sunday ending the newest completed week: the latest Sunday strictly before `today` (a Sunday is not complete until it is over). */
export function lastCompletedSunday(today: string): string {
  const t = ms(today)
  const dow = new Date(t).getUTCDay() // 0 = Sunday
  return ymd(t - (dow === 0 ? 7 : dow) * DAY)
}

/** The last day of the newest completed week whose weeks end on weekday `endDow` (0 = Sunday, 1 = Monday...): the latest such day strictly before `today`. */
export function lastCompletedEnd(today: string, endDow = 0): string {
  const t = ms(today)
  const back = (new Date(t).getUTCDay() - endDow + 7) % 7
  return ymd(t - (back === 0 ? 7 : back) * DAY)
}

/** The weekday the calendar's weeks end on, from any dated week (0 = Sunday); Sunday when none has a date. */
export const weekEndDow = (cal: { week_end: string | null }[]): number => { const d = cal.find((c) => c.week_end)?.week_end; return d ? new Date(ms(String(d))).getUTCDay() : 0 }

/** The date range of the N newest completed weeks, newest first. */
export function expectedWeeks(today: string, n: number, endDow = 0): { from: string; to: string }[] {
  const end = ms(lastCompletedEnd(today, endDow))
  return Array.from({ length: n }, (_, k) => ({ from: ymd(end - k * 7 * DAY - 6 * DAY), to: ymd(end - k * 7 * DAY) }))
}

/** Which expected weeks the calendar knows (with their fiscal keys, fy * 100 + week) and which it does not. */
export function resolveWeeks(today: string, n: number, cal: CalWeek[], endDow = weekEndDow(cal)): { weeks: Span[]; known: Span[]; missing: Span[] } {
  const byEnd = new Map(cal.filter((c) => c.week_end).map((c) => [String(c.week_end), c]))
  const weeks: Span[] = expectedWeeks(today, n, endDow).map((e) => { const c = byEnd.get(e.to); return { wk: c ? c.fy * 100 + c.week : null, ...e } })
  return { weeks, known: weeks.filter((w) => w.wk !== null), missing: weeks.filter((w) => w.wk === null) }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 2026-11-29 as "29 Nov 2026". */
export const niceDate = (d: string | null): string => { if (!d) return ''; const [y, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1]} ${y}` }
