// Opt-in briefings: WHEN a person's brief may be prepared for them, and whether it is worth preparing again. Pure and tested on its own. Nothing here sends anything:
// it only decides "prepare / do not prepare", and a delivery step (not built; push stays off) would act on that. A person who has not opted in is never prepared for.
import type { BriefItem } from './planner.ts'

export interface Opt { enabled: boolean; hour: number; days: number[] } // hour 0-23 in the store's time zone; days 1=Mon..7=Sun
export interface Last { at: number; fingerprint: string } // when the last one was prepared, and what it said

/** What the brief said, with the wording that changes every day left out: the same items in the same order give the same fingerprint. */
export const fingerprint = (rows: BriefItem[]): string => rows.filter((r) => r.area !== 'note').map((r) => `${r.area}:${r.priority}:${r.text}`).join('|')

export type Decision = { prepare: true } | { prepare: false; why: 'not_opted_in' | 'not_today' | 'too_early' | 'already_prepared_today' | 'nothing_new' | 'nothing_to_say' | 'stale_data' }

const HOUR = 36e5
/** `local` is the store-local time as a Date's UTC fields (year, month, day, hour, weekday already shifted), so this file needs no time-zone library. */
export function decide(o: Opt | null, rows: BriefItem[], last: Last | null, nowMs: number, local: { hour: number; weekday: number; dayKey: string }, lastDayKey: string | null, dataFresh: boolean): Decision {
  if (!o || !o.enabled) return { prepare: false, why: 'not_opted_in' }
  if (!o.days.includes(local.weekday)) return { prepare: false, why: 'not_today' }
  if (local.hour < o.hour) return { prepare: false, why: 'too_early' }
  if (lastDayKey === local.dayKey) return { prepare: false, why: 'already_prepared_today' }
  if (!dataFresh) return { prepare: false, why: 'stale_data' } // never a brief built on old figures
  const real = rows.filter((r) => r.area !== 'note' && r.area !== 'clear')
  if (!real.length) return { prepare: false, why: 'nothing_to_say' }
  if (last && last.fingerprint === fingerprint(rows) && nowMs - last.at < 48 * HOUR) return { prepare: false, why: 'nothing_new' } // the same list is not repeated within two days
  return { prepare: true }
}
