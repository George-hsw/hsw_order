// A SIMULATED scheduler around decide() (briefSchedule.ts): hourly ticks across a week, several stores in different time zones, a delivery that fails and recovers, opting out,
// stale data and store isolation. The delivery here is an in-memory outbox: nothing is sent anywhere, and no production schedule exists or is switched on. What this proves is the
// decision logic and the bookkeeping a real scheduler must do (mark a day as done only AFTER a delivery succeeds); it is not a test of any delivery service.
import { describe, expect, it } from 'vitest'
import { decide, fingerprint, type Last, type Opt } from './briefSchedule.ts'
import type { BriefItem } from './planner.ts'

const HOUR = 36e5
const MON_0000_UTC = Date.UTC(2026, 11, 13, 12, 0) // Sunday 13 Dec 2026, 12:00 UTC = Sunday 23:00 in Melbourne and 20:00 in Perth: the week starts just before Monday morning

/** The store-local clock fields decide() wants, from a time zone name (the way a real scheduler would work them out). */
function localOf(ms: number, tz: string): { hour: number; weekday: number; dayKey: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return { hour: Number(p.hour), weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(String(p.weekday)) + 1, dayKey: `${p.year}-${p.month}-${p.day}` }
}

interface Person { id: string; store: string; tz: string; opt: Opt | null }
interface Env { rows: (store: string, ms: number) => BriefItem[]; fresh: (store: string, ms: number) => boolean; deliver: (person: Person, rows: BriefItem[], ms: number) => boolean }
type Sent = { person: string; store: string; at: number; local: string; items: string[] }

/** One scheduler: each tick, for each person, decide; deliver; remember the day only if the delivery worked. */
function simulate(people: Person[], env: Env, hours: number, start = MON_0000_UTC) {
  const sent: Sent[] = []; const attempts: { person: string; at: number; ok: boolean }[] = []; const decisions: Record<string, number> = {}
  const state = new Map<string, { last: Last | null; day: string | null }>()
  for (let h = 0; h < hours; h++) {
    const now = start + h * HOUR
    for (const p of people) {
      const s = state.get(p.id) ?? { last: null, day: null }; state.set(p.id, s)
      const local = localOf(now, p.tz)
      const rows = env.rows(p.store, now) // only this person's own store is ever read
      const d = decide(p.opt, rows, s.last, now, local, s.day, env.fresh(p.store, now))
      const key = d.prepare ? 'prepare' : d.why; decisions[key] = (decisions[key] ?? 0) + 1
      if (!d.prepare) continue
      const ok = env.deliver(p, rows, now); attempts.push({ person: p.id, at: now, ok })
      if (!ok) continue // not marked: the next tick tries again
      s.last = { at: now, fingerprint: fingerprint(rows) }; s.day = local.dayKey
      sent.push({ person: p.id, store: p.store, at: now, local: `${local.dayKey} ${String(local.hour).padStart(2, '0')}:00`, items: rows.map((r) => r.text) })
    }
  }
  return { sent, attempts, decisions }
}

const WEEKDAYS: Opt = { enabled: true, hour: 7, days: [1, 2, 3, 4, 5] }
const byStore: Record<string, BriefItem[]> = {
  MEL: [{ area: 'money', priority: 1, text: 'MEL: 2 invoices are overdue.' }],
  PER: [{ area: 'stock', priority: 1, text: 'PER: 3 items are out of stock.' }],
  SYD: [{ area: 'orders', priority: 1, text: 'SYD: a customer order is waiting.' }],
}
// The list changes every day, so the same-list rule does not hide the daily brief (a distinct item each calendar day in UTC).
const dayStamp = (ms: number) => Math.floor((ms - MON_0000_UTC) / (24 * HOUR))
const env = (over: Partial<Env> = {}): Env => ({ rows: (store, ms) => [...byStore[store], { area: 'risk', priority: 2, text: `${store}: update ${dayStamp(ms)}` }], fresh: () => true, deliver: () => true, ...over })

describe('a simulated week of briefings (nothing is sent; an in-memory outbox)', () => {
  const people: Person[] = [
    { id: 'mel1', store: 'MEL', tz: 'Australia/Melbourne', opt: WEEKDAYS }, { id: 'per1', store: 'PER', tz: 'Australia/Perth', opt: WEEKDAYS },
    { id: 'syd-out', store: 'SYD', tz: 'Australia/Sydney', opt: null }, { id: 'syd-off', store: 'SYD', tz: 'Australia/Sydney', opt: { ...WEEKDAYS, enabled: false } },
  ]
  const week = simulate(people, env(), 7 * 24) // seven days, to Sunday 20 Dec 12:00 UTC
  it('prepares for opted-in people only: one brief on each of Mon to Fri, none at the weekend, nothing for anyone who did not opt in or opted out', () => {
    for (const id of ['mel1', 'per1']) expect(week.sent.filter((s) => s.person === id)).toHaveLength(5)
    expect(week.sent.filter((s) => s.person === 'syd-out' || s.person === 'syd-off')).toHaveLength(0)
  })
  it('each is delivered at its own store-local hour: 07:00 in Melbourne (UTC+11) and 07:00 in Perth (UTC+8), on the right local days', () => {
    expect(week.sent.filter((s) => s.person === 'mel1').map((s) => s.local)).toEqual(['2026-12-14 07:00', '2026-12-15 07:00', '2026-12-16 07:00', '2026-12-17 07:00', '2026-12-18 07:00'])
    expect(week.sent.filter((s) => s.person === 'per1').map((s) => s.local)).toEqual(['2026-12-14 07:00', '2026-12-15 07:00', '2026-12-16 07:00', '2026-12-17 07:00', '2026-12-18 07:00'])
    // 07:00 Melbourne is 20:00 UTC the evening before; 07:00 Perth is 23:00 UTC the evening before: three hours apart, same local wall clock
    const first = (id: string) => week.sent.find((s) => s.person === id)!.at
    expect(first('mel1')).toBe(Date.UTC(2026, 11, 13, 20, 0)); expect(first('per1')).toBe(Date.UTC(2026, 11, 13, 23, 0))
  })
  it('store isolation: a person is only ever given their own store’s items', () => {
    for (const s of week.sent) expect(s.items.every((t) => t.startsWith(`${s.store}:`)), s.person).toBe(true)
    expect(week.sent.filter((s) => s.store === 'SYD')).toHaveLength(0)
  })
  it('never twice in one local day, even though the scheduler ticks every hour', () => {
    const days = week.sent.filter((s) => s.person === 'mel1').map((s) => s.local.slice(0, 10)); expect(new Set(days).size).toBe(days.length)
    expect(week.decisions.already_prepared_today).toBeGreaterThan(0)
  })
})

describe('failure, staleness and opting out', () => {
  const mel: Person = { id: 'mel1', store: 'MEL', tz: 'Australia/Melbourne', opt: WEEKDAYS }
  it('a failed delivery is retried on the next tick, and the day is only marked done when a delivery worked', () => {
    let fails = 2 // the first two attempts fail
    const r = simulate([mel], env({ deliver: () => (fails-- > 0 ? false : true) }), 24)
    expect(r.attempts.map((a) => a.ok)).toEqual([false, false, true])
    expect(r.attempts.map((a) => (a.at - r.attempts[0].at) / HOUR)).toEqual([0, 1, 2]) // retried hourly, not stormed
    expect(r.sent).toHaveLength(1)
  })
  it('a delivery that keeps failing never marks the day, never sends, and stops trying after the local day ends only because the next day starts a fresh attempt', () => {
    const r = simulate([mel], env({ deliver: () => false }), 24 * 3)
    expect(r.sent).toHaveLength(0); expect(r.attempts.every((a) => !a.ok)).toBe(true)
    const days = new Set(r.attempts.map((a) => localOf(a.at, mel.tz).dayKey)); expect(days.size).toBeGreaterThanOrEqual(2)
  })
  it('stale data prepares nothing, then the brief goes out as soon as the data is fresh again', () => {
    const r = simulate([mel], env({ fresh: (_s, ms) => ms >= Date.UTC(2026, 11, 14, 6, 0) }), 24) // the stock sync lands Monday 06:00 UTC = 17:00 Melbourne
    expect(r.decisions.stale_data).toBeGreaterThan(0)
    expect(r.sent).toHaveLength(1); expect(r.sent[0].local.slice(11)).toBe('17:00')
  })
  it('opting out part-way through the week stops the briefings from that moment', () => {
    const cut = Date.UTC(2026, 11, 16, 12, 0) // Wednesday midday UTC
    const run = (start: number, hours: number, opt: Opt | null, st: Map<string, { last: Last | null; day: string | null }>) => {
      const out: string[] = []
      for (let h = 0; h < hours; h++) { const now = start + h * HOUR; const s = st.get('x') ?? { last: null, day: null }; st.set('x', s); const l = localOf(now, mel.tz); const d = decide(opt, env().rows('MEL', now), s.last, now, l, s.day, true); if (d.prepare) { s.last = { at: now, fingerprint: fingerprint(env().rows('MEL', now)) }; s.day = l.dayKey; out.push(l.dayKey) } }
      return out
    }
    const st = new Map<string, { last: Last | null; day: string | null }>()
    const before = run(MON_0000_UTC, (cut - MON_0000_UTC) / HOUR, WEEKDAYS, st); const after = run(cut, 5 * 24, { ...WEEKDAYS, enabled: false }, st)
    expect(before).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']); expect(after).toEqual([])
  })
  it('an unchanged list is not repeated within two days even on a chosen day; a changed one goes out', () => {
    const same = simulate([mel], env({ rows: (s) => byStore[s] }), 24 * 5)
    // Mon 07:00 sent; Tue 07:00 is 24 hours on: nothing new; Wed 07:00 is exactly 48 hours on (the rule is under 48): sent again; Thu nothing new; Fri sent
    expect(same.sent.map((s) => s.local.slice(0, 10))).toEqual(['2026-12-14', '2026-12-16', '2026-12-18']); expect(same.decisions.nothing_new).toBeGreaterThan(0)
    const changing = simulate([mel], env(), 24 * 5)
    expect(changing.sent).toHaveLength(5) // the list differs every day, so every weekday 07:00 goes out (Mon to Fri)
  })
})
