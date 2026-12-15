import { describe, expect, it } from 'vitest'
import { deleteChat, latestChat, listChats, openChat, toShown } from './history'

const sb = (over: { data?: unknown; error?: unknown; throws?: boolean } = {}) => {
  const log: string[] = []
  const done = () => { if (over.throws) throw new Error('network'); return Promise.resolve({ data: over.data ?? null, error: over.error ?? null }) }
  const client = {
    from: (t: string) => ({
      select: (cols: string) => ({
        order: (c: string, o: { ascending: boolean }) => ({ limit: (n: number) => { log.push(`list ${t} ${cols} ${c} ${o.ascending} ${n}`); return done() } }),
        eq: (c: string, v: string) => ({ maybeSingle: () => { log.push(`open ${t} ${cols} ${c}=${v}`); return done() } }),
      }),
      delete: () => ({ eq: (c: string, v: string) => { log.push(`delete ${t} ${c}=${v}`); return done() } }),
    }),
  }
  return { client, log }
}

describe('earlier chats', () => {
  it('lists the newest first, only what the list needs', async () => {
    const { client, log } = sb({ data: [{ id: 'a', title: 'Sales', updated_at: 'x' }, { id: 5 }] })
    expect(await listChats(client)).toEqual([{ id: 'a', title: 'Sales', updated_at: 'x' }])
    expect(log[0]).toBe('list ai_sessions id,title,updated_at updated_at false 50')
  })
  it('opens one chat by id and keeps only well-formed turns', async () => {
    const { client } = sb({ data: { turns: [{ q: 'one', a: 'x' }, { q: 5 }, null, { q: 'two', a: 'y', held: true }] } })
    expect(await openChat(client, 'abc')).toEqual([{ q: 'one', a: 'x' }, { q: 'two', a: 'y', held: true }])
  })
  it('a chat that is gone or not theirs, a database error, or no connection all give nothing, never an exception', async () => {
    expect(await openChat(sb({ data: null }).client, 'x')).toBeNull()
    expect(await openChat(sb({ error: { message: 'no' } }).client, 'x')).toBeNull()
    expect(await openChat(sb({ throws: true }).client, 'x')).toBeNull()
    expect(await listChats(sb({ throws: true }).client)).toEqual([])
    expect(await listChats(null)).toEqual([]); expect(await openChat(null, 'x')).toBeNull(); expect(await deleteChat(null, 'x')).toBe(false)
  })
  it('deletes by id and says whether it worked', async () => {
    const ok = sb(); expect(await deleteChat(ok.client, 'abc')).toBe(true); expect(ok.log).toEqual(['delete ai_sessions id=abc'])
    expect(await deleteChat(sb({ error: { message: 'x' } }).client, 'abc')).toBe(false)
    expect(await deleteChat(sb({ throws: true }).client, 'abc')).toBe(false)
  })
  it('shows each turn as a question then an answer, marking a held-back answer and keeping the sources', () => {
    const shown = toShown([{ q: 'Sales?', a: 'Up.', sources: [{ n: 1, label: 'Weekly sales report', as_of: null, rows: 1, detail: [] }] }, { q: 'Again?', a: 'Held text.', held: true, photo: true }])
    expect(shown.map((s) => s.who)).toEqual(['me', 'george', 'me', 'george'])
    expect(shown.map((s) => s.id)).toEqual([1, 2, 3, 4])
    expect(shown[1].sources).toHaveLength(1); expect(shown[1].note).toBeUndefined()
    expect(shown[2].photo).toBe('Photo attached'); expect(shown[3].note).toMatch(/held back/)
    expect(shown.every((s) => s.restored)).toBe(true)
  })
})

describe('carrying on after a reload', () => {
  const now = Date.parse('2026-12-16T10:00:00Z')
  const client = (updated_at: string, turns: unknown = [{ q: 'sales last week', a: '$1' }]) => ({
    from: () => ({
      select: () => ({
        order: () => ({ limit: () => Promise.resolve({ data: [{ id: 'new', title: 't', updated_at }, { id: 'old', title: 't', updated_at: '2026-12-01T00:00:00Z' }], error: null }) }),
        eq: (_c: string, v: string) => ({ maybeSingle: () => Promise.resolve({ data: v === 'new' ? { turns } : null, error: null }) }),
      }),
      delete: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
    }),
  })
  it('the latest chat, when it was used in the last 8 hours', async () => {
    expect(await latestChat(client('2026-12-16T03:00:00Z'), now)).toEqual({ id: 'new', turns: [{ q: 'sales last week', a: '$1' }] })
  })
  it('nothing when it is older, empty, or there is none: those stay under History', async () => {
    expect(await latestChat(client('2026-12-16T01:00:00Z'), now)).toBeNull()
    expect(await latestChat(client('2026-12-16T09:00:00Z', []), now)).toBeNull()
    expect(await latestChat(client('not a date'), now)).toBeNull()
    expect(await latestChat(null, now)).toBeNull()
  })
})
