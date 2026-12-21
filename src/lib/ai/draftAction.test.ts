import { describe, expect, it } from 'vitest'
import { confirmDraft, declineDraft, draftActionMessage, reportDraft, shownPayload } from './draftAction'
import type { Choice, DraftMeta } from './draft'

const line = (code: string, qty: number) => ({ item_code: code, description: code, vendor_no: 'V1', division: '', qty, why: '', rules: [] })
const rows: Choice[] = [{ line: line('ELF001', 14), keep: true, qty: 14 }, { line: line('ELF002', 3), keep: false, qty: 3 }, { line: line('ELF003', 6), keep: true, qty: 5.9 }]
const meta: DraftMeta = { id: 'd1', kind: 'order', store_id: 's', vendor_no: 'V1', skipped: 0, tags: [], action: { id: 'a1', hash: 'h', version: 1, expires_at: '2026-12-31T00:00:00Z' } }
const sb = (reply: { data?: unknown; error?: { message: string } | null }) => { const calls: { fn: string; args: Record<string, unknown> }[] = []; return { calls, rpc: (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return Promise.resolve({ data: reply.data ?? null, error: reply.error ?? null }) } } }

describe('confirming a draft before it is added to the order', () => {
  it('what is confirmed is what the person sees: the ticked lines and whole quantities, no costs', () => {
    expect(shownPayload('V1', rows)).toEqual({ vendor_no: 'V1', lines: [{ item_code: 'ELF001', qty: 14 }, { item_code: 'ELF003', qty: 5 }] })
  })
  it('sends the hash and version it was shown with the edited lines, and lets the screen go on only when the record says confirmed', async () => {
    const ok = sb({ data: [{ state: 'confirmed' }] })
    expect(await confirmDraft(ok, meta, rows)).toEqual({ ok: true })
    expect(ok.calls[0]).toEqual({ fn: 'ai_action_confirm', args: { p_id: 'a1', p_hash: 'h', p_version: 1, p_edit: shownPayload('V1', rows) } })
    for (const bad of ['expired', 'declined', 'failed']) expect((await confirmDraft(sb({ data: [{ state: bad }] }), meta, rows)).ok, bad).toBe(false)
  })
  it('a proposal whose lines were already added is never added a second time, but a confirmation whose receipt was lost may be retried', async () => {
    const again = await confirmDraft(sb({ data: [{ state: 'applied', duplicate: true }] }), meta, rows)
    expect(again).toEqual({ ok: false, message: 'This draft was already added to your order.' })
    expect(await confirmDraft(sb({ data: [{ state: 'confirmed', duplicate: true }] }), meta, rows)).toEqual({ ok: true }) // confirmed, never reported as added: the screen finishes the job once
  })
  it('a stale proposal stops the add with a plain message', async () => {
    const r = await confirmDraft(sb({ error: { message: 'stale confirmation: the proposal has changed since it was shown' } }), meta, rows)
    expect(r).toEqual({ ok: false, message: draftActionMessage('stale') })
  })
  it('without a recorded proposal the card works as before, and with one but no connection it does not add', async () => {
    expect(await confirmDraft(null, { ...meta, action: undefined }, rows)).toEqual({ ok: true })
    expect((await confirmDraft(null, meta, rows)).ok).toBe(false)
  })
  it('reports what really happened, and never throws', async () => {
    const a = sb({}); await reportDraft(a, meta, true, { added: 2 }); await reportDraft(a, meta, false, { error: 'x' })
    expect(a.calls.map((c) => [c.fn, c.args.p_ok])).toEqual([['ai_action_receipt', true], ['ai_action_receipt', false]])
    await expect(reportDraft({ rpc: () => { throw new Error('down') } } as never, meta, true, {})).resolves.toBeUndefined()
    const none = sb({}); await reportDraft(none, { ...meta, action: undefined }, true, {}); await declineDraft(none, { ...meta, action: undefined })
    expect(none.calls).toEqual([])
    await declineDraft(a, meta); expect(a.calls.at(-1)).toEqual({ fn: 'ai_action_decline', args: { p_id: 'a1' } })
  })
})
