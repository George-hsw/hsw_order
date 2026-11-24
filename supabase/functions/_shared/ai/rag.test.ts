import { describe, expect, it } from 'vitest'
import { checkOutput } from './guards'
import { EMBED_DIMS, MIN_SIMILARITY, chunkMarkdown, ingestDoc, ollamaEmbed, ragTools } from './rag'
import type { Db } from './tools'
import type { ModelRow, Session } from './types'

const S: Session = { userId: 'u', email: 'a@b.c', roles: ['store'], storeIds: ['A'], storeId: 'A', admin: false }
const zero = () => Array.from({ length: EMBED_DIMS }, () => 0)

describe('chunkMarkdown', () => {
  it('splits at headings, keeps the heading path, and numbers chunks', () => {
    const c = chunkMarkdown('# Opening\nIntro line.\n\n## Alarm\nDisarm with the code.\n\n## Tills\nCount the float.\n\n# Closing\nLock up.')
    expect(c.map((x) => x.heading)).toEqual(['Opening', 'Opening > Alarm', 'Opening > Tills', 'Closing'])
    expect(c.map((x) => x.ord)).toEqual([0, 1, 2, 3])
  })
  it('never makes a piece longer than the limit, even for one huge paragraph', () => {
    const c = chunkMarkdown('# A\n' + 'Sentence number one is here. '.repeat(100), 200)
    expect(c.length).toBeGreaterThan(5)
    expect(c.every((x) => x.body.length <= 230)).toBe(true)
  })
  it('ignores empty sections', () => { expect(chunkMarkdown('# A\n\n# B\ntext')).toHaveLength(1) })
})

describe('ollamaEmbed', () => {
  const row = (over: Partial<ModelRow> = {}): ModelRow => ({ alias: 'embed', fallback_rank: 1, provider: 'ollama', model_id: 'nomic-embed-text', data_class: 'synthetic', supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', ...over })
  it('uses the model the embed row names, and checks the size', async () => {
    let body = ''
    const f = (async (_u: unknown, i: RequestInit) => { body = String(i.body); return new Response(JSON.stringify({ embedding: zero() })) }) as typeof fetch
    expect((await ollamaEmbed('http://o/', [row({ model_id: 'other-embed' })], f)!('hi')).length).toBe(EMBED_DIMS)
    expect(JSON.parse(body).model).toBe('other-embed')
    const bad = (async () => new Response(JSON.stringify({ embedding: [1, 2] }))) as typeof fetch
    await expect(ollamaEmbed('http://o', [row()], bad)!('hi')).rejects.toThrow('size')
  })
  it('is null when no active embed row exists', () => { expect(ollamaEmbed('http://o', [row({ status: 'draft' })])).toBeNull() })
})

describe('search tools', () => {
  const matches = [
    { doc_title: 'Opening', version: '2', kind: 'manual', published_at: 'x', heading: 'Alarm', body: 'Disarm within 30 seconds.', similarity: 0.8 },
    { doc_title: 'Opening', version: '2', kind: 'manual', published_at: 'x', heading: 'Tills', body: 'Count the float.', similarity: 0.2 },
  ]
  const mk = (data: unknown = matches, error: { message: string } | null = null) => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    const db = { from: () => { throw new Error('no table access') }, rpc: (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return Promise.resolve({ data, error }) } } as unknown as Db
    return { db, calls }
  }
  it('drops weak matches, numbers the rest for citing, and searches only the right kind', async () => {
    const { db, calls } = mk()
    const t = ragTools(db, async () => zero(), () => '2026-01-01T00:00:00Z')
    const r = await t.latest_manual.run({ query: 'open the store', store_id: 'A', limit: 5 }, S)
    expect(r.rows).toHaveLength(1)
    expect((r.rows[0] as { n: number }).n).toBe(1)
    expect(r.as_of).toBe('2026-01-01T00:00:00Z')
    expect(calls[0].fn).toBe('ai_match_chunks_hybrid'); expect(calls[0].args.q_text).toBe('open the store')
    expect(calls[0].args.p_kind).toBe('manual')
    expect(String(calls[0].args.q).startsWith('[0,0')).toBe(true)
    expect(MIN_SIMILARITY).toBeGreaterThan(0.2)
    await t.latest_update.run({ query: 'news', store_id: 'A', limit: 5 }, S)
    expect(calls[1].args.p_kind).toBe('update')
  })
  it('only the allowlisted fields go to the model (no similarity or dates), and a database error surfaces', async () => {
    const t = ragTools(mk().db, async () => zero())
    expect(t.latest_manual.def.modelFields).toEqual(['n', 'doc_title', 'version', 'heading', 'body'])
    await expect(ragTools(mk(null, { message: 'boom' }).db, async () => zero()).latest_manual.run({ query: 'x', store_id: 'A', limit: 5 }, S)).rejects.toThrow('boom')
  })
})

describe('ingestDoc', () => {
  function fakeDb(failChunks = false) {
    const log: string[] = []
    const chain = (name: string) => {
      const b: Record<string, unknown> = {}
      b.insert = () => { log.push(`insert ${name}`); return b }
      b.select = () => b
      b.single = () => Promise.resolve({ data: { id: 7 }, error: null })
      b.update = () => { log.push(`update ${name}`); return b }
      b.delete = () => { log.push(`delete ${name}`); return b }
      b.eq = () => b
      b.neq = () => b
      b.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: name === 'ai_chunks' && failChunks && log.includes('insert ai_chunks') ? { message: 'chunk fail' } : null }).then(res)
      return b
    }
    return { db: { from: chain, rpc: () => Promise.resolve({ data: null, error: null }) } as unknown as Db, log }
  }
  it('loads, then supersedes older versions only after the new one is in', async () => {
    const { db, log } = fakeDb()
    expect(await ingestDoc(db, async () => zero(), { kind: 'manual', title: 'Opening', version: '2', markdown: '# A\ntext' })).toEqual({ docId: 7, chunks: 1 })
    expect(log).toEqual(['insert ai_docs', 'insert ai_chunks', 'update ai_docs'])
  })
  it('removes a half-loaded document and leaves older versions current when chunks fail', async () => {
    const { db, log } = fakeDb(true)
    await expect(ingestDoc(db, async () => zero(), { kind: 'manual', title: 'Opening', version: '2', markdown: '# A\ntext' })).rejects.toThrow('chunk fail')
    expect(log).toContain('delete ai_docs')
    expect(log).not.toContain('update ai_docs')
  })
  it('does not touch the database when embedding fails or the document is empty', async () => {
    const { db, log } = fakeDb()
    await expect(ingestDoc(db, async () => { throw new Error('embed down') }, { kind: 'manual', title: 'T', version: '1', markdown: '# A\ntext' })).rejects.toThrow('embed down')
    await expect(ingestDoc(db, async () => zero(), { kind: 'manual', title: 'T', version: '1', markdown: '   ' })).rejects.toThrow('empty')
    expect(log).toEqual([])
  })
})

describe('citation guard for the Ops agent', () => {
  const shown = [{ rows: [{ n: 1, body: 'Disarm within 30 seconds.' }, { n: 2, body: 'Count the float.' }], as_of: 'x', row_count: 2 }]
  const ctx = (citations?: number) => ({ results: shown, question: 'open the store?', otherStores: [], session: S, citations })
  it('requires a citation, and only to passages that were shown', () => {
    expect(checkOutput('Disarm the alarm within 30 seconds [1].', ctx(2)).ok).toBe(true)
    expect(checkOutput('Disarm the alarm within 30 seconds.', ctx(2)).ok).toBe(false)
    expect(checkOutput('Disarm the alarm [3].', ctx(2)).ok).toBe(false)
    expect(checkOutput('Disarm the alarm [0].', ctx(2)).ok).toBe(false)
  })
  it('still holds figures to the passages, and other agents are unaffected', () => {
    expect(checkOutput('Disarm within 45 seconds [1].', ctx(2)).ok).toBe(false)
    expect(checkOutput('Disarm within 30 seconds.', ctx()).ok).toBe(true)
  })
})
