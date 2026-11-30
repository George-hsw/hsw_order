// Which stores a person may ask George about. An admin, an operations person and an area manager see every store and may pick one; everyone else is held to
// the stores they work in. The chosen store comes from the request but is only used when the database says this person may have it.
import { describe, expect, it } from 'vitest'
import { sessionFor } from './tools'
import type { Db } from './tools'

type Row = Record<string, unknown>
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', S3 = '33333333-3333-4333-8333-333333333333'

function fakeDb(data: Record<string, Row[]>): Db {
  return {
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b, gte: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        order: (k: string) => { rows.sort((x, y) => String(x[k]).localeCompare(String(y[k]))); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
}
const stores = [{ id: S1, name: 'Alpha', active: true }, { id: S2, name: 'Bravo', active: true }, { id: S3, name: 'Closed', active: false }]
const people = (flags: Row, member: Row[] = []) => fakeDb({ app_users: [{ user_id: 'u', active: true, is_admin: false, sees_all_sales: false, is_operations: false, must_change_password: false, ...flags }], store_members: member.map((m) => ({ user_id: 'u', ...m })), stores, stores_basic: stores })

describe('which stores a person may pick', () => {
  it('a store manager is held to their own store, whatever the request says', async () => {
    const s = (await sessionFor(people({}, [{ store_id: S1, role: 'manager' }]), 'u', 'a@b.c', S2))!
    expect(s.storeId).toBe(S1); expect(s.storeIds).toEqual([S1]); expect(s.stores).toBeUndefined()
  })
  it('a store manager may name their own store', async () => {
    expect((await sessionFor(people({}, [{ store_id: S1, role: 'manager' }, { store_id: S2, role: 'store' }]), 'u', 'a@b.c', S2))!.storeId).toBe(S2)
  })
  it.each([['an admin', { is_admin: true }], ['an operations person', { is_operations: true }], ['an area manager', { sees_all_sales: true }]])('%s sees every active store and may pick any of them, with no store of their own', async (_n, flags) => {
    const s = (await sessionFor(people(flags), 'u', 'a@b.c', S2))!
    expect(s.storeId).toBe(S2)
    expect([...s.storeIds].sort()).toEqual([S1, S2].sort())
    expect(s.stores).toEqual([{ id: S1, name: 'Alpha' }, { id: S2, name: 'Bravo' }])
  })
  it('with no store asked for, a wide-access person starts on their own store, or the first store when they have none', async () => {
    expect((await sessionFor(people({ sees_all_sales: true }, [{ store_id: S2, role: 'manager' }]), 'u', 'a@b.c', null))!.storeId).toBe(S2)
    expect((await sessionFor(people({ is_operations: true }), 'u', 'a@b.c', null))!.storeId).toBe(S1)
  })
  it('a closed store is not offered to an operations person, and a request that is not a store id is ignored', async () => {
    const ops = (await sessionFor(people({ is_operations: true }), 'u', 'a@b.c', S3))!
    expect(ops.storeId).toBe(S1)
    expect((await sessionFor(people({ is_operations: true }), 'u', 'a@b.c', "x' or true --"))!.storeId).toBe(S1)
  })
  it('the main admin counts as an admin without the tick on their record, because the database says so', async () => {
    for (const db of [people({}), fakeDb({ app_users: [], store_members: [], stores })]) {
      const s = (await sessionFor({ ...db, rpc: (fn: string) => Promise.resolve({ data: fn === 'is_owner', error: null }) } as typeof db, 'u', 'a@b.c', S2))!
      expect(s).toMatchObject({ admin: true, storeId: S2, roles: ['admin'] })
    }
  })
  it('a person who is switched off, or who has to change their password, gets nothing', async () => {
    expect(await sessionFor(people({ active: false }), 'u', 'a@b.c', null)).toBeNull()
    expect(await sessionFor(people({ must_change_password: true }), 'u', 'a@b.c', null)).toBeNull()
  })
})
