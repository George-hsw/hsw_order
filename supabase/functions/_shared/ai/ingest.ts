// Admin upload of procedures, manuals and update notes into the searchable library, in three steps so no single request has to embed a whole manual
// (the cloud function has a compute limit per request):
//   start   makes the document, hidden (not ready) and not current, and says how many sections to expect
//   add     embeds and stores up to MAX_BATCH sections
//   finish  checks every section is in, then makes the document ready and current, and retires the older version
// Everything runs as the signed-in admin: Row Level Security (ai_docs and ai_chunks are writable only by an admin) is the real lock; the checks here give clear
// answers and stop abuse early. A half-uploaded document is never searched.
import { contextual, embedFor, vec } from './rag.ts'
import type { Describe } from './context-line.ts'
import { modelDescribe } from './context-line.ts'
import { openrouterProvider } from './providers.ts'
import type { Embed } from './rag.ts'
import type { Db } from './tools.ts'
import type { ModelRow } from './types.ts'

export const MAX_CHUNKS = 400
export const MAX_BATCH = 5
export const MAX_BODY = 4000
const ROLES = ['store', 'manager', 'area', 'ops', 'admin']
const KINDS = ['manual', 'update']
const MAX_REQUEST = 60_000

export interface IngestDeps {
  getUser: (token: string) => Promise<{ id: string; email: string } | null>
  dbFor: (token: string) => Db
  env: { ollamaUrl?: string; openrouterKey?: string; dataClass?: 'synthetic' | 'real' }
  fetchImpl?: typeof fetch
  /** Tests hand in their own; in production it is the model chosen from ai_models. */
  embedFor?: (models: ModelRow[]) => Embed | null
  describe?: Describe
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

export async function handleIngest(req: Request, d: IngestDeps): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' })
  if (Number(req.headers.get('content-length') ?? 0) > MAX_REQUEST) return reply(413, { error: 'That request is too large' })
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
  const user = token ? await d.getUser(token) : null
  if (!user) return reply(401, { error: 'Not signed in' })
  const db = d.dbFor(token)

  // Only an active admin. (The database refuses anyone else's writes as well.)
  const person = await db.from('app_users').select('is_admin,active').eq('user_id', user.id).limit(1)
  const p = (person.data ?? [])[0] as { is_admin?: boolean; active?: boolean } | undefined
  const owner = (await db.rpc('is_owner')).data === true // the main admin needs no tick on their own record
  if (!owner && (!p || p.is_admin !== true || p.active !== true)) return reply(403, { error: 'Only an admin can add documents' })

  const raw = await req.text()
  if (raw.length > MAX_REQUEST) return reply(413, { error: 'That request is too large' })
  let body: Record<string, unknown>
  try { body = JSON.parse(raw) as Record<string, unknown> } catch { return reply(400, { error: 'Bad request' }) }

  try {
    if (body.action === 'start') return await start(db, body, d)
    if (body.action === 'add') return await add(db, body, d)
    if (body.action === 'finish') return await finish(db, body)
    return reply(400, { error: 'Bad request' })
  } catch (e) {
    console.error('[ai-ingest]', e instanceof Error ? e.message : e) // the reason stays in the logs; the person gets a plain message
    return reply(500, { error: 'The document could not be added. Nothing is searchable until every section is in.' })
  }
}

const modelRows = async (db: Db): Promise<ModelRow[]> => ((await db.from('ai_models').select('*')).data ?? []) as ModelRow[]
async function models(db: Db, d: IngestDeps, rows?: ModelRow[]): Promise<Embed | null> {
  rows ??= await modelRows(db)
  return (d.embedFor ?? ((m: ModelRow[]) => embedFor(m, d.env.ollamaUrl, d.fetchImpl)))(rows)
}

async function start(db: Db, body: Record<string, unknown>, d: IngestDeps): Promise<Response> {
  const kind = typeof body.kind === 'string' && KINDS.includes(body.kind) ? body.kind : null
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const version = typeof body.version === 'string' && body.version.trim() ? body.version.trim() : '1'
  const roles = Array.isArray(body.roles) ? [...new Set(body.roles.filter((r): r is string => typeof r === 'string'))] : []
  const sections = body.sections
  if (!kind) return reply(400, { error: 'Choose what kind of document it is' })
  if (title.length < 1 || title.length > 200) return reply(400, { error: 'Give it a title of up to 200 characters' })
  if (version.length > 40) return reply(400, { error: 'The version is too long' })
  if (roles.some((r) => !ROLES.includes(r))) return reply(400, { error: 'Unknown role' })
  if (!isId(sections)) return reply(400, { error: 'The document is empty' })
  if (sections > MAX_CHUNKS) return reply(413, { error: `That is ${sections} sections: split it into documents of up to ${MAX_CHUNKS}` })
  const embed = await models(db, d)
  if (!embed) return reply(503, { error: 'No embedding model is available, so documents cannot be searched yet' })

  // An earlier attempt at this same version that never finished is cleared away; a finished one is a conflict.
  const clash = (await db.from('ai_docs').select('id,ready').eq('kind', kind).eq('title', title).eq('version', version).limit(1)).data as { id: number; ready: boolean }[] | null
  if (clash?.[0]) {
    if (clash[0].ready) return reply(409, { error: 'That version of that document is already there. Use a new version number.' })
    await db.from('ai_docs').delete().eq('id', clash[0].id)
  }
  const made = await db.from('ai_docs').insert({ kind, title, version, roles, embed_model: embed.model ?? '', superseded: true, ready: false }).select('id').single()
  if (made.error) throw new Error(made.error.message)
  return reply(200, { doc_id: made.data.id, batch: MAX_BATCH, model: embed.model ?? '' })
}

async function add(db: Db, body: Record<string, unknown>, d: IngestDeps): Promise<Response> {
  const docId = body.doc_id
  const chunks = body.chunks
  if (!isId(docId) || !Array.isArray(chunks) || chunks.length < 1) return reply(400, { error: 'Bad request' })
  if (chunks.length > MAX_BATCH) return reply(413, { error: `Send up to ${MAX_BATCH} sections at a time` })
  const doc = ((await db.from('ai_docs').select('id,title,roles,ready').eq('id', docId).limit(1)).data as { id: number; title: string; roles: string[]; ready: boolean }[] | null)?.[0]
  if (!doc) return reply(404, { error: 'That document is not there' })
  if (doc.ready) return reply(409, { error: 'That document is already finished' })
  const rows: { ord: number; heading: string; body: string }[] = []
  for (const c of chunks) {
    const o = c as { ord?: unknown; heading?: unknown; body?: unknown }
    if (typeof o.ord !== 'number' || !Number.isSafeInteger(o.ord) || o.ord < 0 || o.ord >= MAX_CHUNKS) return reply(400, { error: 'Bad section number' })
    if (typeof o.body !== 'string' || !o.body.trim() || o.body.length > MAX_BODY) return reply(400, { error: `A section must have text and be under ${MAX_BODY} characters` })
    if (typeof o.heading !== 'string' || o.heading.length > 300) return reply(400, { error: 'A section heading is too long' })
    rows.push({ ord: o.ord, heading: o.heading, body: o.body.trim() })
  }
  const known = await modelRows(db)
  const embed = await models(db, d, known)
  if (!embed) return reply(503, { error: 'No embedding model is available' })
  const describe = d.describe ?? (d.env.openrouterKey ? modelDescribe({ models: known, providers: { openrouter: openrouterProvider(d.env.openrouterKey, d.fetchImpl) }, dataClass: d.env.dataClass ?? 'synthetic', timeoutMs: 20_000 }) : undefined)
  const lines = describe ? await describe(doc.title, rows).catch(() => [] as string[]) : []
  const embedded = []
  for (const [n, r] of rows.entries()) {
    const context = lines[n] ?? ''
    embedded.push({ doc_id: doc.id, ord: r.ord, heading: r.heading, body: r.body, context, roles: doc.roles, embedding: vec(await embed(contextual(doc.title, { heading: r.heading, body: context ? `${context}\n${r.body}` : r.body }))) })
  }
  // upsert on (doc_id, ord): sending the same batch again (a retry after a dropped connection) replaces it instead of failing
  const ins = await db.from('ai_chunks').upsert(embedded, { onConflict: 'doc_id,ord' })
  if (ins.error) throw new Error(ins.error.message)
  return reply(200, { added: embedded.length })
}

async function finish(db: Db, body: Record<string, unknown>): Promise<Response> {
  const docId = body.doc_id
  const sections = body.sections
  if (!isId(docId) || !isId(sections)) return reply(400, { error: 'Bad request' })
  const doc = ((await db.from('ai_docs').select('id,kind,title,ready').eq('id', docId).limit(1)).data as { id: number; kind: string; title: string; ready: boolean }[] | null)?.[0]
  if (!doc) return reply(404, { error: 'That document is not there' })
  if (doc.ready) return reply(409, { error: 'That document is already finished' })
  const have = (await db.from('ai_chunks').select('ord').eq('doc_id', doc.id).limit(MAX_CHUNKS + 1)).data as { ord: number }[] | null
  const got = new Set((have ?? []).map((r) => r.ord))
  for (let i = 0; i < sections; i++) if (!got.has(i)) return reply(409, { error: `Section ${i + 1} of ${sections} did not arrive. Nothing was made searchable: try again.` })
  if (got.size !== sections) return reply(409, { error: 'The sections do not match what was announced. Try again.' })
  // Ready and current only now; the version it replaces stops being used in the same moment it starts.
  const up = await db.from('ai_docs').update({ ready: true, superseded: false }).eq('id', doc.id)
  if (up.error) throw new Error(up.error.message)
  await db.from('ai_docs').update({ superseded: true }).eq('kind', doc.kind).eq('title', doc.title).neq('id', doc.id)
  return reply(200, { chunks: sections })
}
