// Drift checks: the registry, the tools, the database functions they call, and the agents allowed to use them must keep saying the same thing.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAPABILITIES, RPCS } from './capabilities'
import { TYPED_AGENT } from './constraints'
import { stripCosts } from './guards'
import { USE_CASES } from './catalogue'
import { buildTools } from './tools'
import { ragTools } from './rag'
import { spaceTools } from './space'

const tools = { ...buildTools({} as never, {} as never), ...ragTools({} as never, {} as never), ...spaceTools({} as never) }
const MIGRATIONS = join(process.cwd(), 'supabase/migrations')
const migrations = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort().map((f) => ({ f, sql: readFileSync(join(MIGRATIONS, f), 'utf8') }))

/** name -> parameter names of the newest definition, from the migrations in order. */
const signatures = (): Map<string, string[]> => {
  const out = new Map<string, string[]>()
  for (const { sql } of migrations) for (const m of sql.matchAll(/create (?:or replace )?function public\.([a-z_0-9]+)\s*\(([^)]*)\)/gi)) out.set(m[1], [...m[2].matchAll(/\b(p_[a-z_0-9]+)\b/g)].map((x) => x[1]))
  return out
}
const codeFiles = ['tools.ts', 'itemTools.ts', 'insightTools.ts', 'actions.ts'].map((f) => ({ f, src: readFileSync(join(__dirname, f), 'utf8') }))
const calls = () => codeFiles.flatMap(({ f, src }) => [...src.matchAll(/\.rpc\('([a-z_0-9]+)'(?:,\s*\{([^}]*)\})?/g)].map((m) => ({ f, name: m[1], keys: [...(m[2] ?? '').matchAll(/\b(p_[a-z_0-9]+)\s*:/g)].map((x) => x[1]) })))

describe('the capability registry matches the tools', () => {
  it('has an entry for every tool that restricts items, and no entry for a tool that does not exist', () => {
    const restricting = Object.entries(tools).filter(([, t]) => t.filters?.length).map(([n]) => n).sort()
    expect(Object.keys(CAPABILITIES).sort()).toEqual(restricting)
  })
  it('states the same restrictions the tool applies, and a read-only effect for everything that is not a draft', () => {
    for (const [name, cap] of Object.entries(CAPABILITIES)) { expect([...(tools[name].filters ?? [])], name).toEqual([...cap.filters]); expect(cap.effect, name).toBe(tools[name].def.params.draft ? 'draft' : 'read'); expect(cap.costs, name).toBe(!!tools[name].def.costFields?.length) }
  })
  it('puts each typed tool in the agent the planner routes it to, and gives it a catalogue entry for that agent', () => {
    for (const [name, agent] of Object.entries(TYPED_AGENT)) { expect(CAPABILITIES[name], name).toBeTruthy(); expect(USE_CASES[name]?.agent, name).toBe(agent); expect(CAPABILITIES[name].domain, name).toBe(agent) }
  })
  it('removes every cost field for the Store role, whichever tool it came from', () => {
    const store = { userId: 'u', email: 'e', roles: ['store'], storeIds: ['s'], storeId: 's', admin: false } as never
    for (const [name, t] of Object.entries(tools)) { if (!t.def.costFields?.length) continue; const row = Object.fromEntries(t.def.costFields.map((f) => [f, 1])); expect(stripCosts([row], t.def, store)[0], name).toEqual({}) }
  })
  it('keeps every typed tool answered by code alone, never by a model free-writing the figures', () => {
    for (const name of Object.keys(CAPABILITIES)) { expect(tools[name].templateOnly, name).toBe(true); expect(tools[name].noCache, name).toBe(true) }
  })
})

describe('the database functions the code calls exist, with the parameters it sends', () => {
  const sig = signatures()
  it('every rpc the item tools use is defined by a migration', () => { for (const c of calls()) if (c.f !== 'tools.ts' || Object.values(RPCS).flat().includes(c.name)) expect(sig.has(c.name), `${c.f}: ${c.name}`).toBe(true) })
  it('sends only parameters the function takes, and every parameter without a default', () => {
    const required = (name: string) => {
      const last = migrations.flatMap(({ sql }) => [...sql.matchAll(new RegExp(`create (?:or replace )?function public\\.${name}\\s*\\(([^)]*)\\)`, 'gi'))].map((m) => m[1])).pop() ?? ''
      return last.split(',').map((p) => p.trim()).filter((p) => p && !/\bdefault\b/i.test(p)).map((p) => p.split(/\s+/)[0])
    }
    for (const c of calls()) {
      if (!sig.has(c.name) || !c.keys.length) continue
      expect(c.keys.filter((k) => !sig.get(c.name)!.includes(k)), `${c.f}: ${c.name} gets an unknown parameter`).toEqual([])
      expect(required(c.name).filter((k) => !c.keys.includes(k)), `${c.f}: ${c.name} is missing a required parameter`).toEqual([])
    }
  })
  it('declares, for each typed tool, only functions that exist and that the tool really calls', () => {
    for (const [tool, fns] of Object.entries(RPCS)) for (const fn of fns) { expect(sig.has(fn), `${tool}: ${fn}`).toBe(true); expect(codeFiles.some(({ src }) => src.includes(`'${fn}'`)), `${tool}: ${fn} is not called`).toBe(true) }
  })
  it('every function it calls is closed to anon and public (security invoker, granted to signed-in users only)', () => {
    for (const fn of new Set(Object.values(RPCS).flat())) {
      const sql = migrations.map((m) => m.sql).join('\n')
      expect(sql, fn).toMatch(new RegExp(`revoke execute on function public\\.${fn}\\([^)]*\\) from public, anon`, 'i')); expect(migrations.find((m) => new RegExp(`function public\\.${fn}\\(`, 'i').test(m.sql))!.sql, fn).not.toMatch(/security definer/i)
      expect(sql, fn).toMatch(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`, 'i'))
    }
  })
})

describe('the agents named by the migrations only allow tools that exist', () => {
  it('every tool in an allowed_tools list since the item tools were added is implemented', () => {
    for (const { f, sql } of migrations.filter((m) => Number(m.f.slice(0, 3)) >= 111)) for (const m of sql.matchAll(/array\[([^\]]*)\]/g)) for (const t of m[1].matchAll(/'([a-z_]+)'/g)) if (/^[a-z]+(_[a-z]+)+$/.test(t[1]) && /allowed_tools/.test(sql)) {
      if (['chat-primary', 'router-small'].includes(t[1])) continue
      if (!(t[1] in tools) && /_(items|series)$|reorder_for_items/.test(t[1])) throw new Error(`${f} allows ${t[1]} but nothing implements it`)
    }
  })
  it('the migration that adds the typed tools adds exactly the registry\'s tools to their agents', () => {
    const sql = readFileSync(join(MIGRATIONS, '126_ai_item_assortment_and_series.sql'), 'utf8')
    for (const tool of Object.keys(TYPED_AGENT)) expect(sql, tool).toMatch(new RegExp(`'${tool}'`))
    expect(Object.keys(TYPED_AGENT).sort()).toEqual(Object.keys(CAPABILITIES).sort())
  })
})
