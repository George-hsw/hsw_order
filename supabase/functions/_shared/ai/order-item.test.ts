// One named item put on an order ("remind me to order PLT7007 next time"): George drafts it, the person adds it. A code that does not exist is never guessed.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'
import { itemToOrder, keywordRoute } from './router'
import { rulePlan } from './plan'
import type { AgentRow, Session } from './types'

type Row = Record<string, unknown>
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['s'], storeId: 's', admin: false }
const orders = { agent: 'orders', allowed_tools: ['draft_order'] } as AgentRow

function db(data: Record<string, Row[]>) {
  const writes: Row[] = []
  const d: Db = {
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b, order: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
        ilike: (k: string, p: string) => { const re = new RegExp(`^${p.replace(/%/g, '.*')}$`, 'i'); rows = rows.filter((r) => re.test(String(r[k]))); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        insert: (r: Row) => { writes.push({ table: t, ...r }); rows = [{ id: 'd1' }]; return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
  return { d, writes }
}
const data = (): Record<string, Row[]> => ({
  items: [{ code: 'PLT7007', description: 'HANGER BELT WOOD NAT', status: 'ACTIVE', division: 'D', blocked: false }, { code: 'PLT7005', description: 'HANGER WIDE', status: 'DISC', division: 'D', blocked: false }],
  store_stock: ['PLT7007', 'PLT7005'].map((item_code) => ({ store_id: 's', item_code, vendor_no: 'PLT001', moq: 6, store_cost: 4, inventory: 3, qty_sold_not_posted: -1, qty_on_po: 0, po_blocked: false })),
  orders: [{ id: 'o1', store_id: 's', vendor_no: 'PLT001', status: 'open' }],
  order_lines: [],
})
async function ask(args: Record<string, unknown>, d = data()) {
  const f = db(d), t = buildTools(f.d).draft_order
  const r = await t.run({ store_id: 's', ...args }, sess)
  return { r, text: t.template!(r, ''), writes: f.writes }
}

describe('asking for one item on an order', () => {
  it.each([
    ['can you remind me to order plt7007 whan ia m plavco9mng the vendor next tije', { item_code: 'PLT7007' }],
    ['Add 6 x PLT7007 to the order', { item_code: 'PLT7007', qty: 6 }],
    ['order 12 of PLT7007', { item_code: 'PLT7007', qty: 12 }],
  ])('"%s" is read in code', (q, args) => {
    expect(keywordRoute(q)).toBe('orders')
    expect(rulePlan(q, orders, () => true)).toMatchObject({ tool: 'draft_order', args })
  })
  it('stays a reminder when a time is given', () => { expect(keywordRoute('Remind me to order PLT7007 tomorrow at 3pm')).toBe('planner') })
  it.each(['When did we order PLT7007?', 'Print a label for PLT7007', 'Remind me to call Pat', 'Draft an order for vendor V100', 'add PLT7007'])('"%s" is not a request to order an item', (q) => { expect(itemToOrder(q)).toBeNull() })
})

describe('the one-item draft', () => {
  it('is one box on a draft for the item vendor, for the person to add', async () => {
    const { r, text, writes } = await ask({ item_code: 'plt7007' })
    expect(r.draft).toMatchObject({ vendor_no: 'PLT001', store_id: 's' })
    expect(r.rows).toMatchObject([{ item_code: 'PLT7007', qty: 6 }])
    expect(writes).toHaveLength(1); expect(writes[0].table).toBe('ai_drafts')
    expect(text).toMatch(/6 x PLT7007.*Add to my order/)
  })
  it('keeps the quantity asked for and says what the order already holds', async () => {
    const d = data(); d.order_lines = [{ order_id: 'o1', item_code: 'PLT7007', qty: 6 }]
    const { r, text } = await ask({ item_code: 'PLT7007', qty: 4 }, d)
    expect(r.rows).toMatchObject([{ qty: 4 }])
    expect(text).toMatch(/already has 6/)
  })
  it('offers close codes for one that does not exist, and drafts nothing', async () => {
    const { r, text, writes } = await ask({ item_code: 'PLT007' })
    expect(text).toMatch(/could not find item PLT007[\s\S]*PLT7007 HANGER BELT WOOD NAT/)
    expect(r.draft).toBeUndefined(); expect(writes).toEqual([])
  })
  it('does not offer an item that cannot be ordered', async () => {
    const { r, text } = await ask({ item_code: 'PLT7005' })
    expect(text).toMatch(/cannot be ordered/); expect(r.draft).toBeUndefined()
  })
})
