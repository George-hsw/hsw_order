import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { type Tab } from './lib/sections'

interface Props {
  isAdmin: boolean
  manager: boolean // a manager somewhere, or the admin: they also take payments and see reports
  orders?: boolean // may open Order, Sales and Stock transfers (a store manager or the admin)
  ops?: boolean // operations or the admin: sends stock and price update labels to stores
  onShow: (tab: Tab | 'home') => void // move the app to this tab (or Home) so the control being pointed at is on screen
  onClose: () => void
}

type Scene = 'welcome' | 'build' | 'scan' | 'phone' | 'send' | 'docs' | 'sales' | 'pay' | 'stores' | 'done'
// tab: move the app there first and point at its tab. target: point at this control (data-tourtarget) instead.
interface Step { title: string; body: string; scene: Scene; tab?: Tab; target?: string }

const ORDER_ONLY = ['Type a quantity, or scan', 'Hold it and start the next', 'Copy into LS'] // Order steps that open no tab of their own

/** What each person is shown, in order. The steps they cannot use are left out. george: the assistant is switched on for this person. */
function stepsFor({ isAdmin, manager, orders = true, ops = false, george = false }: Pick<Props, 'isAdmin' | 'manager' | 'orders' | 'ops'> & { george?: boolean }): Step[] {
  const steps: Step[] = [
    { scene: 'welcome', title: 'Welcome to HSW', body: 'Home lists what you can open, such as customer orders, price check, labels and stock take. Press Home or the logo any time to come back. Use Next to move on, or Skip any time.' },
    { scene: 'build', tab: 'new', title: 'Quotes and invoices', body: 'Under Customer order, choose New, then the store and the customer, then add items by scanning or searching. The total, GST and due date are worked out for you. An item on offer comes in at its offer price.' },
    { scene: 'send', title: 'Send it to the customer', body: 'Download the PDF, or choose Email PDF. A quote can be turned into an invoice, and an invoice can carry the customer’s own reference. Documents lists everything made so far.' },
    { scene: 'scan', tab: 'order', target: 'vendor', title: 'Choose a vendor', body: 'A purchase order is made for one vendor. Pick the vendor and the whole range your store orders from them is listed, with stock, what is on order and the MOQ. Needs ordering lists the vendors to look at first. Suggested order works out what to order from recent sales: change any quantity, then add the lines to the order.' },
    { scene: 'build', target: 'scan', title: 'Type a quantity, or scan', body: 'Type how many to order beside each item and press Enter to move to the next one, or tap Scan to jump to one. Each item shows its cost, with a Promo cost tag while a cheaper cost applies, and a purple No stock tag marks an item with none. It saves as you go, and a repeat scan never doubles a line.' },
    { scene: 'phone', title: 'Hold it and start the next', body: 'Save and start another order leaves this vendor on hold. Pick it again later under Orders in progress. The phone and the computer show the same order.' },
    { scene: 'send', target: 'copy', title: 'Copy into LS', body: 'When the order looks right, choose Copy for LS and paste it into the LS purchase order for that vendor. Then record the LS order number.' },
    { scene: 'docs', tab: 'orders', title: 'Find past orders in Orders', body: 'Each order shows its status and LS number. Open one to see its lines, or copy it for LS again.' },
  ]
  steps.push({ scene: 'docs', target: 'bell', title: 'The bell', body: 'The bell at the top lists what needs attention: customers waiting on an order, items to order, overdue invoices, stock transfers, price update labels and a supplier promotion that has just opened. Head office sees counts instead of every item. Press Open to go straight to it, or Hide to put it away for a day.' })
  steps.push({ scene: 'docs', tab: 'new', title: 'Customer orders', body: 'For something a customer wants that is not in stock, make a Customer Order under Customer order and take a deposit. It stays open after the deposit, so it can still be changed and ticked Ordered and Arrived. In Documents, choose Customer orders to find them by supplier.' })
  steps.push({ scene: 'scan', tab: 'tansel', title: 'Tansel pull-outs', body: 'Measuring a customer’s cabinet for pull-out baskets? Type the inside width, depth, height and hinges. It tells you which Tansel basket, slides and battens fit, and lists the codes with their prices.' })
  steps.push({ scene: 'scan', tab: 'price', title: 'Check a price', body: 'Price check: scan a barcode, or type an item number or part of the name, to see the item’s photo, its price and the stock here. An item on offer shows the offer price, with the member price beside it. Press How it has sold here for its sales history, or press Add to print queue and it will be waiting in Labels.' })
  steps.push({ scene: 'scan', tab: 'labels', title: 'Print labels', body: 'Labels is its own area on Home. Choose shelf or clearance labels, press Scan to add one label for each barcode read, or search for items and give the number of each. Add your own item covers anything that is not on the system, and Separate by label type keeps a list for each type. Price updates sent by head office wait here too. Print to any printer on the same Wi-Fi, and reprint an earlier job from the list below.' })
  steps.push({ scene: 'docs', tab: 'count', title: 'Stock take', body: 'Stock take is its own area on Home. Start a Full stock take to count every item in the store, or a Rolling count for one vendor or category, or just a few items you scan. Counts lists each count with what differed from the system, ready to copy for LS.' })
  if (orders) steps.push({ scene: 'phone', tab: 'transfers', title: 'Stock transfers', body: 'Stock that management sends to your store waits under Stock transfers. Open each one, choose Copy for LS and paste it into LS, then mark it done. If your store cannot take it, decline it and say why.' })
  if (manager) steps.push({ scene: 'pay', tab: 'new', title: 'Payments and reports', body: 'Record a deposit or payment on an invoice and the store managers are told. Under Customer order, Reports shows each person’s quotes and invoices.' })
  steps.push({ scene: 'sales', tab: 'sales', title: 'See how your store is selling', body: 'Sales shows a week or a longer period (last 4 or 13 weeks, a month, the year to date, or weeks you choose) against last year, day by day, and where your store ranks. Items lists what to act on: out of stock, not selling, below or above the chain average. Open an item and press Order this item to jump straight to it.' })
  steps.push({ scene: 'sales', tab: 'order', title: 'Sales on every item', body: 'Open Details on any item in the Order tab to see its photo, its cost, how it sold at your store in recent weeks, its rank, and the sales lost while it was out of stock. Item sales are before GST and leave out Elfa.' })
  if (ops) steps.push({ scene: 'send', tab: 'closures', title: 'Send to stores', body: 'Send to stores on Home is for operations. Send a list of items to all stores or some, or share a closing store’s stock, and see how each store answers. Always in stock sets a minimum a store must hold, and Labels sends price update labels for stores to print.' })
  if (george) steps.push({ scene: 'welcome', target: 'george', title: 'Ask George', body: 'The star in the corner is George, your assistant. Type or say a question about sales, stock or what needs ordering, or ask him to start a quote or a customer order. He answers only from what you can see in this app.' })
  if (isAdmin) steps.push({ scene: 'send', tab: 'sales', title: 'Load the weekly reports', body: 'In Sales, open Upload and add the three Power BI files. Each is checked against its own totals before anything is saved, and a store sees only its own figures.' })
  if (isAdmin) steps.push({ scene: 'pay', tab: 'analytics', title: 'Analytics', body: 'See who is using the app, what they do, any errors, and anything unusual such as a new device or overnight sign-ins.' })
  if (isAdmin) steps.push({ scene: 'stores', tab: 'stores', title: 'Stores and users', body: 'Stores lists each store and its last sync. Users is where you add people: store managers and staff, and other admins.' })
  const shown = orders ? steps : steps.filter((s) => !(s.tab === 'order' || s.tab === 'orders' || s.tab === 'promo' || s.tab === 'sales' || ORDER_ONLY.includes(s.title))) // store staff do not order or see sales
  shown.push({ scene: 'done', title: 'You are ready', body: 'You can replay this tour from the question mark at the top. If you cannot sign in, contact support@hsw.com.au.' })
  return shown
}

const ink = 'var(--color-ink)'
const line = 'var(--color-ink-2)'

/** The little picture for each step. They move with transform and opacity only, and stand still if motion is reduced. */
function Picture({ scene }: { scene: Scene }): ReactNode {
  const frame = { viewBox: '0 0 160 100', width: 160, height: 100 }
  switch (scene) {
    case 'scan':
      return (
        <svg {...frame} aria-hidden="true">
          <rect x="30" y="18" width="100" height="64" rx="8" fill="var(--color-paper-3)" stroke={line} />
          {[40, 48, 53, 62, 68, 78, 84, 94, 100, 108, 116].map((x, i) => <rect key={x} x={x} y="30" width={i % 3 === 0 ? 4 : 2} height="40" fill={ink} />)}
          <rect className="tour-sweep" x="34" y="30" width="92" height="3" rx="1.5" fill="var(--color-accent)" />
        </svg>
      )
    case 'phone':
      return (
        <svg {...frame} aria-hidden="true">
          <rect x="8" y="26" width="32" height="56" rx="6" fill="var(--color-paper-3)" stroke={line} />
          <rect x="16" y="40" width="16" height="10" fill={ink} opacity=".7" />
          <rect x="82" y="22" width="70" height="46" rx="5" fill="var(--color-paper-3)" stroke={line} />
          <rect x="108" y="68" width="18" height="8" fill={line} opacity=".5" />
          <rect x="90" y="30" width="44" height="4" rx="2" fill={line} opacity=".5" />
          <rect className="tour-line l1" x="90" y="40" width="54" height="5" rx="2.5" fill="var(--color-accent)" />
          <rect className="tour-line l2" x="90" y="50" width="40" height="5" rx="2.5" fill="var(--color-accent)" />
          <circle className="tour-dot" cx="44" cy="50" r="4" fill="var(--color-accent)" />
        </svg>
      )
    case 'build':
      return (
        <svg {...frame} aria-hidden="true">
          <rect x="34" y="10" width="92" height="80" rx="6" fill="var(--color-paper-3)" stroke={line} />
          <rect x="44" y="20" width="40" height="5" rx="2.5" fill={ink} opacity=".7" />
          {[34, 46, 58].map((y, i) => <rect key={y} className={'tour-line l' + (i + 1)} x="44" y={y} width={72 - i * 10} height="6" rx="3" fill="var(--color-accent)" />)}
          <rect x="84" y="72" width="32" height="8" rx="3" fill={ink} opacity=".75" />
        </svg>
      )
    case 'send':
      return (
        <svg {...frame} aria-hidden="true">
          <rect x="30" y="26" width="100" height="56" rx="6" fill="var(--color-paper-3)" stroke={line} />
          <path d="M34 32l46 30 46-30" fill="none" stroke={line} strokeWidth="2" />
          <g className="tour-fly"><rect x="62" y="6" width="36" height="26" rx="3" fill="var(--color-paper-2)" stroke="var(--color-accent)" strokeWidth="2" /><rect x="68" y="13" width="24" height="3" fill={ink} opacity=".6" /><rect x="68" y="20" width="16" height="3" fill={ink} opacity=".6" /></g>
        </svg>
      )
    case 'docs':
      return (
        <svg {...frame} aria-hidden="true">
          {[14, 38, 62].map((y, i) => (
            <g key={y} className={'tour-line l' + (i + 1)}>
              <rect x="26" y={y} width="108" height="20" rx="4" fill="var(--color-paper-3)" stroke={line} />
              <rect x="34" y={y + 7} width="34" height="5" rx="2.5" fill={ink} opacity=".6" />
              <rect x="108" y={y + 6} width="18" height="8" rx="4" fill={i === 0 ? 'var(--color-accent)' : line} opacity=".7" />
            </g>
          ))}
        </svg>
      )
    case 'sales':
      return (
        <svg {...frame} aria-hidden="true">
          {[[58, 70], [40, 56], [24, 44]].map(([a, b], i) => (
            <g key={i}>
              <rect className={'tour-grow g' + (i + 1)} x={30 + i * 40} y={a} width="16" height={86 - a} fill="var(--color-accent)" />
              <rect className={'tour-grow g' + (i + 1)} x={48 + i * 40} y={b} width="16" height={86 - b} fill="var(--color-muted)" />
            </g>
          ))}
          <path d="M22 86h122" stroke={line} strokeWidth="2" />
        </svg>
      )
    case 'pay':
      return (
        <svg {...frame} aria-hidden="true">
          {[60, 44, 28].map((y, i) => <rect key={y} className={'tour-grow g' + (i + 1)} x={36 + i * 34} y={y} width="22" height={86 - y} fill="var(--color-accent)" />)}
          <path d="M26 86h110" stroke={line} strokeWidth="2" />
        </svg>
      )
    case 'stores':
      return (
        <svg {...frame} aria-hidden="true">
          <rect x="22" y="40" width="46" height="42" rx="4" fill="var(--color-paper-3)" stroke={line} />
          <path d="M18 42l27-22 27 22" fill="none" stroke={ink} strokeWidth="2.5" strokeLinejoin="round" />
          {[96, 124].map((cx, i) => (
            <g key={cx} className={'tour-line l' + (i + 1)}>
              <circle cx={cx} cy="38" r="9" fill="var(--color-accent)" />
              <rect x={cx - 13} y="52" width="26" height="22" rx="10" fill="var(--color-accent)" opacity=".7" />
            </g>
          ))}
        </svg>
      )
    case 'done':
      return (
        <svg {...frame} aria-hidden="true">
          <circle cx="80" cy="50" r="34" fill="var(--color-success-soft)" />
          <path className="tour-tick" d="M64 52l12 12 22-26" fill="none" stroke="var(--color-success)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    default:
      return (
        <svg {...frame} aria-hidden="true">
          <rect className="tour-line l1" x="40" y="22" width="80" height="12" rx="6" fill="var(--color-accent)" />
          <rect className="tour-line l2" x="40" y="44" width="64" height="12" rx="6" fill="var(--color-accent)" opacity=".7" />
          <rect className="tour-line l3" x="40" y="66" width="48" height="12" rx="6" fill="var(--color-accent)" opacity=".45" />
        </svg>
      )
  }
}

const MARGIN = 12 // the caption keeps this far from the window edge
const GAP = 14 // and this far from the control it points at
const PAD = 6 // the ring stands this far outside the control

interface Spot { top: number; left: number; width: number; height: number }

/** The first copy of the control that is actually on screen (the Copy button, for one, exists twice). */
function findTarget(selector: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return el
  }
  return null
}

/** A guided walkthrough: each step moves the app to its tab, rings the real control and puts a caption beside it.
 *  When the control is not on screen the caption is a card at the bottom, as before. */
export default function Tour({ isAdmin, manager, orders, ops, onShow, onClose }: Props) {
  // George’s star is on screen only when he is switched on for this person
  const steps = useMemo(() => stepsFor({ isAdmin, manager, orders, ops, george: !!findTarget('[data-tourtarget="george"]') }), [isAdmin, manager, orders, ops])
  const [i, setI] = useState(0)
  const step = steps[i]
  const last = i === steps.length - 1
  const [spot, setSpot] = useState<Spot | null>(null)
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [boxH, setBoxH] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const show = useRef(onShow)
  show.current = onShow
  const moved = useRef(false)
  const finish = () => { if (moved.current) show.current('home'); onClose() }
  const finishRef = useRef(finish)
  finishRef.current = finish

  // Focus goes to the caption's button, and comes back to whatever opened the tour (the question mark) afterwards.
  useEffect(() => {
    const opener = document.activeElement
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }) }
  }, [])
  useEffect(() => { next.current?.focus({ preventScroll: true }) }, [i])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishRef.current()
      else if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, steps.length - 1))
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0))
      else if (e.key === 'Tab') { // keep Tab inside the caption
        const items = Array.from(box.current?.querySelectorAll<HTMLElement>('button') ?? [])
        if (!items.length) return
        const first = items[0], end = items[items.length - 1]
        if (!box.current?.contains(document.activeElement)) { e.preventDefault(); first.focus() }
        else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); end.focus() }
        else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus() }
      }
    }
    const onSize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onSize)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onSize) }
  }, [steps.length])

  // Move the app to the step's tab first.
  useEffect(() => {
    if (!step.tab) return
    moved.current = true
    show.current(step.tab)
  }, [step.tab])

  // Find the control this step is about. It may appear a moment after the tab changes, so keep looking.
  const selector = step.target ? `[data-tourtarget="${step.target}"]` : step.tab ? `nav .tab[data-tour="${step.tab}"]` : null
  useEffect(() => {
    setSpot(null)
    if (!selector) return
    let scrolled = false
    const measure = () => {
      const el = findTarget(selector)
      if (!el) return setSpot(null)
      if (!scrolled) { scrolled = true; el.scrollIntoView({ block: 'center', inline: 'nearest' }) }
      const r = el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return setSpot(null)
      const n = { top: Math.round(r.top) - PAD, left: Math.round(r.left) - PAD, width: Math.round(r.width) + PAD * 2, height: Math.round(r.height) + PAD * 2 }
      setSpot((p) => (p && p.top === n.top && p.left === n.left && p.width === n.width && p.height === n.height ? p : n))
    }
    measure()
    const timer = window.setInterval(measure, 250)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => { window.clearInterval(timer); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true) }
  }, [selector])

  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0
    setBoxH((p) => (p === h ? p : h))
  })

  // The caption goes below the control, or above it, and stays inside the window. With no room it is the bottom card.
  const width = Math.min(360, vp.w - MARGIN * 2)
  let pos: { top: number; left: number } | null = null
  if (spot) {
    const left = Math.max(MARGIN, Math.min(spot.left + spot.width / 2 - width / 2, vp.w - width - MARGIN))
    const under = spot.top + spot.height + GAP
    if (vp.h - under - MARGIN >= boxH) pos = { top: under, left }
    else if (spot.top - GAP - MARGIN >= boxH) pos = { top: spot.top - GAP - boxH, left }
  }
  const guided = !!(spot && pos)

  return (
    <div className={'tour' + (guided ? ' guided' : '')} role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {guided && spot && <div key={i} className="tourspot" style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} aria-hidden="true" />}
      <div ref={box} className="tourbox" style={guided && pos ? { top: pos.top, left: pos.left, width } : undefined}>
        <button type="button" className="modal-x" aria-label="Skip the tour" onClick={finish}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <div key={i} className="tourstep">
          {!guided && <div className="tourpic"><Picture scene={step.scene} /></div>}
          <h2 id="tour-title">{step.title}</h2>
          <p id="tour-body">{step.body}</p>
        </div>
        <div className="tourfoot">
          <ol className="dots" aria-label={`Step ${i + 1} of ${steps.length}`}>
            {steps.map((s, n) => <li key={s.title} aria-current={n === i ? 'step' : undefined} />)}
          </ol>
          <div className="actions">
            {i > 0 ? <button type="button" className="btn" onClick={() => setI(i - 1)}>Back</button> : <button type="button" className="btn" onClick={finish}>Skip</button>}
            <button ref={next} type="button" className="btn primary" aria-describedby="tour-body" onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'Start' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
