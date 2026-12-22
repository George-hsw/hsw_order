import { useCallback, useEffect, useMemo, useState } from 'react'
import { useConfirm } from './Confirm'
import { PaymentDialog, paidOf } from './PaymentDialog'
import { useToast } from './Toast'
import { dateAU, money, parseDate } from './lib/quote'
import { DEMO, isoDate, supabase, type DocRow, type StoreRow } from './lib/supabase'
import { savedDocPdf } from './lib/docPdf'
import { loadPriceList } from './lib/items'
import { loadLogo } from './lib/logo'
import { saveOrShare } from './lib/native'
import { demoDocs } from './lib/demo'
import { FULFILMENT_CHIP, FULFILMENT_LABEL, NEXT_STEP, UNDO_ORDERED, fromSupplier, type Fulfilment } from './lib/customerOrders'
import { api } from './lib/api'
import { track, trackError } from './lib/analytics/track'
import SmsDialog, { useSmsReady } from './SmsDialog'
import { templatesFor, type SmsTemplate } from '../supabase/functions/_shared/sms'

interface Props {
  isAdmin: boolean
  showBy: boolean // managers and the admin see who created each document
  canPay: (storeId: string) => boolean // anyone in the store, and the admin, can record a deposit or payment
  names: Record<string, string> // creator email -> full name
  refreshKey: number
  onOpen: (d: DocRow) => void
  stores: StoreRow[] // the stores whose details print on each PDF
}

/** What a person wants to know at a glance: nothing yet, a deposit taken, or settled. */
function statusLabel(d: DocRow): string {
  if (d.status === 'void') return 'Void'
  const paid = paidOf(d)
  if (paid === 0) return d.doc_type === 'Quote' ? 'Quote' : d.doc_type === 'Customer Order' ? 'Customer order' : d.doc_type === 'Measurements' ? 'Measurements' : 'Open'
  if (paid >= d.total_cents) return 'Paid in full'
  return d.payments.every((p) => p.kind === 'deposit') ? 'Deposit received' : 'Part paid'
}
const docWord = (d: DocRow) => (d.doc_type === 'Customer Order' ? 'customer order' : d.doc_type === 'Measurements' ? 'measurement record' : 'quote')
const TYPES: { value: string; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'Quote', label: 'Quotes' },
  { value: 'Customer Order', label: 'Customer orders' },
  { value: 'Tax Invoice', label: 'Invoices' },
  { value: 'Measurements', label: 'Measurements' },
  { value: 'Archived', label: 'Archived' },
]

export default function Documents({ isAdmin, showBy, canPay, names, refreshKey, onOpen, stores }: Props) {
  const toast = useToast()
  const [ask, confirmDialog] = useConfirm()
  const [docs, setDocs] = useState<DocRow[] | null>(null)
  const [failed, setFailed] = useState('')
  const [filter, setFilter] = useState('')
  const [type, setType] = useState('')
  const [storeFilter, setStoreFilter] = useState('')
  const [supplier, setSupplier] = useState('') // customer orders: only those with an item from this supplier
  const [suppliers, setSuppliers] = useState<Map<string, string[]> | null>(null) // document id -> its items' suppliers; loaded when Customer orders is chosen
  const [paying, setPaying] = useState<DocRow | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [making, setMaking] = useState<string | null>(null) // the document whose PDF is being made
  /** The saved document as a PDF, opened straight away without leaving the list. */
  const openPdf = async (d: DocRow) => {
    setMaking(d.id)
    try {
      const [list, logo] = await Promise.all([loadPriceList(), loadLogo()])
      const pdf = savedDocPdf(d.payload, paidOf(d), stores, list.items, logo)
      await saveOrShare(pdf.blob, pdf.fileName, 'open')
    } catch (e) { trackError('document pdf', e); toast.error('Could not make the PDF. Try again.') }
    finally { setMaking(null) }
  }
  const smsReady = useSmsReady()
  const [texting, setTexting] = useState<{ doc: DocRow; initial?: SmsTemplate } | null>(null)
  /** A text fits this document now (a valid quote, an order not yet collected), so the Text button is worth showing. */
  const canText = (d: DocRow) => smsReady && templatesFor({ ...d, paid_cents: paidOf(d), fulfilment: d.fulfilment ?? null }, d.created_at, isoDate(new Date())).length > 0

  const [stepping, setStepping] = useState<string | null>(null)
  /** The next button on a row. A customer order moves on: ordered, arrived, collected. An invoice can be marked ordered once, at any time after it is made. */
  const nextOf = (d: DocRow) => d.doc_type === 'Tax Invoice' ? (d.fulfilment ? undefined : { to: 'ordered' as Fulfilment, label: 'Mark as ordered' }) : d.doc_type === 'Customer Order' && d.fulfilment ? NEXT_STEP[d.fulfilment] : undefined
  /** Marked ordered by mistake: put it back. */
  const canUndo = (d: DocRow) => d.fulfilment === 'ordered' && (d.doc_type === 'Tax Invoice' || d.doc_type === 'Customer Order')
  const setFulfilment = async (d: DocRow, to: Fulfilment | null, said: string) => {
    if (DEMO) { setDocs((all) => (all ?? []).map((x) => (x.id === d.id ? { ...x, fulfilment: to } : x))); toast.success(said); return false }
    if (!supabase) return false
    setStepping(d.id)
    const { error } = await supabase.from('documents').update({ fulfilment: to }).eq('id', d.id)
    setStepping(null)
    if (error) { toast.error('Could not update ' + d.doc_number + '. Try again.'); return false }
    toast.success(said)
    load()
    return true
  }
  const step = async (d: DocRow) => {
    const next = nextOf(d)
    if (!next) return
    if (!(await setFulfilment(d, next.to, `${d.doc_number}: ${FULFILMENT_LABEL[next.to]}.`)) && !DEMO) return
    if (DEMO) return
    track('customer_order_step', { to: next.to }, d.store_id)
    // Ordered from the supplier, or arrived in store: the moment to tell the customer, so offer the matching text (nothing is sent until they press Send).
    if (smsReady && d.doc_type === 'Customer Order' && (next.to === 'ordered' || next.to === 'arrived')) setTexting({ doc: { ...d, fulfilment: next.to }, initial: next.to === 'arrived' ? 'order_ready' : 'order_ordered' })
  }
  const undoOrdered = (d: DocRow) => setFulfilment(d, UNDO_ORDERED(d.doc_type), `${d.doc_number}: no longer marked ordered.`)

  // An unpaid invoice that is not wanted is archived, not deleted: it stays on record, is out of the list and reports, and can be restored.
  const archive = async (d: DocRow, on: boolean) => {
    if (on && !(await ask({
      title: `Archive invoice ${d.doc_number}?`,
      body: <p>The invoice for {d.customer_name} ({money(d.total_cents)}) is hidden from the list and from reports. You can find it under Archived and restore it.</p>,
      confirmLabel: 'Archive invoice',
      danger: true,
    }))) return
    const at = on ? new Date().toISOString() : null
    if (DEMO) { setDocs((all) => (all ?? []).map((x) => (x.id === d.id ? { ...x, archived_at: at } : x))); toast.info('Demo mode: nothing was saved.'); return }
    if (!supabase) return
    setStepping(d.id)
    const { error } = await supabase.from('documents').update({ archived_at: at }).eq('id', d.id)
    setStepping(null)
    if (error) { toast.error(on ? 'Could not archive that invoice. Only an unpaid invoice can be archived.' : 'Could not restore that invoice.'); return }
    toast.success(`Invoice ${d.doc_number} ${on ? 'archived' : 'restored'}.`)
    load()
  }

  const deleteQuote = async (d: DocRow) => {
    if (!(await ask({
      title: `Delete ${docWord(d)} ${d.doc_number}?`,
      body: <p>The {docWord(d)} for {d.customer_name}{d.doc_type === 'Measurements' ? '' : ` (${money(d.total_cents)})`} is removed for good. This cannot be undone.</p>,
      confirmLabel: `Delete ${docWord(d)}`,
      danger: true,
    }))) return
    if (DEMO) { toast.info('Demo mode: nothing was deleted.'); return }
    if (!supabase) return
    setDeleting(d.id)
    const { data, error } = await supabase.from('documents').delete().eq('id', d.id).select('id')
    setDeleting(null)
    if (error || !data?.length) { toast.error('Could not delete that quote. You can only delete quotes you are allowed to see.'); return }
    toast.success(`Quote ${d.doc_number} deleted.`)
    load()
  }

  const load = useCallback(async () => {
    setFailed('')
    if (DEMO) return setDocs(demoDocs())
    if (!supabase) return
    const { data, error } = await supabase
      .from('documents')
      .select('id,store_id,doc_type,doc_number,customer_name,total_cents,due_date,status,fulfilment,archived_at,created_by,created_at,payload,stores(name),payments(amount_cents,kind,paid_on)')
      .order('created_at', { ascending: false })
      .limit(300)
    if (error) {
      setFailed(error.message)
      toast.error(error.message)
    } else setDocs(data as unknown as DocRow[])
  }, [toast])
  useEffect(() => { load() }, [load, refreshKey])
  const onOrders = type === 'Customer Order'
  useEffect(() => {
    if (!onOrders || !docs) return
    let live = true
    api.orderSuppliers(docs.filter((d) => d.doc_type === 'Customer Order')).then((m) => { if (live) setSuppliers(m) })
      .catch((e) => { trackError('order suppliers', e); if (live) setSuppliers(null) }) // without them the list still works; the supplier search is not offered
    return () => { live = false }
  }, [onOrders, docs])
  const bySupplier = onOrders && suppliers ? supplier : ''

  const shown = useMemo(() => {
    const t = filter.trim().toLowerCase()
    return (docs ?? []).filter(
      (d) => (type === 'Archived' ? !!d.archived_at : !d.archived_at && (!type || d.doc_type === type)) && (!storeFilter || d.stores?.name === storeFilter) &&
        (!t || `${d.doc_number} ${d.customer_name} ${d.stores?.name ?? ''}`.toLowerCase().includes(t)) &&
        fromSupplier(suppliers?.get(d.id), bySupplier),
    )
  }, [docs, filter, type, storeFilter, suppliers, bySupplier])
  const supplierNames = useMemo(() => [...new Set([...(suppliers?.values() ?? [])].flat())].sort(), [suppliers])
  const storeNames = useMemo(() => [...new Set((docs ?? []).map((d) => d.stores?.name).filter((n): n is string => !!n))].sort(), [docs])

  const today = isoDate(new Date())
  const liveCount = (docs ?? []).filter((d) => !d.archived_at).length

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Documents</h1>
          {docs && <p className="muted">{liveCount} saved {liveCount === 1 ? 'document' : 'documents'}</p>}
        </div>
      </div>
      <div className="filters">
        <input type="search" name="search" aria-label="Search documents" placeholder="Search documents…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {onOrders && suppliers && (
          <>
            <input type="search" name="supplier" aria-label="Find customer orders by supplier" placeholder="Supplier…" list="doc-suppliers" autoComplete="off" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            <datalist id="doc-suppliers">{supplierNames.map((v) => <option key={v} value={v} />)}</datalist>
          </>
        )}
        {isAdmin && (
          <select name="storeFilter" aria-label="Filter by store" value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)} style={{ width: 'auto' }}>
            <option value="">All stores</option>
            {storeNames.map((n) => <option key={n}>{n}</option>)}
          </select>
        )}
        <div className="segmented" role="group" aria-label="Document type">
          {TYPES.map((t) => (
            <button key={t.value} type="button" aria-pressed={type === t.value} onClick={() => setType(t.value)}>{t.label}</button>
          ))}
        </div>
      </div>

      {failed ? (
        <div className="state error" role="alert">
          <p>Documents could not be loaded.</p>
          <p className="muted">{failed}</p>
          <div className="actions"><button type="button" className="btn" onClick={load}>Try again</button></div>
        </div>
      ) : !docs ? (
        <div className="skeleton" aria-busy="true" aria-label="Loading documents"><i /><i /><i /><i /></div>
      ) : shown.length === 0 ? (
        <div className="state">
          <p>{type === 'Archived' ? 'No archived invoices' : docs.length === 0 ? 'No documents yet' : 'Nothing matches that search'}</p>
          <p className="muted">{docs.length === 0 ? 'Quotes and invoices you save appear here. Start one from the New tab.' : bySupplier.trim() ? 'No customer order has an item from that supplier. Try another supplier number.' : 'Try a different number, customer or type.'}</p>
        </div>
      ) : (
        <div className="tablewrap">
          <table className="book docs">
            <thead>
              <tr><th>Number</th>{isAdmin && <th>Store</th>}<th>Customer</th>{showBy && <th>By</th>}<th className="r">Total</th><th className="r">Paid</th><th className="r">Balance</th><th>Due</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const paid = paidOf(d)
                const bal = d.total_cents - paid
                const inv = d.doc_type === 'Tax Invoice'
                const hasMoney = inv || paid > 0 // a quote shows deposit and balance once a deposit is taken
                const overdue = inv && bal > 0 && d.due_date && d.due_date < today
                return (
                  <tr key={d.id}>
                    <td data-label="Number"><b className="num">{d.doc_number}</b><br /><small>{dateAU(new Date(d.created_at))}</small></td>
                    {isAdmin && <td data-label="Store">{d.stores?.name}</td>}
                    <td data-label="Customer">{d.customer_name}{onOrders && suppliers?.get(d.id)?.length ? <><br /><small>{suppliers.get(d.id)!.join(', ')}</small></> : null}</td>
                    {showBy && <td data-label="By">{names[(d.created_by ?? '').toLowerCase()] ?? d.created_by ?? '–'}</td>}
                    <td data-label="Total" className="r">{money(d.total_cents)}</td>
                    <td data-label={inv ? 'Paid' : 'Deposit'} className={'r' + (hasMoney ? (inv ? '' : ' qpay') : ' na')}>{hasMoney ? money(paid) : '–'}</td>
                    <td data-label="Balance" className={'r' + (hasMoney ? (inv ? '' : ' qpay') : ' na')}>{hasMoney ? money(bal) : '–'}</td>
                    <td data-label="Due" className={inv ? undefined : 'na'}>{inv && d.due_date ? dateAU(parseDate(d.due_date)!) : '–'}</td>
                    <td data-label="Status"><span className={'chip ' + (overdue ? 'overdue' : inv || paid > 0 ? d.status : 'quote')}>{overdue ? 'Overdue' : statusLabel(d)}</span>{(d.doc_type === 'Customer Order' || inv) && d.fulfilment && <> <span className={'chip ' + FULFILMENT_CHIP[d.fulfilment]}>{FULFILMENT_LABEL[d.fulfilment]}</span></>}</td>
                    <td className="rowactions">
                      <button type="button" className="btn" onClick={() => onOpen(d)}>{paid > 0 && d.doc_type !== 'Customer Order' ? 'View' : 'Edit'}</button>
                      <button type="button" className="btn" disabled={making === d.id} onClick={() => openPdf(d)}>{making === d.id ? 'Opening…' : 'Open PDF'}</button>
                      {nextOf(d) && !d.archived_at && <button type="button" className="btn" disabled={stepping === d.id} onClick={() => step(d)}>{nextOf(d)!.label}</button>}
                      {canUndo(d) && !d.archived_at && <button type="button" className="btn" disabled={stepping === d.id} onClick={() => undoOrdered(d)}>Undo ordered</button>}
                      {canText(d) && <button type="button" className="btn" onClick={() => setTexting({ doc: d })}>Text customer</button>}
                      {bal > 0 && d.status !== 'void' && !d.archived_at && canPay(d.store_id) && <button type="button" className="btn primary" onClick={() => setPaying(d)}>{inv ? 'Record payment' : 'Record deposit'}</button>}
                      {inv && paid === 0 && d.status === 'open' && !d.archived_at && <button type="button" className="btn danger" disabled={stepping === d.id} onClick={() => archive(d, true)}>Archive</button>}
                      {d.archived_at && <button type="button" className="btn" disabled={stepping === d.id} onClick={() => archive(d, false)}>Restore</button>}
                      {!inv && paid === 0 && <button type="button" className="btn danger" disabled={deleting === d.id} onClick={() => deleteQuote(d)}>{deleting === d.id ? 'Deleting…' : 'Delete'}</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {confirmDialog}
      {texting && <SmsDialog doc={texting.doc} initial={texting.initial} onClose={() => setTexting(null)} />}
      {paying && <PaymentDialog doc={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); load() }} />}
    </>
  )
}
