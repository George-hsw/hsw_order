import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Loading from './Loading'
import type { Session } from '@supabase/supabase-js'
import Analytics from './Analytics'
import Home, { ICON } from './Home'
import ChangePassword from './ChangePassword'
import Login from './Login'
import MfaStep, { type MfaNeed } from './MfaStep'
import Notifications from './Notifications'
import Order from './Order'
import Orders from './Orders'
import PriceCheck from './PriceCheck'
import Labels from './Labels'
import StockCounts from './StockCounts'
import StockTake from './StockTake'
import Sales, { type OrderJump } from './Sales'
import Stores from './Stores'
import Users from './Users'
import { useConfirm } from './Confirm'
import { recordSignInPlace } from './lib/analytics/location'
import { closuresApi } from './lib/closures/api'
import Tour from './Tour'
import { useToast } from './Toast'
import { api } from './lib/api'
import { useNotices } from './lib/useNotices'
import type { Target } from './lib/notifications'
import { installErrorTracking, startSession, track } from './lib/analytics/track'
import { AREAS, areaOf, areaText, isAreaId, visibleAreas, visibleTabs, type AreaId, type Tab } from './lib/sections'
import { demoMembers, demoStores, demoUsers } from './lib/demo'
import { ADMIN_EMAIL, DEMO, basicStore, supabase, type AppUser, type DocRow, type Member, type StoreRow } from './lib/supabase'
import type { Line } from './lib/quote'
import { useIdleSignOut } from './lib/useIdleSignOut'

// The quote screens carry the PDF library, so they load only when someone opens the Quote tab.
const Builder = lazy(() => import('./Builder'))
const Documents = lazy(() => import('./Documents'))
const Reports = lazy(() => import('./Reports'))
const Tansel = lazy(() => import('./Tansel')) // carries the Tansel packer table, so it loads only when opened
const Closures = lazy(() => import('./Closures')) // operations only: carries the sheet reader
const Transfers = lazy(() => import('./Transfers'))
const Holds = lazy(() => import('./Holds')) // operations only
const George = lazy(() => import('./George')) // the assistant: shows itself only when the server says it is on for this person

type View = 'home' | Tab
const BAR_ORDER: AreaId[] = ['quote', 'order', 'sales', 'stocktake', 'labels', 'transfer'] // which areas get a place in the phone's bottom bar, most used first

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined) // undefined = still checking
  useEffect(() => {
    if (DEMO || !supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  // A temporary password (a new login, or one an admin reset): the person must choose their own before anything else.
  const [mustChange, setMustChange] = useState<boolean | undefined>(undefined) // undefined = still checking
  const userId = session?.user.id
  useEffect(() => {
    if (DEMO || !supabase || !userId) { setMustChange(undefined); return }
    supabase.from('app_users').select('must_change_password').eq('user_id', userId).maybeSingle()
      .then(({ data }) => setMustChange(data?.must_change_password === true))
  }, [userId])

  // Two-step sign-in: once the owner turns it on, admins and operations are asked for the code from their authenticator app (or to set one up). Nothing is asked while it is off.
  const [mfaNeed, setMfaNeed] = useState<'none' | MfaNeed | undefined>(undefined) // undefined = still checking
  const [mfaTick, setMfaTick] = useState(0)
  const token = session?.access_token
  useEffect(() => {
    if (DEMO || !supabase || !userId) { setMfaNeed(undefined); return }
    supabase.rpc('mfa_needed').then(({ data, error }) => setMfaNeed(error ? 'none' : data === 'enrol' || data === 'challenge' ? data : 'none')) // an error (the setting is not installed yet) asks for nothing
  }, [userId, token, mfaTick])

  if (DEMO && location.search.includes('login')) return <Login /> // preview the sign-in screen
  if (DEMO) { const as = new URLSearchParams(location.search).get('as'); return <Shell session={{ user: { email: as ? `${as}@hsw.com.au` : ADMIN_EMAIL } } as Session} /> } // ?as=priya: see the demo as a store manager, not the admin
  if (!supabase) {
    return (
      <main className="login">
        <h1>Setup needed</h1>
        <p>This build has no Supabase connection. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see README).</p>
      </main>
    )
  }
  if (session === undefined) return <main className="container page"><Loading /></main>
  if (!session) return <Login />
  if (mustChange === undefined) return <main className="container page"><Loading /></main>
  if (mustChange) return <ChangePassword />
  if (mfaNeed === undefined) return <main className="container page"><Loading /></main>
  if (mfaNeed !== 'none') return <MfaStep need={mfaNeed} onDone={() => setMfaTick((t) => t + 1)} />
  return <Shell session={session} />
}

function Shell({ session }: { session: Session }) {
  const toast = useToast()
  useIdleSignOut(!DEMO, (m) => toast.info(`This device has been idle. You will be signed out in about ${m} ${m === 1 ? 'minute' : 'minutes'}. Tap or press anything to stay signed in.`))
  const email = (session.user.email ?? '').toLowerCase()
  const isOwner = email === ADMIN_EMAIL // the main admin, always; the only one who adds or removes admins
  const [view, setView] = useState<View>('home') // always Home after sign-in
  const lastKey = `hsw-last-area:${email}`
  const [lastArea, setLastArea] = useState<AreaId | null>(() => { try { const v = localStorage.getItem(lastKey); return isAreaId(v) ? v : null } catch { return null } })
  const [allStores, setAllStores] = useState<StoreRow[] | null>(null)
  const [people, setPeople] = useState<AppUser[] | null>(null) // admin: everyone. everyone else: people in their stores
  const [members, setMembers] = useState<Member[]>([]) // who is in which store, and as what
  const [jump, setJump] = useState<OrderJump | null>(null) // set when the Sales tab sends someone to order an item
  const [refresh, setRefresh] = useState(0) // bumped when an order is saved so Orders reloads
  const [openDoc, setOpenDoc] = useState<DocRow | null>(null) // a quote or invoice being reopened
  const [builderKey, setBuilderKey] = useState(0) // changes to start the builder from blank
  const [salesStart, setSalesStart] = useState<{ storeId: string; code: string } | null>(null) // an item sent to Sales from Price check
  const [seed, setSeed] = useState<Line[] | null>(null) // lines a new quote starts with, from the Tansel finder
  const [docRefresh, setDocRefresh] = useState(0) // bumped when a quote is saved so Documents reloads

  // The tour is shown once per account. The account remembers it (user_metadata), so a new phone or browser does not
  // show it again; the browser copy covers accounts that finished it before this existed.
  const tourKey = `hsw-orders-tour-v1:${email}`
  const seenOnAccount = session.user.user_metadata?.tour_seen === true
  const seenOnDevice = (() => { try { return localStorage.getItem(tourKey) === '1' } catch { return false } })()
  const [tour, setTour] = useState(() => (DEMO ? location.search.includes('tour') : !(seenOnAccount || seenOnDevice)))
  const markSeen = useCallback(() => {
    try { localStorage.setItem(tourKey, '1') } catch { /* ignore */ }
    if (!DEMO && supabase) void supabase.auth.updateUser({ data: { tour_seen: true } })
  }, [tourKey])
  const closeTour = () => { setTour(false); if (!seenOnAccount) markSeen() }

  // Where they signed in: once per sign-in, after the tour so the two never stack. The person is told what is recorded and can say no.
  const [askPlace, placeDialog] = useConfirm()
  useEffect(() => {
    if (tour) return
    void recordSignInPlace(() => askPlace({
      title: 'Share where you are signing in?',
      body: <><p>HSW notes the place you sign in from, so your admin can spot a sign-in that is not you. It is recorded once each time you sign in, with the time, and only admins can see it.</p><p>Your phone or browser will ask you to allow it next. You can say no and carry on as normal.</p></>,
      confirmLabel: 'Share my location', cancelLabel: 'Not now',
    }), email)
  }, [tour, email, askPlace])
  useEffect(() => { if (seenOnDevice && !seenOnAccount) markSeen() }, [seenOnDevice, seenOnAccount, markSeen])

  // Usage log for the admin's Analytics tab: one sign-in per browser session, each tab opened, and any error that reaches the screen.
  useEffect(() => { startSession(); return installErrorTracking() }, [])
  useEffect(() => { track('tab_view', { tab: view === 'new' ? 'quote: new' : view === 'docs' ? 'quote: documents' : view === 'reports' ? 'quote: reports' : view }) }, [view])

  const loadStores = useCallback(async () => {
    if (DEMO) {
      const all = demoStores()
      if (isOwner) return setAllStores(all)
      const me = demoUsers().find((u) => u.email === email)
      const mine = new Set(demoMembers().filter((m) => m.user_id === me?.user_id).map((m) => m.store_id))
      return setAllStores(all.filter((s) => mine.has(s.id)))
    }
    const { data } = await supabase!.from('stores').select('*').order('name')
    setAllStores((data ?? []) as StoreRow[])
  }, [])
  useEffect(() => { loadStores() }, [loadStores])

  const loadPeople = useCallback(async () => {
    if (DEMO) { setMembers(demoMembers()); return setPeople(demoUsers()) }
    const [u, m] = await Promise.all([
      supabase!.from('app_users').select('*').order('full_name'),
      supabase!.from('store_members').select('user_id,store_id,role'),
    ])
    setMembers((m.data ?? []) as Member[])
    setPeople((u.data ?? []) as AppUser[])
  }, [])
  useEffect(() => { loadPeople() }, [loadPeople])

  const me = (people ?? []).find((p) => p.user_id === session.user.id || (DEMO && p.email.toLowerCase() === email)) // the demo has no real user id
  const isAdmin = isOwner || (!!me?.is_admin && me.active) // the database decides the same way (is_admin())
  const active = (allStores ?? []).filter((s) => s.active) // Row Level Security already limits this to the person's own stores
  const multi = isAdmin || active.length > 1 // may pick the store
  const names = Object.fromEntries((people ?? []).map((p) => [p.email.toLowerCase(), p.full_name]))
  const sees = isAdmin || active.length > 0 // quote reports, and who created what: everyone works with their whole store
  const canPay = (storeId: string) => isAdmin || active.some((s) => s.id === storeId) // anyone in the store can take a deposit or payment
  const isOps = isAdmin || (!!me?.is_operations && me.active) // runs store closures (the database decides the same way)
  const noAccess = allStores && people && !isAdmin && !isOps && active.length === 0

  // Stock that operations sends to a store goes to that store's manager (an admin sees every store's).
  const inbox = useMemo(() => active.filter((s) => isAdmin || (members ?? []).some((m) => m.user_id === session.user.id && m.store_id === s.id && m.role === 'manager')), [allStores, members, isAdmin, session.user.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const manages = inbox.length > 0
  const notices = useNotices({ isAdmin, isOps, stores: active, inbox, refreshKey: refresh + docRefresh })
  // A notice's button: straight to the screen, and for the Order tab to the vendor and filter.
  const goTarget = (to: Target) => {
    // Order and Sales are for a store's manager: a notice that points there takes store staff to Documents instead
    const t: Target = !manages && (to.view === 'order' || to.view === 'orders' || to.view === 'sales') ? { view: 'docs' } : to
    if (t.view === 'order' && t.vendor) setJump({ storeId: t.storeId ?? active[0]?.id ?? '', vendor: t.vendor, item: '', show: t.show })
    else setJump(null)
    setView(t.view)
  }
  const goHome = () => { setJump(null); setView('home') }
  const goTab = (t: Tab) => { if (t !== 'order') setJump(null); if (t === 'sales') setSalesStart(null); if (t === 'new') { setOpenDoc(null); setSeed(null); setBuilderKey((k) => k + 1) } setView(t) }
  const quoteFrom = (lines: Line[]) => { setOpenDoc(null); setSeed(lines); setBuilderKey((k) => k + 1); setView('new') }
  const pickArea = (id: AreaId) => {
    try { localStorage.setItem(lastKey, id) } catch { /* ignore */ }
    setLastArea(id)
    setJump(null)
    setSalesStart(null)
    const area = AREAS.find((a) => a.id === id)!
    setView((visibleTabs(area, works, isOps, manages)[0] ?? area.tabs[0]).tab) // the first tab this person can use (an operations person with no store opens Closures, not Order)
  }
  const openDocument = (d: DocRow) => { setOpenDoc(d); setBuilderKey((k) => k + 1); setView('new') }
  const tabBtn = (t: Tab, label: string) => (
    <button key={t} type="button" className="tab" data-tour={t} aria-current={view === t ? 'page' : undefined} onClick={() => goTab(t)}>{label}{t === 'transfers' && waiting > 0 && <span className="tabbadge" role="status" aria-label={`${waiting} to copy into NAV`}>{waiting}</span>}</button>
  )
  const area = view === 'home' ? null : areaOf(view)
  const works = isAdmin || active.length > 0
  // Phones: one bar at the bottom for Home, the scanner and the three areas this person uses most.
  const areas = visibleAreas(isAdmin, works, isOps, manages)
  const barAreas = BAR_ORDER.flatMap((id) => areas.filter((a) => a.id === id)).slice(0, 3)
  const barBtn = (id: AreaId) => { const a = AREAS.find((x) => x.id === id)!; return <button key={id} type="button" aria-current={area?.id === id ? 'page' : undefined} onClick={() => pickArea(id)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[id]} /></svg>{areaText(a, isOps).label}</button> }

  // Transfers waiting for the stores this person manages to answer: the number on the Transfers tab, kept current as requests change.
  const storeKey = inbox.map((s) => s.id).join(',')
  const [waiting, setWaiting] = useState(0)
  useEffect(() => {
    if (!storeKey) { setWaiting(0); return }
    let live = true
    const load = () => { closuresApi.incoming(storeKey.split(',')).then((r) => { if (live) { setWaiting(r.requests.filter((x) => x.status === 'sent').length) } }).catch(() => undefined) }
    load()
    const off = closuresApi.subscribe(load)
    return () => { live = false; off() }
  }, [storeKey])

  return (
    <>
      <header className="topbar">
        <div className="container bar">
          <button type="button" className="logobtn" aria-label="Home" title="Home" onClick={goHome}>
            <img className="logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Howards Storage World" width="120" height="32" />
          </button>
          {area && (
            <nav aria-label="Main" className={visibleTabs(area, works, isOps, manages).length < 2 ? 'solo' : undefined}>
              <button type="button" className="tab tab-home" data-tour="home" onClick={goHome}>Home</button>
              {visibleTabs(area, works, isOps, manages).map((t, _, all) => tabBtn(t.tab, t.tab === 'closures' && all.some((x) => x.tab === 'transfers') ? 'All transfers' : t.label))}
            </nav>
          )}
          <div className="who">
            <span><span className="who-name">{isAdmin ? 'Admin' : isOps && !active.length ? 'Operations' : me?.full_name ?? active[0]?.name ?? ''}</span><small>{email}</small></span>
            {(active.length > 0 || isOps) && <Notifications shown={notices.shown} count={notices.count} urgent={notices.urgent} loading={notices.loading} partial={notices.partial} onHide={notices.hide} onDone={notices.done} onGo={goTarget} onReload={notices.reload} />}
            {works && <button type="button" className="quiet help" aria-label="Take the tour" title="Take the tour" onClick={() => setTour(true)}>?</button>}
            <button type="button" className="quiet" onClick={() => (DEMO ? toast.info('Demo mode: there is no sign-in.') : supabase!.auth.signOut())}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="container page">
        <div className={view === 'home' ? undefined : 'screen'} key={view}>
        {!allStores || (!people && view !== 'order' && view !== 'home') ? <Loading />
          : noAccess ? <p className="note bad">This email is not linked to an active store. Ask the admin ({ADMIN_EMAIL}).</p>
          : view === 'home' ? <Home isAdmin={isAdmin} works={works} isOps={isOps} manages={manages} last={lastArea} onPick={pickArea} name={me?.full_name ?? ''} place={active.length === 1 ? active[0].name : ''} notices={notices.shown} onGo={goTarget} />
          : view === 'new' ? <Suspense fallback={<Loading />}><Builder key={builderKey} seed={seed} email={email} isAdmin={multi} stores={active} openDoc={openDoc} canPay={canPay} onSaved={() => setDocRefresh((r) => r + 1)} onNew={() => goTab('new')} /></Suspense>
          : view === 'docs' ? <Suspense fallback={<Loading />}><Documents isAdmin={multi} showBy={sees} canPay={canPay} names={names} refreshKey={docRefresh} onOpen={openDocument} /></Suspense>
          : view === 'reports' && sees ? <Suspense fallback={<Loading />}><Reports isAdmin={multi} stores={active} names={names} /></Suspense>
          : view === 'order' && manages ? <Order key={jump ? jump.vendor + jump.item + (jump.show ?? '') : 'order'} email={email} isAdmin={isAdmin} multi={inbox.length > 1} stores={inbox} names={names} jump={jump} canManage={(storeId) => isAdmin || (members ?? []).some((m) => m.user_id === session.user.id && m.store_id === storeId && m.role === 'manager')} onSaved={() => setRefresh((r) => r + 1)} />
          : view === 'orders' && manages ? <Orders multi={inbox.length > 1} stores={inbox} names={names} refreshKey={refresh} />
          : view === 'count' ? <StockTake multi={multi} stores={active} canManage={(storeId) => isAdmin || (members ?? []).some((m) => m.user_id === session.user.id && m.store_id === storeId && m.role === 'manager')} />
          : view === 'counts' ? <StockCounts multi={multi} stores={active} names={names} />
          : view === 'labels' ? <Labels stores={active} names={names} />
          : view === 'price' ? <PriceCheck stores={active} multi={multi} onQuote={quoteFrom} onOrder={manages ? (j) => { setJump(j); setView('order') } : undefined} onSales={manages ? (storeId, code) => { setSalesStart({ storeId, code }); setView('sales') } : undefined} />
          : view === 'closures' && isOps ? <Suspense fallback={<Loading />}><Closures names={names} /></Suspense>
          : view === 'holds' && isOps ? <Suspense fallback={<Loading />}><Holds /></Suspense>
          : view === 'transfers' && manages ? <Suspense fallback={<Loading />}><Transfers stores={inbox} multi={inbox.length > 1} names={names} /></Suspense>
          : view === 'tansel' ? <Suspense fallback={<Loading />}><Tansel stores={active} multi={multi} draftKey={`hsw-quote-draft:${email}`} onQuote={quoteFrom} /></Suspense>
          : view === 'sales' && manages ? <Sales key={salesStart ? `${salesStart.storeId}:${salesStart.code}` : 'sales'} start={salesStart} email={email} isAdmin={isAdmin} seesAll={isAdmin} stores={inbox} allStores={isAdmin ? allStores : inbox} onOrder={manages ? (j) => { setJump(j); setView('order') } : undefined} />
          : view === 'analytics' && isAdmin ? <Analytics stores={allStores} people={people ?? []} />
          : view === 'stores' && isAdmin ? <Stores stores={allStores} people={people ?? []} members={members} onChanged={() => { loadStores(); loadPeople() }} />
          : view === 'users' && isAdmin ? <Users stores={allStores} people={people ?? []} members={members} isOwner={isOwner} onChanged={() => { loadStores(); loadPeople() }} />
          : null}
        </div>
      </main>
      {!noAccess && allStores && people && barAreas.length > 0 && (
        <nav className="bottombar" aria-label="Quick">
          <button type="button" aria-current={view === 'home' ? 'page' : undefined} onClick={goHome}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>Home</button>
          {barAreas.slice(0, 1).map((a) => barBtn(a.id))}
          {areas.some((a) => a.id === 'price') && <button type="button" className="scan" aria-label="Price check: scan an item" aria-current={view === 'price' ? 'page' : undefined} onClick={() => pickArea('price')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9v6M12 9v6M16 9v6" /></svg></button>}
          {barAreas.slice(1).map((a) => barBtn(a.id))}
        </nav>
      )}
      {placeDialog}
      {works && <Suspense fallback={null}><George page={view} /></Suspense>}
      {tour && works && allStores && people && <Tour isAdmin={isAdmin} manager={active.length > 0 || isAdmin} orders={manages} onShow={(t) => { if (t === 'home') { if (view !== 'home') goHome() } else if (view !== t) goTab(t) }} onClose={closeTour} />}
    </>
  )
}
