// The Label maker through the real tool layer and the orchestrator: it lists types and DRAFTS a new one; the person saves it.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'
import { checkOutput, checkToolArgs } from './guards'
import { forModel } from './minimise'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import type { AgentRow, ChatEvent, ModelRow, Provider, Session } from './types'

type Row = Record<string, unknown>
const A = 'store-a', B = 'store-b'
const rowsData = (extra: Row[] = []): Row[] => [
  { id: 't1', store_id: A, name: 'Small tag', base: 'shelf', w: 40, h: 20, cols: 4, rows: 14 },
  { id: 't2', store_id: B, name: 'Other store tag', base: 'hook', w: 45, h: 30, cols: 4, rows: 9 },
  { id: 't3', store_id: null, name: 'All stores tag', base: 'clearance', w: 52, h: 74, cols: 3, rows: 3 },
  ...extra,
]
function fakeDb(label_types: Row[]): Db & { writes: string[] } {
  const writes: string[] = []
  return {
    writes,
    from(t: string) {
      let rows = t === 'label_types' ? [...label_types] : []
      const b = {
        select: () => b, limit: (n: number) => { rows = rows.slice(0, n); return b },
        order: (k: string) => { rows.sort((x, y) => String(x[k]).localeCompare(String(y[k]))); return b },
        or: (expr: string) => { const m = expr.match(/store_id\.eq\.([^,]+),store_id\.is\.null/); rows = rows.filter((r) => r.store_id === m?.[1] || r.store_id === null); return b },
        insert: () => { writes.push(`insert ${t}`); return b }, update: () => { writes.push(`update ${t}`); return b }, delete: () => { writes.push(`delete ${t}`); return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
}
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: [A], storeId: A, admin: false }
async function run(name: string, args: Record<string, unknown> = {}, types = rowsData()) {
  const db = fakeDb(types), t = buildTools(db)[name]
  const g = checkToolArgs(t.def, args, sess)
  if (!g.ok) throw new Error(g.reason)
  const r = await t.run(g.args, sess)
  return { t, r, shown: forModel(r, t.def), db }
}

describe('list_label_types', () => {
  it('the four standard designs, then this store\'s own and the every-store ones, never another store\'s', async () => {
    const { r, t, shown } = await run('list_label_types')
    expect((r.rows as Row[]).map((x) => `${x.name}|${x.where}`)).toEqual(['Shelf strip|standard', 'Hook|standard', 'Clearance|standard', 'Clearance strip|standard', 'All stores tag|every store', 'Small tag|your store'])
    expect(JSON.stringify(r)).not.toContain('Other store tag')
    expect(t.template!(shown)).toContain('- Small tag: Shelf strip design, 40 x 20 mm, 56 per A4 sheet (your store)')
    expect(t.template!(shown)).toContain('- Shelf strip: Shelf strip design, 58 x 25 mm, 33 per A4 sheet (standard)')
  })
  it('its own answer passes the output check', async () => {
    const { t, shown } = await run('list_label_types')
    expect(checkOutput(t.template!(shown), { results: [shown], question: 'what label types', otherStores: [], session: sess, relevance: false }).ok).toBe(true)
  })
})

describe('draft_label_type', () => {
  it('prepares a draft with the grid worked out by code, and saves nothing', async () => {
    const { r, t, shown, db } = await run('draft_label_type', { text: 'make a hook label 50 x 30 mm called Bin label' })
    expect(r.label_type).toEqual({ store_id: A, name: 'Bin label', base: 'hook', w: 50, h: 30, cols: 3, rows: 9 })
    expect(t.template!(shown)).toBe('I can add the label type “Bin label”: the Hook design at 50 x 30 mm, 3 across and 9 down, 27 labels per A4 sheet. Check it, change anything you need, and tap Save. The standard designs are not changed, and nothing is saved until you do.')
    expect(db.writes).toEqual([]) // the person's browser saves it, after they confirm
    expect(checkOutput(t.template!(shown), { results: [shown], question: 'make a hook label 50 x 30 mm called Bin label', otherStores: [], session: sess, relevance: false })).toEqual({ ok: true })
  })
  it('the draft object is for the screen only', async () => { expect((await run('draft_label_type', { text: 'a hook label 50 x 30 mm' })).shown).not.toHaveProperty('label_type') })
  it('asks instead of guessing, for the size, the design, or a name that is taken', async () => {
    for (const [text, ask] of [['a shelf label', /What size/], ['a label 40 x 20 mm', /Which design/], ['a shelf label 40 x 20 mm called small TAG', /already have a label type called/], ['a shelf label 40 x 20 mm called Hook', /already have a label type called/], ['a shelf label 25 x 13 mm', /too small/]] as [string, RegExp][]) {
      const { r, t, shown } = await run('draft_label_type', { text })
      expect(r.label_type, text).toBeUndefined(); expect(t.template!(shown), text).toMatch(ask)
    }
  })
  it('a store that already has ten of its own is asked to delete one first', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, store_id: A, name: `Type ${i}`, base: 'hook', w: 45, h: 30, cols: 4, rows: 9 }))
    const { r, t, shown } = await run('draft_label_type', { text: 'a shelf label 40 x 20 mm' }, ten)
    expect(r.label_type).toBeUndefined(); expect(t.template!(shown)).toMatch(/at most|the most/)
  })
})

describe('through the orchestrator', () => {
  const model = (alias: ModelRow['alias']): ModelRow => ({ alias, fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
  const agent: AgentRow = { agent: 'labels', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['list_label_types', 'draft_label_type'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
  const go = async (q: string) => {
    let modelCalls = 0
    const provider: Provider = async () => { modelCalls++; return { content: 'ok', toolCalls: [], tokensIn: 1, tokensOut: 1 } }
    const deps: Deps = {
      gateway: { models: [model('chat-primary'), model('router-small')], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 },
      agents: [agent], tools: buildTools(fakeDb(rowsData())), prompt: () => 'sys', audit: () => {},
      usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 },
      rate: new RateLimiter(100), otherStores: [],
    }
    const ev: ChatEvent[] = []; for await (const e of runChat(q, sess, deps)) ev.push(e)
    return { ev, modelCalls, text: ev.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join(' ') }
  }
  it('a new-label request gives the screen a draft to confirm, with no model call', async () => {
    const { ev, modelCalls, text } = await go('Make a new label type: a shelf label 40 x 24 mm called Bin tag')
    expect(modelCalls).toBe(0)
    const end = ev.find((e) => e.type === 'tool_end') as { result: { label_type?: { name: string; w: number; h: number } } }
    expect(end.result.label_type).toMatchObject({ name: 'Bin tag', w: 40, h: 24 })
    expect(text).toContain('nothing is saved until you do')
  })
  it('"what label types can I print?" lists them from code', async () => {
    const { modelCalls, text } = await go('What label types can I print?')
    expect(modelCalls).toBe(0); expect(text).toContain('You can print 6 label types:')
  })
})
