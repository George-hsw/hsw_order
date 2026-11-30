// Test help only: puts a whole document into a scratch database in one go. The app loads documents through ingest.ts.
import { chunkMarkdown, contextual, vec } from './rag.ts'
import type { Embed } from './rag.ts'
import type { Db } from './tools.ts'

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
