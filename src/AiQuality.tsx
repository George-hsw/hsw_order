import { useMemo, useState } from 'react'
import ProductSizes from './ProductSizes'
import OrderRules from './OrderRules'
import Loading from './Loading'
import { StatTile } from './Charts'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { reveal } from './lib/motion'
import { evaluateAlerts, DEFAULT_ALERTS } from '../supabase/functions/_shared/ai/alerts'
import type { Alert, Health } from '../supabase/functions/_shared/ai/alerts'

interface Dash {
  hours: number; requests: number; outcomes: Record<string, number>; paths: Record<string, number>; confidence: Record<string, number>; guard_layers: Record<string, number>
  by_agent: { agent: string; requests: number; p50_ms: number; p95_ms: number; problems: number; avg_confidence: number | null }[]
  latency: { p50: number | null; p95: number | null; p99: number | null }
  fallbacks: number; cache_hits: number; tokens: number; cost_usd: number; judged: number; ungrounded: number; thumbs_up: number; thumbs_down: number
}
interface TraceRow { trace_id: string; at: string; agent: string; outcome: string; path: string; latency_ms: number; model: string; level: string; confidence: number | null; guard_layer: string; question: string; fell_back: boolean; cached: boolean }
interface SpanRow { seq: number; name: string; started_ms: number; duration_ms: number; status: string; attrs: Record<string, unknown> }

const RANGES = [{ label: 'Last 24 hours', hours: 24 }, { label: 'Last 7 days', hours: 168 }, { label: 'Last 30 days', hours: 720 }]
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '–')
const ms = (n: number | null | undefined) => (n == null ? '–' : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`)
const CHIP: Record<string, string> = { ok: 'paid', blocked: 'warn', denied: 'warn', error: 'bad', degraded: 'warn' }
const OUTCOME_WORD: Record<string, string> = { ok: 'Answered', blocked: 'Held back', denied: 'Not allowed', error: 'Error', degraded: 'Figures only' }
const LEVEL_WORD: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' }

/** Admin only: how the assistant is doing. Counts and timings from the traces (migration 053); no answers or data rows are stored or shown. */
export default function AiQuality({ onBack }: { onBack: () => void }) {
  const [hours, setHours] = useState(24)
  const [open, setOpen] = useState<string | null>(null)
  const data = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const [d, h, t] = await Promise.all([
      supabase.rpc('ai_dashboard', { p_hours: hours }),
      supabase.rpc('ai_health', { p_hours: hours }),
      supabase.from('ai_traces').select('trace_id,at,agent,outcome,path,latency_ms,model,level,confidence,guard_layer,question,fell_back,cached').order('at', { ascending: false }).limit(25),
    ])
    if (d.error) throw new Error(d.error.message)
    return { dash: d.data as Dash, health: (h.error ? null : h.data) as Health | null, traces: (t.data ?? []) as TraceRow[] }
  }, [hours])
  const spans = useLoad(async () => {
    if (!supabase || !open) return [] as SpanRow[]
    const r = await supabase.from('ai_spans').select('seq,name,started_ms,duration_ms,status,attrs').eq('trace_id', open).order('seq')
    return (r.data ?? []) as SpanRow[]
  }, [open])

  const alerts: Alert[] = useMemo(() => (data.data?.health ? evaluateAlerts(data.data.health, Date.now(), { ...DEFAULT_ALERTS, primaryModel: '' }) : []), [data.data])
  const d = data.data?.dash

  return (
    <section className="page">
      <div className="pagehead">
        <h1>AI assistant</h1>
        <div className="actions"><button type="button" className="btn" onClick={onBack}>Back to usage</button></div>
      </div>
      <div className="filters">
        <div className="segmented" role="group" aria-label="Period">
          {RANGES.map((r) => <button key={r.hours} type="button" aria-pressed={hours === r.hours} onClick={() => setHours(r.hours)}>{r.label}</button>)}
        </div>
        <button type="button" className="btn" onClick={data.retry}>Refresh</button>
      </div>

      {data.failed ? (
        <div className="state error" role="alert"><p>Could not load the assistant numbers</p><p className="muted">Has migration 053 been applied, and are you signed in as an admin?</p>
          <div className="actions"><button type="button" className="btn" onClick={data.retry}>Try again</button></div></div>
      ) : data.loading || !d ? <Loading /> : (
        <div className="viz-stack" ref={reveal}>
          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Needs a look</h2><p className="muted">Rules over the counts below. They point at things worth checking.</p></div></div>
            {!alerts.length ? <p className="viz-empty">Nothing needs attention.</p> : (
              <ul className="findings">{alerts.map((a) => <li key={a.id}><span className={`chip ${a.severity === 'critical' ? 'bad' : 'warn'}`}>{a.severity === 'critical' ? 'Look now' : 'Worth a look'}</span><div><p>{a.message}</p></div></li>)}</ul>
            )}
          </section>

          <section className="stats">
            <StatTile label="Questions" value={String(d.requests)} />
            <StatTile label="Typical speed" value={ms(d.latency.p50)} note={`Slowest 1 in 20: ${ms(d.latency.p95)}`} />
            <StatTile label="Held back or failed" value={pct((d.outcomes.blocked ?? 0) + (d.outcomes.error ?? 0) + (d.outcomes.degraded ?? 0) + (d.outcomes.denied ?? 0), d.requests)} note={`${d.outcomes.blocked ?? 0} held back, ${d.outcomes.error ?? 0} ${(d.outcomes.error ?? 0) === 1 ? 'error' : 'errors'}`} />
            <StatTile label="Used a backup model" value={pct(d.fallbacks, d.requests)} />
            <StatTile label="Answered from the cache" value={pct(d.cache_hits, d.requests)} />
            <StatTile label="Cost" value={`$${d.cost_usd.toFixed(2)}`} note={`${d.tokens.toLocaleString('en-AU')} tokens`} />
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>How good the answers are</h2><p className="muted">Confidence is worked out by code from how each answer was made and checked, not by the model.</p></div></div>
            <ul className="findings">
              <li><span className="chip paid">High</span><div><p>{d.confidence.high ?? 0} answers. Worked out from the data by code, fresh, all checks passed.</p></div></li>
              <li><span className="chip">Medium</span><div><p>{d.confidence.medium ?? 0} answers. A model wrote the wording, or the data or manual match was only fair.</p></div></li>
              <li><span className="chip warn">Low</span><div><p>{d.confidence.low ?? 0} answers. Weak evidence: these are held back or replaced.</p></div></li>
              <li><span className="chip">Checked</span><div><p>{d.judged} sampled answers were judged by a second model: {d.ungrounded} were not grounded in the data. {d.thumbs_up} helpful and {d.thumbs_down} not helpful ratings.</p></div></li>
            </ul>
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>By assistant</h2></div></div>
            {!d.by_agent.length ? <p className="viz-empty">No questions in this period.</p> : (
              <ul className="findings">{d.by_agent.map((a) => (
                <li key={a.agent}><span className="chip">{a.agent}</span><div><p>{a.requests} questions, typical {ms(a.p50_ms)}, slowest 1 in 20 {ms(a.p95_ms)}. {a.problems} held back or failed{a.avg_confidence != null ? `, average confidence ${a.avg_confidence}` : ''}.</p></div></li>
              ))}</ul>
            )}
            {Object.keys(d.guard_layers).length > 0 && <p className="muted">Held back by: {Object.entries(d.guard_layers).map(([k, v]) => `${k} ${v}`).join(', ')}.</p>}
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Latest questions</h2><p className="muted">Select one to see where the time went.</p></div></div>
            {!data.data!.traces.length ? <p className="viz-empty">Nothing yet.</p> : (
              <ul className="findings">{data.data!.traces.map((t) => (
                <li key={t.trace_id}>
                  <span className={`chip ${CHIP[t.outcome] ?? ''}`}>{OUTCOME_WORD[t.outcome] ?? t.outcome}</span>
                  <div>
                    <button type="button" className="quiet" aria-expanded={open === t.trace_id} onClick={() => setOpen(open === t.trace_id ? null : t.trace_id)}><b>{t.question || '(no question)'}</b></button>
                    <p>{t.agent || 'no assistant'} · {ms(t.latency_ms)}{t.level ? ` · ${LEVEL_WORD[t.level] ?? t.level} confidence` : ''}{t.guard_layer ? ` · held back by ${t.guard_layer}` : ''}{t.fell_back ? ' · backup model' : ''}{t.cached ? ' · from cache' : ''}</p>
                    {open === t.trace_id && (spans.loading ? <p className="muted">Loading steps</p> : (
                      <ol className="muted">{(spans.data ?? []).map((s) => <li key={s.seq}>{s.name} {ms(s.duration_ms)}{s.status !== 'ok' ? ` (${s.status})` : ''}{s.attrs.tool ? `: ${String(s.attrs.tool)}` : ''}{s.attrs.model ? `: ${String(s.attrs.model)}` : ''}</li>)}</ol>
                    ))}
                  </div>
                  <small>{when(t.at)}</small>
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      )}
      <div className="viz-stack"><OrderRules /><ProductSizes /></div>
    </section>
  )
}
