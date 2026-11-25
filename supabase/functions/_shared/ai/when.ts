// Reading "when" out of a reminder request, in code. A model is never asked to work out a date: "tomorrow at 3pm" or "next Friday" is turned into a real
// instant here, in the store's time zone, so the reminder cannot land on the wrong day. What is not understood is not guessed: the person is asked.
// No imports: pure and tested on its own.

export const TZ = 'Australia/Melbourne'
const DAY = 86_400_000
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

interface Local { y: number; m: number; d: number; h: number; min: number; wd: number }

/** The wall clock in `tz` at an instant. */
function localAt(t: number, tz: string): Local {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]))
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(String(p.weekday).toLowerCase().slice(0, 3)) }
}

/** The instant for a wall-clock time in `tz` (two passes, so a daylight-saving change between the guess and the answer is handled). */
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, tz = TZ): number {
  const guess = Date.UTC(y, m - 1, d, h, min)
  const off = (t: number) => { const l = localAt(t, tz); return Date.UTC(l.y, l.m - 1, l.d, l.h, l.min) - t }
  const first = guess - off(guess)
  return guess - off(first)
}

/** Whole local days from y/m/d to a later local date (date arithmetic only, so daylight saving cannot shift it). */
const addDays = (l: { y: number; m: number; d: number }, n: number) => { const t = new Date(Date.UTC(l.y, l.m - 1, l.d) + n * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() } }

export interface Parsed { due: number | null; text: string; label: string }

const FILLER = /^\s*(?:please\s+)?(?:can you\s+|could you\s+)?(?:remind me|set (?:me )?(?:a |an )?reminder|add (?:a )?reminder|create (?:a )?reminder|make (?:a )?reminder)\b\s*(?:(?:to|about|that|for|of)\b\s*)?/i

/** A friendly label for an instant, as the store would say it: "Tue 25 Nov, 3:00 pm". */
export function labelFor(t: number, tz = TZ): string {
  const f = new Intl.DateTimeFormat('en-AU', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(t))
  const g = (k: string) => f.find((x) => x.type === k)?.value ?? ''
  return `${g('weekday')} ${g('day')} ${g('month')}, ${g('hour')}:${g('minute')} ${g('dayPeriod').toLowerCase()}`
}

/**
 * Splits a reminder request into the thing to remember and the moment to remember it. due is null when no usable moment was found (or it is in the
 * past, or more than a year away): the caller asks the person when, instead of guessing.
 */
export function parseWhen(input: string, now: number, tz = TZ): Parsed {
  let s = ` ${input.replace(FILLER, '').trim()} `
  const take = (re: RegExp): RegExpMatchArray | null => { const m = s.match(re); if (m) s = s.replace(re, ' '); return m }
  const here = localAt(now, tz)
  let date: { y: number; m: number; d: number } | null = null
  let time: { h: number; min: number } | null = null
  let relative: number | null = null // for "in 30 minutes" and "in 2 hours": an instant, not a date

  // in N minutes / hours / days / weeks
  const inN = take(/\s(?:in|after)\s+(\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(minute|min|hour|hr|day|week)s?(?=\W)/i)
  if (inN) {
    const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
    const n = /^\d/.test(inN[1]) ? Number(inN[1]) : words[inN[1].toLowerCase()]
    const unit = inN[2].toLowerCase()
    if (unit.startsWith('min')) relative = now + n * 60_000
    else if (unit.startsWith('h')) relative = now + n * 3_600_000
    else date = addDays(here, n * (unit === 'week' ? 7 : 1))
  }

  // a time of day
  const t12 = take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\W)/i)
  const t24 = t12 ? null : take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\W)/i)
  const atN = t12 || t24 ? null : take(/\sat\s+(\d{1,2})(?=\W)/i) // "at 3": read as the next 3 o'clock
  if (t12) { const h = Number(t12[1]) % 12 + (t12[3].toLowerCase() === 'pm' ? 12 : 0); if (Number(t12[1]) >= 1 && Number(t12[1]) <= 12) time = { h, min: Number(t12[2] ?? 0) } }
  else if (t24) time = { h: Number(t24[1]), min: Number(t24[2]) }
  else if (atN) { const h = Number(atN[1]); if (h >= 1 && h <= 12) time = { h: h < 7 ? h + 12 : h === 12 ? 12 : h, min: 0 } } // 7 to 11 read as morning, 1 to 6 as afternoon
  if (!time) {
    if (take(/\s(?:at\s+)?(?:noon|midday)(?=\W)/i)) time = { h: 12, min: 0 }
    else if (take(/\s(?:this |in the )?morning(?=\W)/i)) time = { h: 9, min: 0 }
    else if (take(/\s(?:this |in the )?afternoon(?=\W)/i)) time = { h: 14, min: 0 }
    else if (take(/\s(?:this |in the )?evening(?=\W)/i)) time = { h: 18, min: 0 }
  }

  // a day
  if (!date && relative === null) {
    if (take(/\s(?:day after tomorrow|the day after tomorrow)(?=\W)/i)) date = addDays(here, 2)
    else if (take(/\stomorrow(?=\W)/i)) date = addDays(here, 1)
    else if (take(/\stonight(?=\W)/i)) { date = addDays(here, 0); time ??= { h: 18, min: 0 } }
    else if (take(/\s(?:today|this (?:morning|afternoon|evening))(?=\W)/i)) date = addDays(here, 0)
    else if (take(/\snext week(?=\W)/i)) date = addDays(here, ((1 - here.wd + 7) % 7) || 7) // next Monday
    else {
      const wd = take(new RegExp(`\\s(?:on\\s+)?(?:next\\s+|this\\s+)?(${WEEKDAYS.join('|')})(?=\\W)`, 'i'))
      if (wd) date = addDays(here, ((WEEKDAYS.indexOf(wd[1].toLowerCase()) - here.wd + 7) % 7) || 7)
      else {
        const dm = take(new RegExp(`\\s(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.join('|')})[a-z]*(?:\\s+(\\d{4}))?(?=\\W)`, 'i'))
          ?? take(new RegExp(`\\s(?:on\\s+)?(${MONTHS.join('|')})[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\W)`, 'i'))
        const slash = dm ? null : take(/\s(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\W)/)
        let d = 0, m = 0, y = here.y
        if (dm) { const first = /^\d/.test(dm[1]); d = Number(first ? dm[1] : dm[2]); m = MONTHS.indexOf((first ? dm[2] : dm[1]).toLowerCase().slice(0, 3)) + 1; if (dm[3]) y = Number(dm[3]) }
        else if (slash) { d = Number(slash[1]); m = Number(slash[2]); if (slash[3]) y = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]) }
        if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
          date = { y, m, d }
          // "28 Nov" said on 30 Nov means next year, unless a year was given
          if (!(dm?.[3] || slash?.[3]) && zonedToUtc(y, m, d, 23, 59, tz) < now) date = { y: y + 1, m, d }
          const check = new Date(Date.UTC(date.y, date.m - 1, date.d)); if (check.getUTCMonth() + 1 !== date.m) date = null // 31 February is not a day
        }
      }
    }
  }

  // the thing to remember: what is left, tidied
  let text = s.replace(/\s+/g, ' ').trim()
  text = text.replace(/^(?:to|about|that|for|of)\s+/i, '').replace(/\s+(?:on|at|in|for|by|to|this|next|the)$/i, '').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').trim()
  text = text.charAt(0).toUpperCase() + text.slice(1)

  let due: number | null = null
  if (relative !== null) due = relative
  else if (date) { const t = time ?? { h: 9, min: 0 }; due = zonedToUtc(date.y, date.m, date.d, t.h, t.min, tz) }
  else if (time) { // only a time: today if it is still ahead, otherwise tomorrow
    due = zonedToUtc(here.y, here.m, here.d, time.h, time.min, tz)
    if (due <= now) { const n = addDays(here, 1); due = zonedToUtc(n.y, n.m, n.d, time.h, time.min, tz) }
  }
  if (due !== null && (due <= now || due > now + 366 * DAY)) due = null
  return { due, text, label: due === null ? '' : labelFor(due, tz) }
}
