import { describe, expect, it } from 'vitest'
import { MAX_BATCH, MAX_BODY, MAX_CHUNKS, handleIngest } from './ingest'
import type { IngestDeps } from './ingest'
import { EMBED_DIMS, SUPABASE_MIN_SIMILARITY, embedFor, supabaseEmbed } from './rag'
import type { Embed } from './rag'
import type { Db } from './tools'
import type { ModelRow } from './types'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const model = (o: Partial<ModelRow> & { provider: string; model_id: string }): ModelRow => ({ alias: 'embed', fallback_rank: 1, data_class: 'synthetic', supports_tools: false, status: 'active', approved: true, ...o } as unknown as ModelRow)
const supa = model({ provider: 'supabase', model_id: 'gte-small', fallback_rank: 2, data_class: 'real' })
const ollama = model({ provider: 'ollama', model_id: 'nomic-embed-text' })

/** A small in-memory stand-in for the database that really filters, inserts, upserts, updates and deletes, so the three steps can be followed end to end. */
function memDb(tables: Record<string, Row[]>, failOn?: { table: string; op: string }): Db {
  let id = 100
  return {
    from(t: string) {
      tables[t] ??= []
      const filters: ((r: Row) => boolean)[] = []
      let op = 'select', payload: Row | Row[] | null = null, single = false, onConflict = ''
      const run = () => {
        if (failOn && failOn.table === t && failOn.op === op) return { data: null, error: { message: 'connection to db at 10.0.0.5 refused (password=hunter2)' } }
        const hit = () => tables[t].filter((r) => filters.every((f) => f(r)))
        if (op === 'insert') { const made = (Array.isArray(payload) ? payload : [payload!]).map((p) => ({ id: ++id, ...p })); tables[t].push(...made); return { data: single ? made[0] : made, error: null } }
        if (op === 'upsert') {
          const keys = onConflict.split(',')
          for (const p of payload as Row[]) { const at = tables[t].findIndex((r) => keys.every((k) => r[k] === p[k])); if (at >= 0) tables[t][at] = { ...tables[t][at], ...p }; else tables[t].push({ id: ++id, ...p }) }
          return { data: null, error: null }
        }
        if (op === 'update') { for (const r of hit()) Object.assign(r, payload); return { data: null, error: null } }
        if (op === 'delete') { const gone = new Set(hit()); tables[t] = tables[t].filter((r) => !gone.has(r)); return { data: null, error: null } }
        return { data: hit().map((r) => ({ ...r })), error: null }
      }
      const b: any = { // eslint-disable-line @typescript-eslint/no-explicit-any
        select: () => b, limit: () => b, single: () => { single = true; return b },
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return b }, neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return b },
        insert: (p: Row | Row[]) => { op = 'insert'; payload = p; return b }, upsert: (p: Row[], o: { onConflict: string }) => { op = 'upsert'; payload = p; onConflict = o.onConflict; return b },
        update: (p: Row) => { op = 'update'; payload = p; return b }, delete: () => { op = 'delete'; return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
}
const embedOk: Embed = Object.assign(async () => Array(EMBED_DIMS).fill(0.01), { model: 'gte-small' })
const world = (): Record<string, Row[]> => ({ app_users: [{ user_id: 'admin', is_admin: true, active: true }, { user_id: 'mgr', is_admin: false, active: true }, { user_id: 'gone', is_admin: true, active: false }], ai_models: [supa], ai_docs: [], ai_chunks: [] })
const harness = (tables = world(), over: Partial<IngestDeps> = {}, failOn?: { table: string; op: string }) => {
  const db = memDb(tables, failOn)
  const deps: IngestDeps = { getUser: async (t) => (t === 'tok-admin' ? { id: 'admin', email: 'a@b.c' } : t === 'tok-mgr' ? { id: 'mgr', email: 'm@b.c' } : t === 'tok-gone' ? { id: 'gone', email: 'g@b.c' } : null), dbFor: () => db, env: {}, embedFor: () => embedOk, ...over }
  const call = async (body: unknown, token = 'tok-admin') => {
    const r = await handleIngest(new Request('http://x/ai-ingest', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }), deps)
    return { status: r.status, json: (await r.json()) as Row }
  }
  return { tables, call, deps }
}
const startBody = { action: 'start', kind: 'manual', title: 'Opening the store', version: '2', roles: ['store'], sections: 3 }
const sec = (ord: number) => ({ ord, heading: `Opening > Part ${ord}`, body: `Step ${ord}. Do the thing.` })

describe('who may add documents', () => {
  it('needs a sign-in, and a token that is a person', async () => {
    const h = harness()
    expect((await h.call(startBody, '')).status).toBe(401); expect((await h.call(startBody, 'nonsense')).status).toBe(401)
  })
  it.each(['start', 'add', 'finish'])('refuses a manager and an admin who has been switched off on %s, saying so plainly', async (action) => {
    const h = harness()
    for (const t of ['tok-mgr', 'tok-gone']) {
      const r = await h.call({ ...startBody, action, doc_id: 1, chunks: [sec(0)] }, t)
      expect(r.status).toBe(403); expect(r.json).toEqual({ error: 'Only an admin can add documents' })
    }
    expect(h.tables.ai_docs).toEqual([]); expect(h.tables.ai_chunks).toEqual([])
  })
  it('only takes a POST', async () => {
    const h = harness()
    expect((await handleIngest(new Request('http://x/ai-ingest', { method: 'GET' }), h.deps)).status).toBe(405)
  })
})

describe('the three steps', () => {
  it('start hides the document, add stores sections with the right roles, finish makes it ready and current', async () => {
    const h = harness()
    const s = await h.call(startBody)
    expect(s.status).toBe(200); expect(s.json).toMatchObject({ batch: MAX_BATCH, model: 'gte-small' })
    const id = s.json.doc_id as number
    expect(h.tables.ai_docs[0]).toMatchObject({ kind: 'manual', title: 'Opening the store', version: '2', roles: ['store'], superseded: true, ready: false, embed_model: 'gte-small' })
    expect((await h.call({ action: 'add', doc_id: id, chunks: [sec(0), sec(1)] })).json).toEqual({ added: 2 })
    expect((await h.call({ action: 'add', doc_id: id, chunks: [sec(2)] })).json).toEqual({ added: 1 })
    expect(h.tables.ai_chunks).toHaveLength(3); expect(h.tables.ai_chunks.every((c) => c.roles.join() === 'store' && c.embedding.startsWith('['))).toBe(true)
    expect(h.tables.ai_docs[0]).toMatchObject({ superseded: true, ready: false }) // still hidden until the end
    expect((await h.call({ action: 'finish', doc_id: id, sections: 3 })).json).toEqual({ chunks: 3 })
    expect(h.tables.ai_docs[0]).toMatchObject({ superseded: false, ready: true })
  })
  it('a new version retires the earlier one, but only when it finishes', async () => {
    const h = harness()
    const v1 = (await h.call({ ...startBody, version: '1', sections: 1 })).json.doc_id as number
    await h.call({ action: 'add', doc_id: v1, chunks: [sec(0)] }); await h.call({ action: 'finish', doc_id: v1, sections: 1 })
    const v2 = (await h.call({ ...startBody, version: '2', sections: 2 })).json.doc_id as number
    await h.call({ action: 'add', doc_id: v2, chunks: [sec(0)] })
    expect(h.tables.ai_docs.find((d) => d.id === v1)).toMatchObject({ superseded: false }) // v2 is not finished: v1 is still the one in use
    await h.call({ action: 'add', doc_id: v2, chunks: [sec(1)] }); await h.call({ action: 'finish', doc_id: v2, sections: 2 })
    expect(h.tables.ai_docs.find((d) => d.id === v1)).toMatchObject({ superseded: true }); expect(h.tables.ai_docs.find((d) => d.id === v2)).toMatchObject({ superseded: false })
  })
  it('finish refuses when a section did not arrive, and nothing becomes searchable', async () => {
    const h = harness()
    const id = (await h.call(startBody)).json.doc_id as number
    await h.call({ action: 'add', doc_id: id, chunks: [sec(0), sec(2)] })
    const r = await h.call({ action: 'finish', doc_id: id, sections: 3 })
    expect(r.status).toBe(409); expect(r.json.error).toMatch(/Section 2 of 3 did not arrive/)
    expect(h.tables.ai_docs[0]).toMatchObject({ superseded: true, ready: false })
  })
  it('sending the same batch again (a retry) replaces it instead of failing or doubling it', async () => {
    const h = harness()
    const id = (await h.call({ ...startBody, sections: 1 })).json.doc_id as number
    await h.call({ action: 'add', doc_id: id, chunks: [sec(0)] }); await h.call({ action: 'add', doc_id: id, chunks: [{ ...sec(0), body: 'Corrected text.' }] })
    expect(h.tables.ai_chunks).toHaveLength(1); expect(h.tables.ai_chunks[0].body).toBe('Corrected text.')
  })
  it('a finished document cannot be added to or finished again', async () => {
    const h = harness()
    const id = (await h.call({ ...startBody, sections: 1 })).json.doc_id as number
    await h.call({ action: 'add', doc_id: id, chunks: [sec(0)] }); await h.call({ action: 'finish', doc_id: id, sections: 1 })
    expect((await h.call({ action: 'add', doc_id: id, chunks: [sec(1)] })).status).toBe(409)
    expect((await h.call({ action: 'finish', doc_id: id, sections: 1 })).status).toBe(409)
  })
})

describe('starting', () => {
  it('a version that is already there is a clear conflict, and the finished document is untouched', async () => {
    const h = harness()
    const id = (await h.call({ ...startBody, sections: 1 })).json.doc_id as number
    await h.call({ action: 'add', doc_id: id, chunks: [sec(0)] }); await h.call({ action: 'finish', doc_id: id, sections: 1 })
    const r = await h.call({ ...startBody, sections: 1 })
    expect(r.status).toBe(409); expect(r.json.error).toMatch(/new version number/); expect(h.tables.ai_docs).toHaveLength(1)
  })
  it('an earlier attempt at the same version that never finished is cleared away so the upload can be tried again', async () => {
    const h = harness()
    await h.call(startBody)
    const again = await h.call(startBody)
    expect(again.status).toBe(200); expect(h.tables.ai_docs).toHaveLength(1)
  })
  it.each([
    ['an unknown kind', { kind: 'secret' }, 400], ['no title', { title: '  ' }, 400], ['a title over 200 characters', { title: 'x'.repeat(201) }, 400], ['a role that does not exist', { roles: ['superuser'] }, 400],
    ['no sections', { sections: 0 }, 400], ['sections that are not a number', { sections: '3' }, 400], ['a version that is too long', { version: 'v'.repeat(41) }, 400], ['too many sections', { sections: MAX_CHUNKS + 1 }, 413],
  ])('refuses %s and makes nothing', async (_n, over, status) => {
    const h = harness()
    expect((await h.call({ ...startBody, ...over })).status).toBe(status); expect(h.tables.ai_docs).toEqual([])
  })
  it('says plainly when there is no embedding model, and makes nothing', async () => {
    const h = harness(world(), { embedFor: () => null })
    expect((await h.call(startBody)).status).toBe(503); expect(h.tables.ai_docs).toEqual([])
  })
})

describe('adding sections', () => {
  it.each([
    ['more than one batch', () => ({ chunks: Array.from({ length: MAX_BATCH + 1 }, (_, i) => sec(i)) }), 413],
    ['an empty batch', () => ({ chunks: [] }), 400], ['a section with no text', () => ({ chunks: [{ ord: 0, heading: 'h', body: '  ' }] }), 400],
    ['a section that is too long', () => ({ chunks: [{ ord: 0, heading: 'h', body: 'a'.repeat(MAX_BODY + 1) }] }), 400], ['a heading that is too long', () => ({ chunks: [{ ord: 0, heading: 'h'.repeat(301), body: 'x' }] }), 400],
    ['a negative section number', () => ({ chunks: [{ ord: -1, heading: 'h', body: 'x' }] }), 400], ['a section number beyond the limit', () => ({ chunks: [{ ord: MAX_CHUNKS, heading: 'h', body: 'x' }] }), 400],
  ])('refuses %s', async (_n, mk, status) => {
    const h = harness()
    const id = (await h.call(startBody)).json.doc_id as number
    expect((await h.call({ action: 'add', doc_id: id, ...mk() })).status).toBe(status); expect(h.tables.ai_chunks).toEqual([])
  })
  it('refuses a document that is not there, or an id that is not a number', async () => {
    const h = harness()
    expect((await h.call({ action: 'add', doc_id: 999, chunks: [sec(0)] })).status).toBe(404)
    expect((await h.call({ action: 'add', doc_id: '1; drop table ai_docs', chunks: [sec(0)] })).status).toBe(400)
    expect(h.tables.ai_docs).toEqual([])
  })
})

describe('when something fails', () => {
  it('a database failure gives a plain message and never the reason', async () => {
    const h = harness(world(), {}, { table: 'ai_docs', op: 'insert' })
    const r = await h.call(startBody)
    const text = JSON.stringify(r.json)
    expect(r.status).toBe(500); expect(text).not.toMatch(/10\.0\.0\.5|hunter2|connection/); expect(text).toMatch(/Nothing is searchable/)
  })
  it('text that is not JSON, an unknown action and an oversized request are refused', async () => {
    const h = harness()
    expect((await h.call('not json')).status).toBe(400); expect((await h.call({ action: 'explode' })).status).toBe(400)
    expect((await h.call(JSON.stringify({ action: 'add', doc_id: 1, chunks: [{ ord: 0, heading: '', body: 'a'.repeat(70_000) }] }))).status).toBe(413)
  })
})

describe('the model that makes the numbers', () => {
  const runtime = (dims = 384) => ({ ai: { Session: class { async run() { return Array.from({ length: dims }, (_, i) => (i === 0 ? 1 : 0)) } } } })
  it('Supabase embeddings are padded with zeros to the table size, so the similarity is unchanged', async () => {
    const e = supabaseEmbed([supa], runtime())!
    const v = await e('hello')
    expect(v).toHaveLength(EMBED_DIMS); expect(v[0]).toBe(1); expect(v.slice(384).every((x) => x === 0)).toBe(true)
    expect(e.minSimilarity).toBe(SUPABASE_MIN_SIMILARITY); expect(e.model).toBe('gte-small')
  })
  it('the match bar sits between the measured scores: right passages 0.876 and up, unrelated questions 0.807 and under', () => {
    expect(SUPABASE_MIN_SIMILARITY).toBeGreaterThan(0.807); expect(SUPABASE_MIN_SIMILARITY).toBeLessThan(0.876)
  })
  it('refuses a vector of the wrong size or with bad numbers', async () => {
    await expect(supabaseEmbed([supa], runtime(900))!('x')).rejects.toThrow(/size/)
    const bad = { ai: { Session: class { async run() { return [NaN, 1] } } } }
    await expect(supabaseEmbed([supa], bad)!('x')).rejects.toThrow(/size/)
  })
  it('is not available outside Supabase, or with no active model row', () => {
    expect(supabaseEmbed([supa], undefined)).toBeNull()
    expect(supabaseEmbed([{ ...supa, status: 'draft' } as ModelRow], runtime())).toBeNull()
  })
  it('the local model wins where there is one (development); the cloud uses Supabase own', () => {
    const fetchStub = (async () => new Response('{}')) as unknown as typeof fetch
    expect(embedFor([ollama, supa], 'http://localhost:11434', fetchStub)!.model).toBe('nomic-embed-text')
    const g = globalThis as { Supabase?: unknown }
    const before = g.Supabase
    g.Supabase = runtime()
    try { expect(embedFor([ollama, supa], undefined)!.model).toBe('gte-small') } finally { g.Supabase = before }
  })
})
