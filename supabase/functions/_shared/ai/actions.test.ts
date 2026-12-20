import { describe, expect, it } from 'vitest'
import { ACTIONS, DISABLED, isEnabled, propose, sha256 } from './actions'

const NOW = Date.parse('2026-10-21T02:00:00Z')
const rem = (over: Record<string, unknown> = {}) => ({ text: 'call Pat', due_at: '2026-10-22T05:00:00Z', label: 'tomorrow at 4pm', ...over })
describe('action definitions', () => {
  it('a reminder is checked for words and a time that is ahead and within a year', () => {
    expect(ACTIONS.reminder.validate(rem(), NOW)).toBeNull()
    for (const bad of [rem({ text: '' }), rem({ text: 'x'.repeat(201) }), rem({ due_at: 'soon' }), rem({ due_at: '2026-10-20T00:00:00Z' }), rem({ due_at: '2028-01-01T00:00:00Z' })]) expect(ACTIONS.reminder.validate(bad, NOW), JSON.stringify(bad)).toBeTruthy()
  })
  it('an order draft needs a vendor and whole quantities in range', () => {
    const ok = { vendor_no: 'V1', lines: [{ item_code: 'ELF001', qty: 14 }] }
    expect(ACTIONS.order_draft.validate(ok, NOW)).toBeNull()
    for (const bad of [{ ...ok, vendor_no: '' }, { ...ok, lines: [] }, { ...ok, lines: [{ item_code: 'ELF001', qty: 1.5 }] }, { ...ok, lines: [{ item_code: 'ELF001', qty: 0 }] }, { ...ok, lines: [{ item_code: 'ELF001', qty: 10000 }] }, { ...ok, lines: Array(61).fill(ok.lines[0]) }]) expect(ACTIONS.order_draft.validate(bad, NOW)).toBeTruthy()
  })
  it('every action says how it is confirmed, what it touches, how it is cancelled and what receipt it leaves; none sends anything or orders from a supplier', () => {
    for (const a of Object.values(ACTIONS)) { expect(a.confirm).toContain('on-screen'); expect(a.sideEffects.length).toBeGreaterThan(0); expect(a.cancel).toBeTruthy(); expect(a.receipt).toBeTruthy(); expect(a.sideEffects.join(' ')).not.toMatch(/send|email|text message|submit|supplier order/i) }
    expect(ACTIONS.order_draft.preview({ vendor_no: 'V1', lines: [{}, {}] })).toContain('Nothing is ordered from the supplier')
  })
  it('submitting, stock changes, messages and deletes are not actions at all', () => {
    for (const k of Object.keys(DISABLED)) { expect(isEnabled(k), k).toBe(false); expect(DISABLED[k]).toBeTruthy() }
    expect(isEnabled('reminder')).toBe(true)
  })
})

describe('proposing', () => {
  const dbWith = (reply: unknown, seen: Record<string, unknown>[] = []) => ({ rpc: (fn: string, args: Record<string, unknown>) => { seen.push({ fn, ...args }); return Promise.resolve({ data: reply, error: null }) } }) as never
  const row = { id: 'x1', state: 'proposed', payload_hash: 'abc', version: 1, expires_at: '2026-10-21T02:15:00Z' }
  it('returns what the screen needs to confirm, and the same key for the same request', async () => {
    const seen: Record<string, unknown>[] = []
    const a = await propose(dbWith([row], seen), 'reminder', 'store1', rem(), NOW)
    expect(a).toEqual({ id: 'x1', hash: 'abc', version: 1, expires_at: '2026-10-21T02:15:00Z' })
    await propose(dbWith([row], seen), 'reminder', 'store1', { label: 'tomorrow at 4pm', due_at: '2026-10-22T05:00:00Z', text: 'call Pat' }, NOW) // same content, keys in another order
    expect(seen[0].p_key).toBe(seen[1].p_key); expect(String(seen[0].p_key)).toHaveLength(40)
    await propose(dbWith([row], seen), 'reminder', 'store2', rem(), NOW)
    expect(seen[2].p_key).not.toBe(seen[0].p_key) // another store is another request
  })
  it('offers nothing it cannot back: an invalid payload never reaches the database, and a refusal or an old database gives no action', async () => {
    const seen: Record<string, unknown>[] = []
    expect(await propose(dbWith([row], seen), 'reminder', null, rem({ text: '' }), NOW)).toBeNull(); expect(seen).toEqual([])
    expect(await propose({ rpc: () => Promise.resolve({ data: null, error: { message: 'that store is not yours' } }) } as never, 'order_draft', 'b', { vendor_no: 'V', lines: [{ item_code: 'A', qty: 1 }] }, NOW)).toBeNull()
    expect(await propose({ rpc: () => { throw new Error('PGRST202') } } as never, 'reminder', null, rem(), NOW)).toBeNull()
    expect(await propose(dbWith([{ ...row, state: 'saved' }]), 'reminder', null, rem(), NOW)).toBeNull() // an already-finished one is not offered again as waiting
  })
  it('sha256 is the real thing', async () => { expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') })
})
