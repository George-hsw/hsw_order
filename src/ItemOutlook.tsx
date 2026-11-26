import { useMemo } from 'react'
import { StatTile } from './Charts'
import { askGeorge, useGeorgeAvailable } from './lib/ai/ask'
import { HORIZON, METHOD_TEXT, outlook, pickMethod } from './lib/forecast'
import { MIN_WEEKS, type Rates } from './lib/insights'

/**
 * What to expect from this item over the next 13 weeks at this store: units a week, 13-week units and how long today's stock lasts, from the weeks of
 * sales already loaded. Plain arithmetic (src/lib/forecast.ts), with how far off it would have been on this store's own history. It carries the recent
 * rate forward: there is no seasonal lift until a year of sales is loaded, and it says so.
 */
export default function ItemOutlook({ code, inventory, moq, rates }: { code: string; inventory: number; moq: number; rates: Rates }) {
  const george = useGeorgeAvailable()
  const history = rates.history?.get(code) ?? []
  // How the method would have done on every item this store sells: one figure for the whole store, worked out once per store.
  const picked = useMemo(() => pickMethod([...(rates.history?.values() ?? [])]), [rates])
  const o = outlook(history, picked.method, { inventory, qty_on_po: 0 }, 4, moq)

  if (!o) return (
    <section className="sheet viz-card">
      <div className="viz-head"><div><h2>Next 13 weeks</h2><p className="muted">An outlook needs at least {MIN_WEEKS} weeks of item sales loaded for this store ({history.length} so far).</p></div></div>
    </section>
  )
  const weeksText = (n: number) => `${n} ${n === 1 ? 'week' : 'weeks'}`
  const lasts = o.runsOutIn === null ? 'not selling' : o.runsOutIn === 0 ? 'under 1 week' : weeksText(o.runsOutIn)
  const error = picked.wape === null ? null : Math.round(picked.wape * 100)
  const bias = picked.bias === null || Math.abs(picked.bias) < 0.05 ? null : picked.bias > 0 ? 'too high' : 'too low'
  return (
    <section className="sheet viz-card">
      <div className="viz-head">
        <div><h2>Next 13 weeks</h2><p className="muted">What to expect at this store if sales carry on at the recent rate, from {weeksText(Math.min(history.length, 13))} of sales.</p></div>
        {george && <button type="button" className="btn" onClick={() => askGeorge(`What is the outlook for item ${code}?`)}>Ask George about this item</button>}
      </div>
      <div className="kpis">
        <StatTile label="Expected a week" value={`${Number.isInteger(o.rate) ? o.rate : o.rate.toFixed(1)} units`} ly={`Using ${METHOD_TEXT[o.method]}`} />
        <StatTile label={`Over ${HORIZON} weeks`} value={`${o.next13} units`} />
        <StatTile label="Stock now lasts" value={lasts} ly={`${inventory} in stock; on order is not counted here`} />
      </div>
      <p className="note muted">This carries the recent rate forward with no seasonal lift, because only {weeksText(history.length)} of sales are loaded.{error !== null && ` Looking back over this store's own items, it would have been out by about ${error}% over a 4-week stretch${bias ? `, usually ${bias}` : ''}.`}</p>
    </section>
  )
}
