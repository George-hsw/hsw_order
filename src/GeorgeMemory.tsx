import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { useToast } from './Toast'

type Row = { key: 'report_by' | 'period'; value: string }
const LABEL: Record<Row['key'], string> = { report_by: 'Group sales reports by', period: 'Period in sales reports' }
const CHOICES: Record<Row['key'], [string, string][]> = {
  report_by: [['category', 'Category'], ['vendor', 'Vendor'], ['division', 'Division'], ['status', 'Status'], ['item', 'Item'], ['store', 'Store']],
  period: [['weeks:4', 'Last 4 weeks'], ['weeks:8', 'Last 8 weeks'], ['weeks:13', 'Last 13 weeks'], ['month', 'This month'], ['last_month', 'Last month']],
}

/** What the person asked George to remember, theirs alone: change it or remove it. Nothing is shown until there is something. */
export default function GeorgeMemory() {
  const [rows, setRows] = useState<Row[]>([])
  const [notes, setNotes] = useState<{ id: string; text: string }[]>([]) // what they asked George to keep in mind, in their own words
  const toast = useToast()
  useEffect(() => {
    let live = true
    void supabase?.from('ai_memory').select('key,value').order('key').then((r) => { if (live && r.data) setRows(r.data as Row[]) })
    void supabase?.from('ai_notes').select('id,text').order('created_at').then((r) => { if (live && r.data) setNotes(r.data as { id: string; text: string }[]) })
    return () => { live = false }
  }, [])

  async function forgetNote(id: string) {
    const r = await supabase!.from('ai_notes').delete().eq('id', id)
    if (r.error) { toast.error('Could not forget that.'); return }
    setNotes((all) => all.filter((x) => x.id !== id))
    toast.success('Forgotten.')
  }

  async function change(row: Row, value: string) {
    const r = await supabase!.from('ai_memory').update({ value, updated_at: new Date().toISOString() }).eq('key', row.key)
    if (r.error) { toast.error('Could not change that.'); return }
    setRows((all) => all.map((x) => (x.key === row.key ? { ...x, value } : x)))
  }
  async function forget(row: Row) {
    const r = await supabase!.from('ai_memory').delete().eq('key', row.key)
    if (r.error) { toast.error('Could not forget that.'); return }
    setRows((all) => all.filter((x) => x.key !== row.key))
    toast.success('Forgotten.')
  }

  if (!rows.length && !notes.length) return null
  return (
    <>
      <p className="muted">What George remembers for you.</p>
      <ul>{rows.map((row) => (
        <li key={row.key}>
          <label className="george-card-field">{LABEL[row.key]}
            <select name={row.key} value={row.value} onChange={(e) => void change(row, e.target.value)}>
              {CHOICES[row.key].some(([v]) => v === row.value) ? null : <option value={row.value}>{`Last ${row.value.replace('weeks:', '')} weeks`}</option>}
              {CHOICES[row.key].map(([v, name]) => <option key={v} value={v}>{name}</option>)}
            </select>
          </label>
          <button type="button" className="quiet" aria-label={`Forget: ${LABEL[row.key]}`} onClick={() => void forget(row)}>Forget</button>
        </li>
      ))}{notes.map((n) => (
        <li key={n.id}>
          <span>{n.text}</span>
          <button type="button" className="quiet" aria-label={`Forget: ${n.text}`} onClick={() => void forgetNote(n.id)}>Forget</button>
        </li>
      ))}</ul>
    </>
  )
}
