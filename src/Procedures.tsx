import { docKind, readDocFile } from './lib/ai/readDoc'
import { useState, type ChangeEvent } from 'react'
import { useConfirm } from './Confirm'
import { useToast } from './Toast'
import Loading from './Loading'
import LoadError from './LoadError'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { chunkMarkdown } from '../supabase/functions/_shared/ai/chunk'

interface Doc { id: number; kind: 'manual' | 'update'; title: string; version: string; published_at: string; roles: string[]; superseded: boolean; ready: boolean; embed_model: string; ai_chunks: { count: number }[] }
const ROLE_WORD: Record<string, string> = { store: 'Store staff', manager: 'Store managers', area: 'Area managers', ops: 'Operations', admin: 'Admins' }
const KIND_WORD = { manual: 'Manual or procedure', update: 'Update or announcement' }
const MAX_CHARS = 200_000
const MAX_SECTIONS = 400
const when = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
const blank = { title: '', kind: 'manual' as Doc['kind'], version: '1', roles: [] as string[], text: '' }
const FN_URL = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''}/functions/v1/ai-ingest`

/**
 * Admin: the procedures, manuals and update notes George searches to answer "how do we..." questions. Each upload is cut at its headings into passages, which
 * are stored in the database with their meaning as numbers (pgvector) so the right passage is found. George answers only from these passages and cites them.
 */
export default function Procedures() {
  const toast = useToast()
  const [ask, dialog] = useConfirm()
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const docs = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const r = await supabase.from('ai_docs').select('id,kind,title,version,published_at,roles,superseded,ready,embed_model,ai_chunks(count)').order('published_at', { ascending: false }).limit(200)
    if (r.error) throw new Error(r.error.message)
    return (r.data ?? []) as unknown as Doc[]
  }, [])

  async function pickFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > MAX_CHARS * 2) { toast.error('That file is too large. Split it into smaller documents.'); return }
    if (!docKind(f.name, f.type)) { toast.error('Upload a Word (.docx), PDF, text or Markdown file, or paste the text below.'); return }
    let text = ''
    try { text = await readDocFile(f) } catch { toast.error('That file could not be read. Try saving it again, or paste the text below.'); return }
    if (!text.trim()) { toast.error('No text was found in that file. A scanned PDF has none: paste the text below instead.'); return }
    setForm((x) => ({ ...x, text, title: x.title || f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() }))
  }

  /** One call to the upload function as this admin. Returns the reply, or throws with the function's own plain message. */
  async function step(token: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await fetch(FN_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (!r.ok) throw new Error(typeof j.error === 'string' ? j.error : 'The document could not be added.')
    return j
  }

  // Sent in small batches (the cloud function can only embed a few sections at a time). Nothing is searchable until the last step, so a dropped connection leaves nothing half-used.
  async function upload() {
    if (!supabase || busy) return
    const title = form.title.trim()
    if (!title) { toast.error('Give the document a title.'); return }
    if (!form.text.trim()) { toast.error('Add the text, or choose a file.'); return }
    if (form.text.length > MAX_CHARS) { toast.error('That is too long. Split it into smaller documents.'); return }
    const chunks = chunkMarkdown(form.text)
    if (chunks.length > MAX_SECTIONS) { toast.error(`That is ${chunks.length} sections. Split it into documents of up to ${MAX_SECTIONS}.`); return }
    setBusy(true)
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token
      if (!token) { toast.error('Please sign in again.'); return }
      const made = await step(token, { action: 'start', kind: form.kind, title, version: form.version.trim() || '1', roles: form.roles, sections: chunks.length })
      const id = made.doc_id as number
      const batch = Math.max(1, Math.min(5, Number(made.batch) || 5))
      for (let i = 0; i < chunks.length; i += batch) {
        setProgress(`Adding section ${Math.min(i + batch, chunks.length)} of ${chunks.length}`)
        await step(token, { action: 'add', doc_id: id, chunks: chunks.slice(i, i + batch) })
      }
      setProgress('Finishing')
      await step(token, { action: 'finish', doc_id: id, sections: chunks.length })
      toast.success(`Added "${title}" as ${chunks.length} searchable ${chunks.length === 1 ? 'section' : 'sections'}. George can use it now.`)
      setForm(blank)
      docs.retry()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'The document could not be added. Check your connection and try again.'); docs.retry() } finally { setBusy(false); setProgress('') }
  }

  async function remove(d: Doc) {
    if (!supabase || !(await ask({ title: `Delete "${d.title}" (version ${d.version})?`, body: 'George stops using it straight away. This cannot be undone: upload it again to bring it back.', confirmLabel: 'Delete', danger: true }))) return
    const r = await supabase.from('ai_docs').delete().eq('id', d.id)
    if (r.error) toast.error('That could not be deleted. Only an admin can change documents.'); else { toast.success('Deleted.'); docs.retry() }
  }

  const who = (roles: string[]) => (roles.length ? roles.map((r) => ROLE_WORD[r] ?? r).join(', ') : 'Everyone')
  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>Procedures and documents</h2><p className="muted">What George searches to answer how-do-we questions. George answers only from these and shows where each answer came from. A new version of the same title replaces the old one.</p></div></div>
      {docs.failed ? <LoadError what="the documents" hint="Has migration 066 been applied, and are you signed in as an admin?" retry={docs.retry} /> : docs.loading || !docs.data ? <Loading /> : (
        <>
          <ul className="findings">{docs.data.map((d) => (
            <li key={d.id}>
              <span className={`chip ${!d.ready ? 'warn' : d.superseded ? '' : 'paid'}`}>{!d.ready ? 'Unfinished' : d.superseded ? 'Replaced' : 'Current'}</span>
              <div><p><b>{d.title}</b> <span className="muted">version {d.version}</span></p>
                <p className="muted">{KIND_WORD[d.kind]}, {d.ai_chunks?.[0]?.count ?? 0} sections. For: {who(d.roles)}. Added {when(d.published_at)}.{d.embed_model ? ` Searched with ${d.embed_model}.` : ''}</p></div>
              <button type="button" className="quiet" onClick={() => void remove(d)}>Delete</button>
            </li>
          ))}{!docs.data.length && <li><div><p className="muted">No documents yet. George cannot answer procedure questions until you add some.</p></div></li>}</ul>

          <h3>Add a document</h3>
          <p className="muted">Use headings (# Opening the store) to mark each section, and put each step on its own line. Each section becomes one passage George can find. You can also choose a Word (.docx) or PDF file: the text is read on this computer and put in the box for you to check before adding. A scanned PDF has no text to read.</p>
          <div className="grid hints">
            <label>Title<input value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Opening the store" /></label>
            <label>What it is<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Doc['kind'] })}><option value="manual">{KIND_WORD.manual}</option><option value="update">{KIND_WORD.update}</option></select></label>
            <label>Version<small>A new version replaces the earlier one.</small><input value={form.version} maxLength={40} onChange={(e) => setForm({ ...form, version: e.target.value })} /></label>
          </div>
          <fieldset className="plain"><legend className="muted">Who can find it (none ticked = everyone)</legend><div className="segmented months">
            {Object.entries(ROLE_WORD).map(([r, label]) => <button key={r} type="button" aria-pressed={form.roles.includes(r)} onClick={() => setForm({ ...form, roles: form.roles.includes(r) ? form.roles.filter((x) => x !== r) : [...form.roles, r] })}>{label}</button>)}
          </div></fieldset>
          <label>The text<textarea rows={10} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder={'# Opening the store\n\n1. Disarm the alarm within 30 seconds.\n2. Turn on the lights and the tills.'} /></label>
          <div className="actions">
            <label className="btn">Choose a file<input type="file" accept=".docx,.pdf,.md,.markdown,.txt,text/*" className="visually-hidden" aria-label="Choose a Word, PDF, text or Markdown file" onChange={(e) => void pickFile(e)} /></label>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void upload()}>{busy ? (progress || 'Adding…') : 'Add document'}</button>
          </div>
        </>
      )}
      {dialog}
    </section>
  )
}
