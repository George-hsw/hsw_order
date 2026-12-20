import { useEffect, useMemo, useRef, useState } from 'react'
import { useConfirm } from './Confirm'
import { useToast } from './Toast'
import { supabase } from './lib/supabase'
import { readCsv, decodeUtf8 } from './lib/closures/csv'
import { readWorkbook, type Row } from './lib/xlsx'
import { SIZES_TEMPLATE, downloadTemplate } from './lib/template'
import { parseSizes, unknownCodes, type SizeProblem, type Unit } from './lib/ai/sizes'

/** Excel or CSV bytes to rows. An Excel file uses the first visible sheet that has a size header, else the first visible one. */
function rowsOf(file: string, bytes: Uint8Array): { rows: Row[]; note: string } {
  if (/\.csv$/i.test(file)) {
    const { text, suspect } = decodeUtf8(bytes)
    return { rows: readCsv(text).rows, note: suspect ? 'Some characters could not be read. If it came from Excel, save it as CSV UTF-8, or upload the .xlsx instead.' : '' }
  }
  const visible = readWorkbook(bytes).sheets.filter((s) => !s.hidden)
  const sheet = visible.find((s) => parseSizes(s.rows).headerRow >= 0) ?? visible[0]
  if (!sheet) throw new Error('That workbook has no sheets to read.')
  return { rows: sheet.rows, note: '' }
}

const BATCH = 200

/** Admin only: load product sizes (millimetres) for the "Will it fit?" check. Checked first, saved only after a confirm. */
export default function ProductSizes() {
  const toast = useToast()
  const [ask, dialog] = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  const [stored, setStored] = useState<number | null>(null)
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [note, setNote] = useState('')
  const [unit, setUnit] = useState<Unit | 'auto'>('auto')
  const [unknown, setUnknown] = useState<SizeProblem[]>([])
  const [saving, setSaving] = useState(false)

  const countStored = async () => {
    if (!supabase) return
    const r = await supabase.from('ai_item_sizes').select('item_code', { count: 'exact', head: true })
    setStored(r.error ? null : r.count ?? 0)
  }
  useEffect(() => { void countStored() }, [])

  const parsed = useMemo(() => (rows ? parseSizes(rows, { unit }) : null), [rows, unit])

  // Which codes the catalogue does not know: a warning, not a block.
  useEffect(() => {
    let live = true
    setUnknown([])
    if (!parsed?.lines.length || !supabase) return
    const codes = parsed.lines.map((l) => l.code)
    ;(async () => {
      const known = new Set<string>()
      for (let i = 0; i < codes.length; i += 150) {
        const r = await supabase!.from('items').select('code').in('code', codes.slice(i, i + 150))
        for (const x of (r.data ?? []) as { code: string }[]) known.add(x.code)
      }
      if (live) setUnknown(unknownCodes(parsed.lines, known))
    })().catch(() => undefined)
    return () => { live = false }
  }, [parsed])

  async function pick(f: File | undefined) {
    if (!f) return
    try {
      const { rows: r, note: n } = rowsOf(f.name, new Uint8Array(await f.arrayBuffer()))
      setFile(f.name); setRows(r); setNote(n); setUnit('auto')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'That file could not be read.') }
  }

  async function save() {
    if (!parsed?.lines.length || !supabase) return
    const n = parsed.lines.length
    if (!(await ask({ title: `Save ${n} product size${n === 1 ? '' : 's'}?`, body: 'Sizes already saved for the same item codes are replaced. "Will it fit?" will use these sizes straight away.', confirmLabel: 'Save' }))) return
    setSaving(true)
    try {
      const source = `${file} ${new Date().toISOString().slice(0, 10)}`.slice(0, 120)
      for (let i = 0; i < n; i += BATCH) {
        const batch = parsed.lines.slice(i, i + BATCH).map((l) => ({ item_code: l.code, width_mm: l.width_mm, depth_mm: l.depth_mm, height_mm: l.height_mm, stackable: l.stackable, source, updated_at: new Date().toISOString() }))
        const r = await supabase.from('ai_item_sizes').upsert(batch, { onConflict: 'item_code' })
        if (r.error) throw new Error(r.error.message)
      }
      toast.success(`Saved ${n} product size${n === 1 ? '' : 's'}.`)
      setRows(null); setFile(''); void countStored()
    } catch (e) { toast.error(`Could not save: ${e instanceof Error ? e.message : 'try again'}`) }
    finally { setSaving(false) }
  }

  const problems = parsed ? [...parsed.problems, ...unknown] : []
  const errors = problems.filter((p) => p.severity === 'error')
  const shown = [...errors, ...problems.filter((p) => p.severity === 'warn')].slice(0, 12)

  return (
    <section className="sheet viz-card">
      <div className="viz-head"><div><h2>Product sizes</h2><p className="muted">Used by "Will it fit?". {stored === null ? '' : `${stored} product size${stored === 1 ? '' : 's'} saved.`} Upload a sheet with the item code, width, depth and height.</p></div></div>
      <div className="filters">
        <label className="btn">
          Choose a sheet
          <input ref={input} type="file" accept=".xlsx,.csv" className="visually-hidden" aria-label="Choose the product sizes sheet" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <button type="button" className="btn" onClick={() => void downloadTemplate(SIZES_TEMPLATE)}>Download the template</button>
        {parsed && (
          <label>Unit in the sheet
            <select value={unit} onChange={(e) => setUnit(e.target.value as Unit | 'auto')}>
              <option value="auto">Work it out from the sheet</option>
              <option value="mm">Millimetres</option>
              <option value="cm">Centimetres</option>
              <option value="m">Metres</option>
            </select>
          </label>
        )}
      </div>
      {note && <p className="note">{note}</p>}
      {parsed && parsed.headerRow < 0 && <p className="note bad" role="alert">I could not find the item code, width, depth and height columns in {file}. Check the headings, for example "Item No.", "Width", "Depth", "Height".</p>}
      {parsed && parsed.headerRow >= 0 && (
        <>
          <p className={errors.length ? 'note bad' : 'note'}>
            {file}: {parsed.lines.length} size{parsed.lines.length === 1 ? '' : 's'} ready to save as {parsed.unit === 'mm' ? 'millimetres' : parsed.unit === 'cm' ? 'centimetres' : 'metres'}{parsed.unitStated ? '' : ' (assumed)'}.
            {errors.length > 0 && ` ${errors.length} row${errors.length === 1 ? ' is' : 's are'} left out, see below.`}
            {parsed.lines[0] && ` For example ${parsed.lines[0].code} will be saved as ${parsed.lines[0].width_mm} x ${parsed.lines[0].depth_mm} x ${parsed.lines[0].height_mm} mm.`}
          </p>
          {shown.length > 0 && (
            <ul className="findings">
              {shown.map((p, i) => <li key={i}><span className={`chip ${p.severity === 'error' ? 'bad' : 'warn'}`}>{p.severity === 'error' ? 'Left out' : 'Check'}</span><div><p>{p.code ? `Row ${p.row}, ${p.code}: ` : ''}{p.why}</p></div></li>)}
            </ul>
          )}
          {problems.length > shown.length && <p className="muted">And {problems.length - shown.length} more.</p>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => { setRows(null); setFile('') }}>Cancel</button>
            <button type="button" className="btn" disabled={!parsed.lines.length || saving} onClick={() => void save()}>{saving ? 'Saving' : `Save ${parsed.lines.length} size${parsed.lines.length === 1 ? '' : 's'}`}</button>
          </div>
        </>
      )}
      {dialog}
    </section>
  )
}
