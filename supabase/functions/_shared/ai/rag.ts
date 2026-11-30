// Ops assistant: manuals and update notes. Chunking, embedding, loading, and the two read-only search tools.
// Search runs as the caller (ai_match_chunks_hybrid is security invoker), so a document limited to certain roles is never returned to anyone else.
import { chunkMarkdown } from './chunk.ts'
import { ollamaBase } from './providers.ts'
import type { Tool } from './orchestrator.ts'
import type { Db } from './tools.ts'
import type { ModelRow, ToolResult } from './types.ts'
import type { Rephrase, Rerank } from './rerank.ts'

export const EMBED_DIMS = 768
/** Passages less similar than this (cosine, nomic-embed-text) are treated as "not in the manuals", unless the keyword search also found them. Measured on the
 *  Ops retrieval set (ai/golden/ops-retrieval.json): right answers scored 0.69 to 0.89, unrelated questions 0.40 to 0.53. Re-measure on the real manuals. */
export const MIN_SIMILARITY = 0.6

/** minSimilarity: how similar a passage must be to count as a match. It depends on the model, so it travels with the function. model: which model made the numbers. */
export type Embed = ((text: string) => Promise<number[]>) & { minSimilarity?: number; model?: string }

/** Embeds with the model the `embed` alias points at (Ollama in the free phase). The model id comes from the ai_models row, not code. */
export function ollamaEmbed(baseUrl: string, models: ModelRow[], f: typeof fetch = fetch): Embed | null {
  const row = models.filter((m) => m.alias === 'embed' && m.provider === 'ollama' && m.status === 'active').sort((a, b) => a.fallback_rank - b.fallback_rank)[0]
  if (!row) return null
  const fn: Embed = async (text) => {
    const r = await f(`${ollamaBase(baseUrl)}/api/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: row.model_id, prompt: text }), signal: AbortSignal.timeout(20_000) })
    if (!r.ok) throw new Error(`embedding ${r.status}`)
    const v = ((await r.json()) as { embedding?: number[] }).embedding
    if (!Array.isArray(v) || v.length !== EMBED_DIMS) throw new Error('unexpected embedding size')
    return v
  }
  fn.model = row.model_id
  return fn
}

/** gte-small scores run higher than nomic's. Measured on the pilot with the synthetic documents in ai/tests/docs and 12 questions (ai/RUNBOOK.md): the right passage scored 0.876 to 0.945 and was
 *  ranked first every time; questions the documents do not cover scored 0.745 to 0.807 at best. 0.84 sits between the two. A small, synthetic sample: measure again on the real procedures. */
export const SUPABASE_MIN_SIMILARITY = 0.84

/**
 * The embedding model built into Supabase's own edge runtime (gte-small, 384 numbers): free, and the text never leaves Supabase. Its vectors are padded with zeros to the
 * table's 768: a zero changes neither a dot product nor a length, so the cosine similarity is exactly what the 384 real numbers give. `runtime` is the `Supabase` global.
 */
export function supabaseEmbed(models: ModelRow[], runtime: unknown = (globalThis as { Supabase?: unknown }).Supabase): Embed | null {
  const row = models.filter((m) => m.alias === 'embed' && m.provider === 'supabase' && m.status === 'active').sort((a, b) => a.fallback_rank - b.fallback_rank)[0]
  const ai = (runtime as { ai?: { Session: new (model: string) => { run(text: string, opts: Record<string, unknown>): Promise<ArrayLike<number>> } } } | undefined)?.ai
  if (!row || !ai) return null
  const session = new ai.Session(row.model_id)
  const fn: Embed = async (text) => {
    const v = Array.from(await session.run(text.slice(0, 4000), { mean_pool: true, normalize: true }))
    if (v.length === 0 || v.length > EMBED_DIMS || v.some((x) => !Number.isFinite(x))) throw new Error('unexpected embedding size')
    return v.length === EMBED_DIMS ? v : [...v, ...Array<number>(EMBED_DIMS - v.length).fill(0)]
  }
  fn.minSimilarity = SUPABASE_MIN_SIMILARITY; fn.model = row.model_id
  return fn
}

/** Which embedding model to use: the local Ollama one when this build has one (development), otherwise Supabase's own. null: none, so the manuals cannot be searched. */
export function embedFor(models: ModelRow[], ollamaUrl: string | undefined, f: typeof fetch = fetch): Embed | null {
  return (ollamaUrl ? ollamaEmbed(ollamaUrl, models, f) : null) ?? supabaseEmbed(models)
}
export const vec = (v: number[]) => `[${v.join(',')}]`
/** What a passage is embedded as: its document and section go with it, so a passage that never names its subject can still be found by it. */
export const contextual = (title: string, c: { heading: string; body: string }) => `${title}\n${c.heading}\n${c.body}`

// ---------- chunking ----------
// (lives in chunk.ts so the admin screen can use it too)
export { chunkMarkdown } from './chunk.ts'
export type { Chunk } from './chunk.ts'

// ---------- loading (admin) ----------
export interface DocInput { kind: 'manual' | 'update'; title: string; version: string; roles?: string[]; markdown: string; publishedAt?: string; embedModel?: string }

/** Loads one document version: older versions of the same title are marked superseded only after the new one is safely in. */
export async function ingestDoc(db: Db, embed: Embed, d: DocInput): Promise<{ docId: number; chunks: number }> {
  const chunks = chunkMarkdown(d.markdown)
  if (chunks.length === 0) throw new Error('document is empty')
  const embedded = []
  for (const c of chunks) embedded.push({ ...c, embedding: vec(await embed(contextual(d.title, c))) }) // embed first: a failure leaves nothing half loaded
  const doc = await db.from('ai_docs').insert({ kind: d.kind, title: d.title, version: d.version, roles: d.roles ?? [], embed_model: d.embedModel ?? '', ...(d.publishedAt ? { published_at: d.publishedAt } : {}) }).select('id').single()
  if (doc.error) throw new Error(doc.error.message)
  const docId = doc.data.id as number
  const ins = await db.from('ai_chunks').insert(embedded.map((c) => ({ doc_id: docId, ord: c.ord, heading: c.heading, body: c.body, roles: d.roles ?? [], embedding: c.embedding })))
  if (ins.error) { await db.from('ai_docs').delete().eq('id', docId); throw new Error(ins.error.message) }
  await db.from('ai_docs').update({ superseded: true }).eq('kind', d.kind).eq('title', d.title).neq('id', docId)
  return { docId, chunks: chunks.length }
}

// ---------- tools ----------
interface Match { doc_title: string; version: string; kind: string; published_at: string; heading: string; body: string; similarity: number; keyword_hit?: boolean }

export function ragTools(db: Db, embed: Embed, now: () => string = () => new Date().toISOString(), rerank?: Rerank, rephrase?: Rephrase): Record<string, Tool> {
  const make = (name: 'latest_manual' | 'latest_update', kind: 'manual' | 'update', what: string): Tool => ({
    // n numbers the passages so the answer can cite [1], [2]. The model sees the passage text and where it came from, nothing else.
    def: { name, params: { query: { type: 'string', required: true } }, rowCap: 5, modelFields: ['n', 'doc_title', 'version', 'heading', 'body'], modelRows: 5 },
    spec: { name, description: `Search the current ${what}. Returns the closest passages with their document, version and section. Cite them as [n].`, parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    freshness: 'default',
    whole: 'none',
    whenEmpty: kind === 'manual' ? 'I could not find that in the store manuals, so I will not guess. Try different words, or ask your area manager.' : 'I could not find any update notes about that.',
    run: async (a): Promise<ToolResult> => {
      const q = String(a.query ?? '').slice(0, 500)
      const bar = embed.minSimilarity ?? MIN_SIMILARITY
      // Vector search plus keyword search, merged in the database (codes and exact names are found by the keyword half).
      const search = async (words: string): Promise<Match[]> => {
        const res = await db.rpc('ai_match_chunks_hybrid', { q: vec(await embed(words)), q_text: words, n: rerank ? 20 : 5, p_kind: kind })
        if (res.error) throw new Error(res.error.message)
        return (res.data as Match[]).filter((m) => m.similarity >= bar || m.keyword_hit === true) // the bar is applied first: nothing later lets a weak passage in
      }
      let found = await search(q)
      if (!found.length && rephrase) { // once more in other words, held to the same bar
        const other = await rephrase(q).catch(() => '')
        if (other) found = await search(other)
      }
      const order = rerank && found.length > 1 ? await rerank(q, found).catch(() => []) : []
      const best = [...order.map((i) => found[i]), ...found.filter((_, i) => !order.includes(i))].slice(0, 5)
      const rows = best.map((m, i) => ({ n: i + 1, doc_title: m.doc_title, version: m.version, heading: m.heading, body: m.body, published_at: m.published_at, similarity: Math.round(m.similarity * 100) / 100 }))
      // The index is read live, so it is as of now; the version and publish date travel with each passage.
      return { rows, as_of: now(), row_count: rows.length }
    },
  })
  return { latest_manual: make('latest_manual', 'manual', 'store manuals and procedures'), latest_update: make('latest_update', 'update', 'update notes and announcements') }
}
