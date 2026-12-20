// The trading calendar for "the last N weeks". Weeks run Monday to Sunday and a week is COMPLETE only once its Sunday has passed.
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

/** The date range of the N newest completed weeks, newest first. */
export function expectedWeeks(today: string, n: number): { from: string; to: string }[] {
  const end = ms(lastCompletedSunday(today))
  return Array.from({ length: n }, (_, k) => ({ from: ymd(end - k * 7 * DAY - 6 * DAY), to: ymd(end - k * 7 * DAY) }))
}

/** Which expected weeks the calendar knows (with their fiscal keys, fy * 100 + week) and which it does not. */
export function resolveWeeks(today: string, n: number, cal: CalWeek[]): { weeks: Span[]; known: Span[]; missing: Span[] } {
  const byEnd = new Map(cal.filter((c) => c.week_end).map((c) => [String(c.week_end), c]))
  const weeks: Span[] = expectedWeeks(today, n).map((e) => { const c = byEnd.get(e.to); return { wk: c ? c.fy * 100 + c.week : null, ...e } })
  return { weeks, known: weeks.filter((w) => w.wk !== null), missing: weeks.filter((w) => w.wk === null) }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 2026-11-29 as "29 Nov 2026". */
export const niceDate = (d: string | null): string => { if (!d) return ''; const [y, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1]} ${y}` }
