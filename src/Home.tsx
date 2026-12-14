import { useConfirm } from './Confirm'
import { useToast } from './Toast'
import { DEMO, supabase } from './lib/supabase'
import { areaText, visibleAreas, type AreaId } from './lib/sections'
import type { Notice, Target } from './lib/notifications'

// One simple line drawing for each area, in the same stroke as the other icons (24 x 24, currentColor).
export const ICON: Record<AreaId, string> = {
  quote: 'M7 3h7l5 5v13H7z M14 3v5h5 M10 13h6 M10 17h6',
  order: 'M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8',
  transfer: 'M4 8h13 M13 4l4 4-4 4 M20 16H7 M11 12l-4 4 4 4',
  stocktake: 'M9 4h6l1 2h3v14H5V6h3z M9 13l2 2 4-4',
  price: 'M3 12V4h8l10 10-8 8z M7.5 7.5h.01',
  labels: 'M4 5h7v6H4z M13 5h7v6h-7z M4 13h7v6H4z M13 13h7v6h-7z',
  sales: 'M4 20h16 M7 20v-7 M12 20V6 M17 20v-9',
  admin: 'M4 7h10 M18 7h2 M4 17h2 M10 17h10 M14 5v4 M6 15v4',
}

const NEEDS = 3 // notices listed on Home; the bell holds the rest
const LEVEL = { bad: 'Urgent', warn: 'Check', info: 'For your information' } as const
const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')

/** What opens after sign-in: a greeting, what needs the person today (the same notices as the bell), and one tile for each area they can use. The one they used last is marked. */
export default function Home({ isAdmin, works = true, isOps = false, manages = false, last, onPick, name = '', place = '', notices = [], onGo }: { isAdmin: boolean; works?: boolean; isOps?: boolean; manages?: boolean; last: AreaId | null; onPick: (id: AreaId) => void; name?: string; place?: string; notices?: Notice[]; onGo?: (to: Target) => void }) {
  const [ask, dialog] = useConfirm()
  const toast = useToast()
  const signOutEverywhere = async () => {
    if (DEMO || !supabase) return toast.info('Demo mode: there is no sign-in.')
    if (!(await ask({ title: 'Sign out of every device?', body: 'This phone, this computer and any other device you are signed in on will be signed out. You will need your password to sign in again.', confirmLabel: 'Sign out everywhere', danger: true }))) return
    const { error } = await supabase.auth.signOut({ scope: 'global' })
    if (error) toast.error('Could not sign you out of the other devices. Try again.')
  }
  const now = new Date()
  const first = name.trim().split(/\s+/)[0]
  const today = now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })
  const promo = notices.find((n) => n.key.startsWith('promo:') && n.go)
  const needs = notices.filter((n) => n !== promo && n.go)
  return (
    <div className="homepage">
      <div className="pagehead">
        <div>
          <h1>{greeting(now.getHours())}{first ? `, ${first}` : ''}</h1>
          <p className="muted">{place ? `${place}, ${today}` : today}</p>
        </div>
      </div>
      {promo && onGo && (
        <section className="promocard" aria-label="Promotion">
          <h2>{promo.title}</h2>
          {promo.detail && <p>{promo.detail}</p>}
          <div className="actions"><button type="button" className="btn primary" onClick={() => onGo(promo.go!)}>Open promotions</button></div>
        </section>
      )}
      {needs.length > 0 && onGo && (
        <section className="homeneeds" aria-label="Needs you">
          <h2>Needs you</h2>
          {needs.slice(0, NEEDS).map((n) => (
            <button key={n.key} type="button" className="flagbtn needrow" onClick={() => onGo(n.go!)}>
              <i className={`needdot ${n.level}`} aria-hidden="true" />
              <span><small>{LEVEL[n.level]}, {n.group}</small><b>{n.title}</b></span>
            </button>
          ))}
          {needs.length > NEEDS && <p className="muted">{needs.length - NEEDS} more in the bell.</p>}
        </section>
      )}
      <h2 className="homegoto">Go to</h2>
      <div className="hometiles">
        {visibleAreas(isAdmin, works, isOps, manages).map((a) => (
          <button key={a.id} type="button" className={`flagbtn hometile${last === a.id ? ' last' : ''}`} data-tour={a.id} onClick={() => onPick(a.id)}>
            <span className="tileicon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[a.id]} /></svg>
            </span>
            <b>{areaText(a, isOps).label}</b>
            <span>{areaText(a, isOps).blurb}</span>
            {last === a.id && <small className="muted">Last used</small>}
          </button>
        ))}
      </div>
      <details className="storedetails security">
        <summary>Account security</summary>
        <p className="muted">Lost a phone, or shared your login by mistake? Sign out of every device at once. Devices are also signed out by themselves after 2 hours without use.</p>
        <div className="actions"><button type="button" className="btn" onClick={() => void signOutEverywhere()}>Sign out of every device</button></div>
      </details>
      {dialog}
    </div>
  )
}
