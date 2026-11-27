import { useState } from 'react'
import { useConfirm } from './Confirm'
import { useToast } from './Toast'
import Loading from './Loading'
import LoadError from './LoadError'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { checkRule } from '../supabase/functions/_shared/ai/order/rule'

interface Store { id: string; name: string }
interface Ctx { store_id: string; tags: string[] }
interface Theme { id: number; match_kind: 'item' | 'category' | 'division'; match_value: string; theme: string }
interface VendorCover { vendor_no: string; cover_weeks: number }
interface RuleRow { id: string; store_id: string | null; name: string; store_tag: string; theme: string; boost_pct: number; months: number[]; min_sold_weeks: number; active: boolean }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const KIND_WORD = { item: 'item code', category: 'category', division: 'division' }
const blank = { name: '', store_tag: '', theme: '', boost_pct: '20', months: [] as number[], min_sold_weeks: '0' }

/** Admin: what the people who know the stores say about them. George uses this when it drafts an order; the quantities are still worked out by code. */
export default function OrderRules() {
  const toast = useToast()
  const [ask, dialog] = useConfirm()
  const data = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const [s, c, t, r, cat, vc, vend] = await Promise.all([
      supabase.from('stores').select('id,name').eq('active', true).order('name'),
      supabase.from('ai_store_context').select('store_id,tags'),
      supabase.from('ai_item_themes').select('id,match_kind,match_value,theme').order('theme'),
      supabase.from('ai_order_rules').select('id,store_id,name,store_tag,theme,boost_pct,months,min_sold_weeks,active').order('name'),
      supabase.from('items').select('category').not('category', 'is', null).limit(3000),
      supabase.from('vendor_cover').select('vendor_no,cover_weeks').order('vendor_no'),
      supabase.from('items').select('vendor_no').not('vendor_no', 'is', null).limit(5000),
    ])
    if (s.error || c.error || t.error || r.error) throw new Error('load')
    const cats = [...new Set(((cat.data ?? []) as { category: string }[]).map((x) => x.category).filter(Boolean))].sort()
    // The vendor weeks are an extra: before migration 065 there is no table, and the rest of this screen still works.
    const vendors = [...new Set(((vend.data ?? []) as { vendor_no: string }[]).map((x) => x.vendor_no).filter(Boolean))].sort()
    return { stores: (s.data ?? []) as Store[], ctx: (c.data ?? []) as Ctx[], themes: (t.data ?? []) as Theme[], rules: (r.data ?? []) as RuleRow[], cats, covers: (vc.error ? [] : vc.data ?? []) as VendorCover[], vendors, coverReady: !vc.error }
  }, [])
  const [store, setStore] = useState('')
  const [tags, setTags] = useState<string | null>(null)
  const [th, setTh] = useState({ kind: 'category' as Theme['match_kind'], value: '', theme: '' })
  const [rule, setRule] = useState(blank)
  const [vc, setVc] = useState({ vendor: '', weeks: '4' })
  const d = data.data
  const [adding, setAdding] = useState(false) // a second click while the first is saving would add the row twice

  const sid = store || d?.stores[0]?.id || ''
  const current = d?.ctx.find((c) => c.store_id === sid)?.tags.join(', ') ?? ''
  const fail = (what: string) => toast.error(`Could not ${what}. Only an admin or operations person can change this.`)

  async function saveTags() {
    if (!supabase || !sid) return
    const list = (tags ?? current).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
    if (list.length > 20) { toast.error('Use at most 20 tags for one store.'); return }
    const r = await supabase.from('ai_store_context').upsert({ store_id: sid, tags: [...new Set(list)], updated_at: new Date().toISOString() })
    if (r.error) fail('save the tags'); else { toast.success('Tags saved.'); setTags(null); data.retry() }
  }
  async function saveVendorCover() {
    if (!supabase) return
    const vendor = vc.vendor.trim().toUpperCase(), weeks = Math.round(Number(vc.weeks))
    if (!vendor) { toast.error('Say which vendor.'); return }
    if (!Number.isFinite(weeks) || weeks < 1 || weeks > 26) { toast.error('Weeks of cover must be from 1 to 26.'); return }
    const r = await supabase.from('vendor_cover').upsert({ vendor_no: vendor, cover_weeks: weeks, updated_by: (await supabase.auth.getUser()).data.user?.email ?? '', updated_at: new Date().toISOString() }, { onConflict: 'vendor_no' })
    if (r.error) fail('save the weeks'); else { toast.success(`${vendor} now aims for ${weeks} ${weeks === 1 ? 'week' : 'weeks'} of stock on the Order screen.`); setVc({ ...vc, vendor: '' }); data.retry() }
  }
  async function removeVendorCover(x: VendorCover) {
    if (!supabase || !(await ask({ title: `Remove the weeks set for ${x.vendor_no}?`, body: 'Its items go back to each store\u2019s own target.', confirmLabel: 'Remove', danger: true }))) return
    const r = await supabase.from('vendor_cover').delete().eq('vendor_no', x.vendor_no)
    if (r.error) fail('remove it'); else data.retry()
  }
  async function addTheme() {
    if (!supabase || adding) return
    const value = th.value.trim(), theme = th.theme.trim().toLowerCase()
    if (!value || !theme) { toast.error('Say which category, division or item, and the theme it belongs to.'); return }
    setAdding(true)
    const r = await supabase.from('ai_item_themes').insert({ match_kind: th.kind, match_value: value, theme })
    setAdding(false)
    if (r.error) fail('add the theme'); else { setTh({ ...th, value: '' }); data.retry() }
  }
  async function removeTheme(t: Theme) {
    if (!supabase || !(await ask({ title: `Remove "${t.match_value}" from ${t.theme}?`, confirmLabel: 'Remove', danger: true }))) return
    const r = await supabase.from('ai_item_themes').delete().eq('id', t.id)
    if (r.error) fail('remove it'); else data.retry()
  }
  async function addRule() {
    if (!supabase || adding) return
    const next = { name: rule.name.trim(), store_tag: rule.store_tag.trim().toLowerCase(), theme: rule.theme.trim().toLowerCase(), boost_pct: Math.round(Number(rule.boost_pct)), months: rule.months, min_sold_weeks: Math.floor(Number(rule.min_sold_weeks) || 0), active: true }
    const problems = checkRule(next)
    if (problems.length) { toast.error(problems[0]); return }
    setAdding(true)
    const r = await supabase.from('ai_order_rules').insert({ ...next, store_id: null })
    setAdding(false)
    if (r.error) fail('save the rule'); else { toast.success('Rule saved. It applies the next time George drafts an order.'); setRule(blank); data.retry() }
  }
  async function toggle(x: RuleRow) {
    const r = await supabase?.from('ai_order_rules').update({ active: !x.active, updated_at: new Date().toISOString() }).eq('id', x.id)
    if (r?.error) fail('change the rule'); else data.retry()
  }
  async function removeRule(x: RuleRow) {
    if (!supabase || !(await ask({ title: `Delete the rule "${x.name}"?`, confirmLabel: 'Delete', danger: true }))) return
    const r = await supabase.from('ai_order_rules').delete().eq('id', x.id)
    if (r.error) fail('delete it'); else data.retry()
  }
  const describe = (x: RuleRow) => [x.store_tag && `${x.store_tag} stores`, x.theme && `${x.theme} items`, x.min_sold_weeks > 0 && `items that sold in ${x.min_sold_weeks}+ weeks`].filter(Boolean).join(', ') + `: ${x.boost_pct > 0 ? '+' : ''}${x.boost_pct}% weeks of cover` + (x.months.length ? `, in ${x.months.map((m) => MONTHS[m - 1]).join(', ')}` : ', all year')

  return (
    <section className="sheet viz-card setup">
      <div className="viz-head"><div><h2>Ordering rules</h2><p className="muted">What you know about your stores, so George's draft orders fit them: a store near the beach orders more beach items in summer. George only drafts; a person adds it to the order.</p></div></div>
      {data.failed ? <LoadError what="the ordering rules" hint="Has migration 056 been applied?" retry={data.retry} /> : data.loading || !d ? <Loading /> : (
        <>
          <h3>Weeks of cover by vendor</h3>
          <p className="muted">Match a vendor's lead time. A vendor with weeks set uses them on every store's Order screen and in George's outlook; a vendor with none uses each store's own target (12 weeks unless the store chose another). Weeks are rounded up to a Hold choice: 12, then every 4.</p>
          {!d.coverReady ? <LoadError what="the weeks by vendor" hint="Has migration 065 been applied?" retry={data.retry} /> : (
            <>
              <ul className="findings">{d.covers.map((x) => <li key={x.vendor_no}><span className="chip">{x.cover_weeks} {x.cover_weeks === 1 ? 'week' : 'weeks'}</span><div><p>{x.vendor_no}</p></div><button type="button" className="quiet" onClick={() => void removeVendorCover(x)}>Remove</button></li>)}
                {!d.covers.length && <li><div><p className="muted">No vendor has its own weeks yet.</p></div></li>}</ul>
              <div className="grid hints">
                <label>Vendor<input list="order-vendors" value={vc.vendor} onChange={(e) => setVc({ ...vc, vendor: e.target.value })} placeholder="V100" /><datalist id="order-vendors">{d.vendors.map((v) => <option key={v} value={v} />)}</datalist></label>
                <label>Weeks of cover<small>1 to 26, under 12 counts as 12. Setting a vendor again changes it.</small><input inputMode="numeric" value={vc.weeks} onChange={(e) => setVc({ ...vc, weeks: e.target.value })} /></label>
              </div>
              <div className="actions"><button type="button" className="btn" onClick={() => void saveVendorCover()}>Save weeks</button></div>
            </>
          )}

          <h3>Store tags</h3>
          <p className="muted">Short words that describe where a store is: beach, picnic spot, school, tourist, rural.</p>
          <div className="grid hints">
            <label>Store<select value={sid} onChange={(e) => { setStore(e.target.value); setTags(null) }}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label>Tags, separated by commas<input value={tags ?? current} onChange={(e) => setTags(e.target.value)} placeholder="beach, tourist" /></label>
          </div>
          <div className="actions"><button type="button" className="btn" disabled={tags === null} onClick={() => void saveTags()}>Save tags</button></div>

          <h3>Item themes</h3>
          <p className="muted">Which items belong to a theme. Name a whole category or division, so you do not tag items one by one.</p>
          <ul className="findings">{d.themes.map((t) => <li key={t.id}><span className="chip">{t.theme}</span><div><p>{KIND_WORD[t.match_kind]} {t.match_value}</p></div><button type="button" className="quiet" onClick={() => void removeTheme(t)}>Remove</button></li>)}
            {!d.themes.length && <li><div><p className="muted">No themes yet.</p></div></li>}</ul>
          <div className="grid hints">
            <label>Match<select value={th.kind} onChange={(e) => setTh({ ...th, kind: e.target.value as Theme['match_kind'] })}><option value="category">a category</option><option value="division">a division</option><option value="item">one item code</option></select></label>
            <label>Name or code<input list="order-cats" value={th.value} onChange={(e) => setTh({ ...th, value: e.target.value })} /><datalist id="order-cats">{d.cats.map((c) => <option key={c} value={c} />)}</datalist></label>
            <label>Theme<input value={th.theme} onChange={(e) => setTh({ ...th, theme: e.target.value })} placeholder="beach" /></label>
          </div>
          <div className="actions"><button type="button" className="btn" disabled={adding} onClick={() => void addTheme()}>Add theme</button></div>

          <h3>Rules</h3>
          <ul className="findings">{d.rules.map((x) => (
            <li key={x.id}><span className={`chip ${x.active ? 'paid' : ''}`}>{x.active ? 'On' : 'Off'}</span><div><p><b>{x.name}</b></p><p className="muted">{describe(x)}</p></div>
              <div className="actions"><button type="button" className="quiet" onClick={() => void toggle(x)}>{x.active ? 'Turn off' : 'Turn on'}</button><button type="button" className="quiet" onClick={() => void removeRule(x)}>Delete</button></div></li>
          ))}{!d.rules.length && <li><div><p className="muted">No rules yet. Without rules George drafts exactly what the Order screen suggests.</p></div></li>}</ul>
          <div className="grid hints">
            <label>Name<input value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} placeholder="Beach stores, beach items" /></label>
            <label>Store tag<input value={rule.store_tag} onChange={(e) => setRule({ ...rule, store_tag: e.target.value })} placeholder="beach" /></label>
            <label>Item theme<input value={rule.theme} onChange={(e) => setRule({ ...rule, theme: e.target.value })} placeholder="beach" /></label>
            <label>Change in weeks of cover (%)<small>-50 to +100. Positive orders more.</small><input inputMode="numeric" value={rule.boost_pct} onChange={(e) => setRule({ ...rule, boost_pct: e.target.value })} /></label>
            <label>Only items that sold in this many weeks (0 = any)<small>Out of the last 13. A good mover is 10 or more.</small><input inputMode="numeric" value={rule.min_sold_weeks} onChange={(e) => setRule({ ...rule, min_sold_weeks: e.target.value })} /></label>
          </div>
          <fieldset className="plain"><legend className="muted">Months (none ticked = all year)</legend><div className="segmented months">
            {MONTHS.map((m, i) => <button key={m} type="button" aria-pressed={rule.months.includes(i + 1)} onClick={() => setRule({ ...rule, months: rule.months.includes(i + 1) ? rule.months.filter((x) => x !== i + 1) : [...rule.months, i + 1].sort((a, b) => a - b) })}>{m}</button>)}
          </div></fieldset>
          <div className="actions"><button type="button" className="btn" disabled={adding} onClick={() => void addRule()}>Save rule</button></div>
        </>
      )}
      {dialog}
    </section>
  )
}
