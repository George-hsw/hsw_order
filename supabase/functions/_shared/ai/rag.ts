// Ops assistant: manuals and update notes. Chunking, embedding, loading, and the two read-only search tools.
// Search runs as the caller (ai_match_chunks_hybrid is security invoker), so a document limited to certain roles is never returned to anyone else.
import { ollamaBase } from './providers.ts'
import type { Tool } from './orchestrator.ts'
import type { Db } from './tools.ts'
import type { ModelRow, ToolResult } from './types.ts'

export const EMBED_DIMS = 768
/** Passages less similar than this (cosine, nomic-embed-text) are treated as "not in the manuals", unless the keyword search also found them. Measured on the
 *  Ops retrieval set (ai/golden/ops-retrieval.json): right answers scored 0.69 to 0.89, unrelated questions 0.40 to 0.53. Re-measure on the real manuals. */
export const MIN_SIMILARITY = 0.6

export type Embed = (text: string) => Promise<number[]>

/** Embeds with the model the `embed` alias points at (Ollama in the free phase). The model id comes from the ai_models row, not code. */
export function ollamaEmbed(baseUrl: string, models: ModelRow[], f: typeof fetch = fetch): Embed | null {
  const row = models.filter((m) => m.alias === 'embed' && m.provider === 'ollama' && m.status === 'active').sort((a, b) => a.fallback_rank - b.fallback_rank)[0]
  if (!row) return null
  return async (text) => {
    const r = await f(`${ollamaBase(baseUrl)}/api/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: row.model_id, prompt: text }), signal: AbortSignal.timeout(20_000) })
    if (!r.ok) throw new Error(`embedding ${r.status}`)
    const v = ((await r.json()) as { embedding?: number[] }).embedding
    if (!Array.isArray(v) || v.length !== EMBED_DIMS) throw new Error('unexpected embedding size')
    return v
  }
}
const vec = (v: number[]) => `[${v.join(',')}]`

// ---------- chunking ----------
export interface Chunk { ord: number; heading: string; body: string }

/** Splits Markdown at headings, then at paragraphs so no piece is longer than `max`. Each chunk keeps its heading path for citing. */
export function chunkMarkdown(md: string, max = 900): Chunk[] {
  const out: Chunk[] = []
  const path: string[] = []
  let buf: string[] = []
  const flush = () => {
    const text = buf.join('\n').trim(); buf = []
    if (!text) return
    const heading = path.filter(Boolean).join(' > ')
    let cur = ''
    for (const para of text.split(/\n{2,}/)) {
      if (cur && cur.length + para.length + 2 > max) { out.push({ ord: out.length, heading, body: cur.trim() }); cur = '' }
      if (para.length > max) { // one huge paragraph: cut on sentence ends
        for (const s of para.match(/[^.!?\n]+[.!?]*\s*/g) ?? [para]) { if (cur && cur.length + s.length > max) { out.push({ ord: out.length, heading, body: cur.trim() }); cur = '' } cur += s }
      } else cur += (cur ? '\n\n' : '') + para
    }
    if (cur.trim()) out.push({ ord: out.length, heading, body: cur.trim() })
  }
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^(#{1,4})\s+(.+?)\s*$/)
    if (h) { flush(); path.length = h[1].length - 1; path[h[1].length - 1] = h[2] } else buf.push(line)
  }
  flush()
  return out
}

// ---------- loading (admin) ----------
export interface DocInput { kind: 'manual' | 'update'; title: string; version: string; roles?: string[]; markdown: string; publishedAt?: string }

/** Loads one document version: older versions of the same title are marked superseded only after the new one is safely in. */
export async function ingestDoc(db: Db, embed: Embed, d: DocInput): Promise<{ docId: number; chunks: number }> {
  const chunks = chunkMarkdown(d.markdown)
  if (chunks.length === 0) throw new Error('document is empty')
  const embedded = []
  for (const c of chunks) embedded.push({ ...c, embedding: vec(await embed(`${c.heading}\n${c.body}`)) }) // embed first: a failure leaves nothing half loaded
  const doc = await db.from('ai_docs').insert({ kind: d.kind, title: d.title, version: d.version, roles: d.roles ?? [], ...(d.publishedAt ? { published_at: d.publishedAt } : {}) }).select('id').single()
  if (doc.error) throw new Error(doc.error.message)
  const docId = doc.data.id as number
  const ins = await db.from('ai_chunks').insert(embedded.map((c) => ({ doc_id: docId, ord: c.ord, heading: c.heading, body: c.body, roles: d.roles ?? [], embedding: c.embedding })))
  if (ins.error) { await db.from('ai_docs').delete().eq('id', docId); throw new Error(ins.error.message) }
  await db.from('ai_docs').update({ superseded: true }).eq('kind', d.kind).eq('title', d.title).neq('id', docId)
  return { docId, chunks: chunks.length }
}

// ---------- tools ----------
interface Match { doc_title: string; version: string; kind: string; published_at: string; heading: string; body: string; similarity: number; keyword_hit?: boolean }

export function ragTools(db: Db, embed: Embed, now: () => string = () => new Date().toISOString()): Record<string, Tool> {
  const make = (name: 'latest_manual' | 'latest_update', kind: 'manual' | 'update', what: string): Tool => ({
    // n numbers the passages so the answer can cite [1], [2]. The model sees the passage text and where it came from, nothing else.
    def: { name, params: { query: { type: 'string', required: true } }, rowCap: 5, modelFields: ['n', 'doc_title', 'version', 'heading', 'body'], modelRows: 5 },
    spec: { name, description: `Search the current ${what}. Returns the closest passages with their document, version and section. Cite them as [n].`, parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    freshness: 'default',
    whenEmpty: kind === 'manual' ? 'I could not find that in the store manuals, so I will not guess. Try different words, or ask your area manager.' : 'I could not find any update notes about that.',
    run: async (a): Promise<ToolResult> => {
      const q = String(a.query ?? '').slice(0, 500)
      // Vector search plus keyword search, merged in the database (codes and exact names are found by the keyword half).
      const res = await db.rpc('ai_match_chunks_hybrid', { q: vec(await embed(q)), q_text: q, n: 5, p_kind: kind })
      if (res.error) throw new Error(res.error.message)
      const rows = (res.data as Match[]).filter((m) => m.similarity >= MIN_SIMILARITY || m.keyword_hit === true).map((m, i) => ({ n: i + 1, doc_title: m.doc_title, version: m.version, heading: m.heading, body: m.body, published_at: m.published_at, similarity: Math.round(m.similarity * 100) / 100 }))
      // The index is read live, so it is as of now; the version and publish date travel with each passage.
      return { rows, as_of: now(), row_count: rows.length }
    },
  })
  return { latest_manual: make('latest_manual', 'manual', 'store manuals and procedures'), latest_update: make('latest_update', 'update', 'update notes and announcements') }
}
