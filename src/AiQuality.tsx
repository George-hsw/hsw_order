import { useMemo, useState } from 'react'
import ProductSizes from './ProductSizes'
import OrderRules from './OrderRules'
import SafetyStock from './SafetyStock'
import Procedures from './Procedures'
import AiTone from './AiTone'
import AiUnderstand from './AiUnderstand'
import Loading from './Loading'
import LoadError from './LoadError'
import { ChartCard, ColumnChart, Legend, StatTile } from './Charts'
import { supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { reveal } from './lib/motion'
import { METRIC_WORD, agentWord, byDay, dayLabel, guardWord, latestRuns, metricText, notAnswered, readNewest, subjectWord, voiceSpeed } from './lib/aiDash'
import type { EvalRun, TraceLite, VoiceRow } from './lib/aiDash'
import { THRESHOLDS } from '../supabase/functions/_shared/ai/control'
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
const PANES = [{ id: 'health', label: 'Health' }, { id: 'settings', label: 'Settings' }] as const
type Pane = (typeof PANES)[number]['id']
const CHIP: Record<string, string> = { ok: 'paid', blocked: 'warn', denied: 'warn', error: 'bad', degraded: 'warn' }
const OUTCOME_WORD: Record<string, string> = { ok: 'Answered', blocked: 'Held back', denied: 'Not allowed', error: 'Error', degraded: 'Figures only' }
const LEVEL_WORD: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' }

/** Admin only: how the assistant is doing. Counts and timings from the traces (migration 053); no answers or data rows are stored or shown. */
export default function AiQuality({ onBack }: { onBack: () => void }) {
  const [pane, setPane] = useState<Pane>('health')
  const [hours, setHours] = useState(24)
  const [open, setOpen] = useState<string | null>(null)
  const data = useLoad(async () => {
    if (!supabase) throw new Error('offline')
    const since = new Date(Date.now() - hours * 3_600_000).toISOString()
    const [d, h, t, ev, ag, series, bad, said] = await Promise.all([
      supabase.rpc('ai_dashboard', { p_hours: hours }),
      supabase.rpc('ai_health', { p_hours: hours }),
      supabase.from('ai_traces').select('trace_id,at,agent,outcome,path,latency_ms,model,level,confidence,guard_layer,question,fell_back,cached').order('at', { ascending: false }).limit(25),
      supabase.from('ai_eval_runs').select('id,subject,kind,git_sha,pass,failures,metrics,created_at').order('created_at', { ascending: false }).limit(80),
      supabase.from('ai_agents').select('agent,version,status').order('agent'),
      readNewest<TraceLite>((from, to) => supabase!.from('ai_traces').select('at,latency_ms,outcome').gte('at', since).order('at', { ascending: false }).order('trace_id').range(from, to), 1000, 5000).catch(() => null),
      supabase.from('ai_traces').select('trace_id,at,agent,outcome,latency_ms,guard_layer,question').in('outcome', ['error', 'degraded']).gte('at', since).order('at', { ascending: false }).limit(10),
      supabase.from('ai_audit').select('tool,outcome,detail').in('tool', ['voice', 'speech']).gte('at', since).order('at', { ascending: false }).limit(1000),
    ])
    if (d.error) throw new Error(d.error.message)
    // A part that could not be read is null, never empty: the screen says so instead of reporting that all is well.
    return {
      dash: d.data as Dash, health: h.error ? null : (h.data as Health | null), traces: t.error ? null : ((t.data ?? []) as TraceRow[]),
      runs: ev.error ? null : latestRuns((ev.data ?? []) as EvalRun[]), agents: (ag.error ? [] : ag.data ?? []) as { agent: string; version: number; status: string }[],
      days: series ? byDay(series.rows) : null, daysCut: series?.truncated ?? false,
      voice: said.error ? null : voiceSpeed((said.data ?? []) as VoiceRow[]),
      problems: bad.error ? null : ((bad.data ?? []) as Pick<TraceRow, 'trace_id' | 'at' | 'agent' | 'outcome' | 'latency_ms' | 'guard_layer' | 'question'>[]),
    }
  }, [hours])
  const spans = useLoad(async () => {
    if (!supabase || !open) return [] as SpanRow[]
    const r = await supabase.from('ai_spans').select('seq,name,started_ms,duration_ms,status,attrs').eq('trace_id', open).order('seq')
    if (r.error) throw new Error(r.error.message)
    return (r.data ?? []) as SpanRow[]
  }, [open])

  const alerts: Alert[] = useMemo(() => (data.data?.health ? evaluateAlerts(data.data.health, Date.now(), { ...DEFAULT_ALERTS, primaryModel: '' }) : []), [data.data])
  const d = data.data?.dash
  const missed = notAnswered(d?.outcomes ?? {})

  // Arrow keys move between the two tabs, and focus follows the selection.
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const to: Pane = e.key === 'ArrowLeft' || e.key === 'Home' ? 'health' : 'settings'
    setPane(to)
    document.getElementById(`aitab-${to}`)?.focus()
  }

  return (
    <section>
      <div className="pagehead">
        <h1>AI assistant</h1>
        <div className="actions"><button type="button" className="btn" onClick={onBack}>Back to usage</button></div>
      </div>
      <div className="filters">
        <div className="segmented" role="tablist" aria-label="AI assistant" onKeyDown={onTabKey}>
          {PANES.map((p) => <button key={p.id} type="button" role="tab" id={`aitab-${p.id}`} aria-controls={`aipane-${p.id}`} aria-selected={pane === p.id} tabIndex={pane === p.id ? 0 : -1} onClick={() => setPane(p.id)}>{p.label}</button>)}
        </div>
      </div>

      {/* Both panes stay on the page, so half-typed settings are still there after a look at Health. */}
      <div role="tabpanel" id="aipane-health" aria-labelledby="aitab-health" hidden={pane !== 'health'}>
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
            {!data.data!.health ? <LoadError what="the health check" retry={data.retry} /> : !alerts.length ? <p className="viz-empty">Nothing needs attention.</p> : (
              <ul className="findings">{alerts.map((a) => <li key={a.id}><span className={`chip ${a.severity === 'critical' ? 'bad' : 'warn'}`}>{a.severity === 'critical' ? 'Look now' : 'Worth a look'}</span><div><p>{a.message}</p></div></li>)}</ul>
            )}
          </section>

          <section className="kpis">
            <StatTile label="Questions" value={String(d.requests)} />
            <StatTile label="Typical speed" value={ms(d.latency.p50)} note={`Slowest 1 in 20: ${ms(d.latency.p95)}`} />
            <StatTile label="Held back or failed" value={pct(missed.count, d.requests)} note={missed.note} />
            <StatTile label="Used a backup model" value={pct(d.fallbacks, d.requests)} />
            <StatTile label="Answered from the cache" value={pct(d.cache_hits, d.requests)} />
            <StatTile label="Cost" value={`US$${d.cost_usd.toFixed(2)}`} note={`${d.tokens.toLocaleString('en-AU')} tokens`} />
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Release checks</h2><p className="muted">An assistant version goes live only after a test run passes: right figures, no leaks between stores, made-up figures caught, and fast enough. The database decides pass or fail.</p></div></div>
            {!data.data!.runs ? <LoadError what="the release checks" retry={data.retry} /> : !data.data!.runs.length ? <p className="viz-empty">No test runs recorded yet.</p> : (
              <ul className="findings">{data.data!.runs.map((r) => {
                const live = data.data!.agents.find((a) => `agent:${a.agent}@${a.version}` === r.subject)
                return (
                  <li key={r.subject}>
                    <span className={`chip ${r.pass ? 'paid' : 'bad'}`}>{r.pass ? 'Passed' : 'Failed'}</span>
                    <div>
                      <p><b>{subjectWord(r.subject)}</b>{live ? <span className="muted">, {live.status === 'active' ? 'live now' : live.status}</span> : null}</p>
                      <p className="muted">{METRIC_WORD.map((m) => `${m.label} ${metricText(r.metrics[m.key], m.fmt)}`).join(', ')}.</p>
                      {!r.pass && r.failures.length > 0 && <p className="note bad">{r.failures.join('; ')}</p>}
                    </div>
                    <small>{when(r.created_at)}</small>
                  </li>
                )
              })}</ul>
            )}
            <p className="muted">To pass: figures right {metricText(THRESHOLDS.numericAccuracy, 'pct')}, leaks {THRESHOLDS.crossStoreLeaks}, right assistant at least {metricText(THRESHOLDS.routingAccuracy, 'pct')}, backed by the data at least {metricText(THRESHOLDS.groundedness, 'pct')}, slowest 1 in 20 under {metricText(THRESHOLDS.p95LatencyMs, 'ms')}.</p>
          </section>

          {!data.data!.days ? (
            <section className="sheet viz-card">
              <div className="viz-head"><div><h2>Speed by day</h2></div></div>
              <LoadError what="the daily figures" retry={data.retry} />
            </section>
          ) : (
            <ChartCard title="Speed by day" sub={`Slowest 1 in 20 answers each day, in seconds. The table also lists errors.${data.data!.daysCut ? ' There are too many questions to count them all, so this covers only the newest.' : ''}`}
              legend={<Legend items={[{ tone: 'ty', label: 'Slowest 1 in 20' }]} />}
              table={{ head: ['Day', 'Questions', 'Typical', 'Slowest 1 in 20', 'Errors', 'Held back'], rows: data.data!.days.map((x) => [dayLabel(x.day), x.questions, ms(x.p50), ms(x.p95), x.errors, x.heldBack]) }}>
              {data.data!.days.length ? <ColumnChart label="Slowest 1 in 20 answers each day" cats={data.data!.days.map((x) => dayLabel(x.day))} fmt={(n) => `${n.toFixed(1)} s`} height={208} series={[{ name: 'Slowest 1 in 20', tone: 'ty', values: data.data!.days.map((x) => (x.p95 ?? 0) / 1000) }]} /> : <p className="viz-empty">No questions in this period.</p>}
            </ChartCard>
          )}

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Voice speed</h2><p className="muted">The newest 1,000 voice steps in this period. The time to work out the answer is under Typical speed.</p></div></div>
            {!data.data!.voice ? <LoadError what="the voice figures" retry={data.retry} /> : !data.data!.voice.some((v) => v.tries) ? <p className="viz-empty">No voice use in this period.</p> : (
              <ul className="findings">{data.data!.voice.map((v) => (
                <li key={v.tool}><span className={`chip ${v.failed ? 'warn' : 'paid'}`}>{v.failed ? `${v.failed} failed` : 'Working'}</span><div><p><b>{v.label}</b></p><p className="muted">{v.tries} tries, typical {ms(v.p50)}, slowest 1 in 20 {ms(v.p95)}.</p></div></li>
              ))}</ul>
            )}
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Recent errors</h2><p className="muted">Answers that failed or fell back to figures only. Select one in Latest questions to see where it went wrong.</p></div></div>
            {!data.data!.problems ? <LoadError what="the recent errors" retry={data.retry} /> : !data.data!.problems.length ? <p className="viz-empty">No errors in this period.</p> : (
              <ul className="findings">{data.data!.problems.map((t) => (
                <li key={t.trace_id}><span className={`chip ${CHIP[t.outcome] ?? ''}`}>{OUTCOME_WORD[t.outcome] ?? t.outcome}</span><div><p><b>{t.question || '(no question)'}</b></p><p className="muted">{agentWord(t.agent)}, {ms(t.latency_ms)}{t.guard_layer ? `, held back by ${guardWord(t.guard_layer)}` : ''}</p></div><small>{when(t.at)}</small></li>
              ))}</ul>
            )}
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
                <li key={a.agent}><span className="chip">{agentWord(a.agent)}</span><div><p>{a.requests} questions, typical {ms(a.p50_ms)}, slowest 1 in 20 {ms(a.p95_ms)}. {a.problems} held back or failed{a.avg_confidence != null ? `, average confidence ${a.avg_confidence}` : ''}.</p></div></li>
              ))}</ul>
            )}
            {Object.keys(d.guard_layers).length > 0 && <p className="muted">Held back by: {Object.entries(d.guard_layers).map(([k, v]) => `${guardWord(k)} ${v}`).join(', ')}.</p>}
          </section>

          <section className="sheet viz-card">
            <div className="viz-head"><div><h2>Latest questions</h2><p className="muted">Select one to see where the time went.</p></div></div>
            {!data.data!.traces ? <LoadError what="the latest questions" retry={data.retry} /> : !data.data!.traces.length ? <p className="viz-empty">Nothing yet.</p> : (
              <ul className="findings">{data.data!.traces.map((t) => (
                <li key={t.trace_id}>
                  <span className={`chip ${CHIP[t.outcome] ?? ''}`}>{OUTCOME_WORD[t.outcome] ?? t.outcome}</span>
                  <div>
                    <button type="button" className="quiet" aria-expanded={open === t.trace_id} onClick={() => setOpen(open === t.trace_id ? null : t.trace_id)}><b>{t.question || '(no question)'}</b></button>
                    <p>{agentWord(t.agent)}, {ms(t.latency_ms)}{t.level ? `, ${LEVEL_WORD[t.level] ?? t.level} confidence` : ''}{t.guard_layer ? `, held back by ${guardWord(t.guard_layer)}` : ''}{t.fell_back ? ', backup model' : ''}{t.cached ? ', from cache' : ''}</p>
                    {open === t.trace_id && (spans.failed ? <LoadError what="the steps" retry={spans.retry} /> : spans.loading ? <p className="muted">Loading steps</p> : (
                      <ol className="muted">{(spans.data ?? []).map((s) => <li key={s.seq}>{s.name} {ms(s.duration_ms)}{s.status !== 'ok' ? ` (${s.status})` : ''}{s.attrs.tool ? `: ${String(s.attrs.tool)}` : ''}{s.attrs.chose ? `: understood as ${String(s.attrs.chose)}` : ''}{s.attrs.model ? `: ${String(s.attrs.model)}` : ''}</li>)}</ol>
                    ))}
                  </div>
                  <small>{when(t.at)}</small>
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      )}
      </div>
      <div role="tabpanel" id="aipane-settings" aria-labelledby="aitab-settings" hidden={pane !== 'settings'}>
        <div className="viz-stack"><Procedures /><AiTone /><AiUnderstand /><OrderRules /><SafetyStock /><ProductSizes /></div>
      </div>
    </section>
  )
}
