import { describe, expect, it } from 'vitest'
import { checkReminder, dueReminders, finishReminder, fromLocalInput, saveReminder, toLocalInput } from './reminders'

const NOW = new Date(2026, 10, 25, 10, 15).getTime() // 25 Nov 2026, 10:15 in whatever zone the test runs in
const later = (h: number) => new Date(NOW + h * 3600_000)

describe('the datetime box', () => {
  it('round-trips an instant in the browser\'s own zone', () => {
    const d = new Date(2026, 10, 26, 15, 0)
    expect(toLocalInput(d)).toBe('2026-11-26T15:00')
    expect(fromLocalInput('2026-11-26T15:00')!.getTime()).toBe(d.getTime())
    expect(toLocalInput(d.toISOString())).toBe('2026-11-26T15:00')
  })
  it('reads nothing from an empty or impossible value', () => {
    for (const v of ['', 'tomorrow', '2026-13-01T10:00', '2026-02-31T10:00', '2026-11-26']) expect(fromLocalInput(v)).toBeNull()
  })
})

describe('checkReminder', () => {
  it('accepts a reminder with words and a time still ahead', () => { expect(checkReminder('Call Pat', later(5), NOW)).toBe('') })
  it.each([
    ['   ', later(5), 'Say what to be reminded about.'], ['x'.repeat(201), later(5), 'Keep it to 200 characters.'], ['Call Pat', null, 'Choose when.'],
    ['Call Pat', later(-1), 'Choose a time that is still ahead.'], ['Call Pat', later(24 * 400), 'A reminder can be at most a year ahead.'],
  ] as [string, Date | null, string][])('"%s" -> %s', (t, d, why) => { expect(checkReminder(t, d, NOW)).toBe(why) })
})

type Row = Record<string, unknown>
const sb = (over: { insertError?: string; throws?: boolean; data?: unknown; error?: unknown } = {}) => {
  const calls: { op: string; arg: unknown }[] = []
  const guard = () => { if (over.throws) throw new Error('net') }
  const client = {
    from: (t: string) => ({
      insert: (r: Row) => { guard(); calls.push({ op: `insert ${t}`, arg: r }); return Promise.resolve({ error: over.insertError ? { message: over.insertError } : null }) },
      update: (r: Row) => ({ eq: (c: string, v: string) => { guard(); calls.push({ op: `update ${t} ${c}=${v}`, arg: r }); return Promise.resolve({ error: over.insertError ? { message: over.insertError } : null }) } }),
      select: () => ({ is: (c: string, v: null) => ({ lte: (c2: string, v2: string) => ({ order: () => ({ limit: () => { guard(); calls.push({ op: `select ${c}=${v} ${c2}<=${v2}`, arg: null }); return Promise.resolve({ data: over.data ?? null, error: over.error ?? null }) } }) }) }) }),
    }),
  }
  return { client, calls }
}

describe('saveReminder', () => {
  it('saves as the person: only the words and the moment are sent, the user comes from sign-in', async () => {
    const { client, calls } = sb()
    const due = later(5)
    expect(await saveReminder(client, '  Call   Pat ', due)).toEqual({ ok: true })
    expect(calls).toEqual([{ op: 'insert ai_reminders', arg: { text: 'Call Pat', due_at: due.toISOString() } }])
  })
  it('checks before it saves, and never calls the database for a bad one', async () => {
    const { client, calls } = sb()
    expect(await saveReminder(client, '', later(5))).toEqual({ ok: false, message: 'Say what to be reminded about.' })
    expect(await saveReminder(client, 'x', new Date(NOW - 1000))).toMatchObject({ ok: false })
    expect(calls).toEqual([])
  })
  it('says why when the database refuses, and survives no connection', async () => {
    expect(await saveReminder(sb({ insertError: 'You already have 100 open reminders.' }).client, 'x', later(48))).toEqual({ ok: false, message: 'You already have 100 open reminders.' })
    expect(await saveReminder(sb({ throws: true }).client, 'x', later(48))).toEqual({ ok: false, message: 'Could not save the reminder. Try again.' })
    expect(await saveReminder(null, 'x', later(48))).toMatchObject({ ok: false })
  })
})

describe('the bell side', () => {
  it('reads the open reminders due now or earlier', async () => {
    const { client, calls } = sb({ data: [{ id: 'a', text: 'Call Pat', due_at: 'x' }, { id: 5 }, null] })
    expect(await dueReminders(client, new Date(NOW))).toEqual([{ id: 'a', text: 'Call Pat', due_at: 'x' }])
    expect(calls[0].op).toBe(`select done_at=null due_at<=${new Date(NOW).toISOString()}`)
  })
  it('not being able to read them is an empty bell, never an error', async () => {
    expect(await dueReminders(sb({ error: { message: 'x' } }).client)).toEqual([])
    expect(await dueReminders(sb({ throws: true }).client)).toEqual([]); expect(await dueReminders(null)).toEqual([])
  })
  it('marks one done, and says whether it worked', async () => {
    const ok = sb(); expect(await finishReminder(ok.client, 'a')).toBe(true)
    expect(ok.calls[0].op).toBe('update ai_reminders id=a'); expect(Object.keys(ok.calls[0].arg as Row)).toEqual(['done_at'])
    expect(await finishReminder(sb({ insertError: 'no' }).client, 'a')).toBe(false)
    expect(await finishReminder(sb({ throws: true }).client, 'a')).toBe(false); expect(await finishReminder(null, 'a')).toBe(false)
  })
})
