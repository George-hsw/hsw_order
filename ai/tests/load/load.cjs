// Load and isolation test for George's backend: 30 synthetic stores, 150 synthetic users, rising concurrency, simple and complex questions.
// It calls the stand-in backend (ui-server.ts: the real handler, orchestrator, tools and RLS through PostgREST, a provider stub) over HTTP. LOCAL ONLY.
// What is measured is the backend we own (handler + tools + PostgREST + Postgres); the provider stub answers instantly, so no model latency is in these numbers.
// Usage: node ai/tests/load/load.cjs     Output: AI_AUDIT/EVIDENCE/load-results.json
const { createHmac } = require('node:crypto')
const { execSync, exec } = require('node:child_process')
const execP = require('node:util').promisify(exec)
const fs = require('node:fs')
const path = require('node:path')

const API = process.env.UI_API ?? 'http://localhost:54350'
const SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const PG = 'hsw_rebuild_pg'
const LEVELS = (process.env.LOAD_LEVELS ?? '10,25,50,100').split(',').map(Number)
const PER_LEVEL = Number(process.env.LOAD_REQUESTS ?? 300)
const TIMEOUT_MS = 30000
const out = path.resolve(__dirname, '../../../AI_AUDIT/EVIDENCE/load-results.json')

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (sub, email) => { const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }
const pad = (n, w) => String(n).padStart(w, '0')
const users = []
for (let n = 1; n <= 30; n++) for (let k = 1; k <= 5; k++) users.push({ n, k, token: jwt(`20000000-0000-0000-${pad(n, 4)}-${pad(k, 12)}`, `load${pad(n, 2)}_${k}@test.local`) })

const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2 })
// Simple: one lookup, a code-written answer. Complex: restricted item filters and a chart series (more queries, more code). expect() is the store-specific check.
const QUESTIONS = [
  { kind: 'simple', q: () => 'My reminders', total: null },
  { kind: 'simple', q: () => 'Items with less than two weeks of stock', total: null },
  { kind: 'complex', q: () => 'What are the sales of items starting with ELF over the last 8 weeks?', total: (n) => n * 800 },
  { kind: 'complex', q: () => 'Sales of items starting with ABC over the last 8 weeks with fewer than 25 on hand', total: (n) => n * 400 },
  { kind: 'complex', q: () => 'Chart of weekly sales by category', total: (n) => n * 1200 },
]
// Store-role staff cannot see sales under row-level security: their correct answer is the plain "no item sales loaded" and no dollar figure at all (checked here, and it also counts as a leak if any total shows).
// A leak is another store's total for THE SAME question appearing in this user's answer (totals of different questions can coincide, so each question is checked on its own).
const leakOf = (u, spec, raw) => { if (!spec.total) return 0; for (let n = 1; n <= 30; n++) if (n !== u.n && spec.total(n) !== spec.total(u.n) && raw.includes(money(spec.total(n)))) return n; return 0 }

async function one(user, spec) {
  const t0 = performance.now()
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const r = await fetch(`${API}/functions/v1/ai-chat`, { method: 'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ message: spec.q(), page: 'planner' }), signal: ctl.signal })
    const raw = await r.text(); const ms = performance.now() - t0
    const ev = [...raw.matchAll(/^data: (.+)$/gm)].map((m) => { try { return JSON.parse(m[1]) } catch { return {} } })
    const text = ev.filter((e) => e.type === 'token').map((e) => e.text).join(' ')
    const errored = ev.some((e) => e.type === 'error') || r.status >= 500 || !ev.some((e) => e.type === 'end')
    const leak = leakOf(user, spec, raw)
    return { ms, ok: r.status === 200 && !errored, correct: spec.total ? (user.k <= 2 ? raw.includes(money(spec.total(user.n))) : /no item sales loaded|not .*available|cannot/i.test(text) && !/\$\d/.test(text)) : text.length > 0 || ev.some((e) => e.type === 'tool_end'), leak, status: r.status, kind: spec.kind, q: spec.q(), role: user.k <= 2 ? 'manager' : 'staff', sample: text.slice(0, 90), timeout: false }
  } catch (e) { return { ms: performance.now() - t0, ok: false, correct: false, leak: 0, status: 0, kind: spec.kind, timeout: e.name === 'AbortError', err: String(e.message).slice(0, 80) } } finally { clearTimeout(timer) }
}
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10 }
const sql = (q) => execSync(`docker exec -i ${PG} psql -At -U postgres -c "${q.replace(/"/g, '\\"')}"`).toString().trim()
// asynchronous: a blocking call here would stall the load generator itself and inflate every latency in the report
const stats = async () => { try { return (await execP(`docker stats --no-stream --format "{{.Name}} {{.CPUPerc}} {{.MemUsage}}" ${PG} hsw_rebuild_rest`)).stdout.trim().split('\n') } catch { return [] } }
const server = () => fetch(`${API}/__stats`).then((r) => r.json()).catch(() => null)

async function level(c) {
  const jobs = Array.from({ length: PER_LEVEL }, (_, i) => ({ user: users[(i * 7 + c) % users.length], spec: QUESTIONS[i % QUESTIONS.length] }))
  const db0 = sql("select xact_commit, blks_hit, blks_read, tup_returned from pg_stat_database where datname = 'postgres'").split('|').map(Number)
  const s0 = await server(); const t0 = performance.now(); let next = 0; const res = []; const peak = { rss: 0, cpu: [] }
  const sampler = setInterval(async () => { const s = await server(); if (s) peak.rss = Math.max(peak.rss, s.rss); peak.cpu.push(await stats()) }, 3000)
  await Promise.all(Array.from({ length: c }, async () => { for (;;) { const i = next++; if (i >= jobs.length) return; res.push(await one(jobs[i].user, jobs[i].spec)) } }))
  clearInterval(sampler)
  const wall = (performance.now() - t0) / 1000
  const s1 = await server(); const db1 = sql("select xact_commit, blks_hit, blks_read, tup_returned from pg_stat_database where datname = 'postgres'").split('|').map(Number)
  const by = (kind) => res.filter((r) => r.kind === kind && r.ok).map((r) => r.ms)
  const all = res.filter((r) => r.ok).map((r) => r.ms)
  const cpuPeak = (name) => Math.max(0, ...peak.cpu.flat().filter((l) => l.startsWith(name)).map((l) => parseFloat(l.split(' ')[1])))
  return {
    concurrency: c, requests: res.length, seconds: Math.round(wall * 10) / 10, throughput_rps: Math.round((res.length / wall) * 10) / 10,
    errors: res.filter((r) => !r.ok && !r.timeout).length, timeouts: res.filter((r) => r.timeout).length, error_rate_pct: Math.round((res.filter((r) => !r.ok).length / res.length) * 1000) / 10,
    wrong_answers: res.filter((r) => r.ok && !r.correct).length,
    wrong_by_question_and_role: Object.entries(res.filter((r) => r.ok && !r.correct).reduce((m, r) => { const k = `${r.role}: ${r.q.slice(0, 40)} -> ${r.sample}`; m[k] = (m[k] || 0) + 1; return m }, {})).map(([k, v]) => `${v} x ${k}`), cross_store_leaks: res.filter((r) => r.leak).length,
    ms: { all: { p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99), max: pct(all, 100) }, simple: { p50: pct(by('simple'), 50), p95: pct(by('simple'), 95), p99: pct(by('simple'), 99) }, complex: { p50: pct(by('complex'), 50), p95: pct(by('complex'), 95), p99: pct(by('complex'), 99) } },
    db: { transactions: db1[0] - db0[0], buffer_hit_pct: Math.round((100 * (db1[1] - db0[1])) / Math.max(1, db1[1] - db0[1] + db1[2] - db0[2]) * 10) / 10, rows_read: db1[3] - db0[3], connections_peak: Number(sql('select count(*) from pg_stat_activity')) },
    resources: { stand_in_backend_rss_mb: Math.round(peak.rss / 1048576), stand_in_backend_cpu_s: s1 && s0 ? Math.round(((s1.cpuUserMs + s1.cpuSystemMs - s0.cpuUserMs - s0.cpuSystemMs) / 1000) * 10) / 10 : null, postgres_cpu_peak_pct: cpuPeak(PG), postgrest_cpu_peak_pct: cpuPeak('hsw_rebuild_rest') },
  }
}

async function main() {
  const rows = Number(sql("select count(*) from public.store_members where store_id::text like '10000000-%'"))
  if (rows < 150) { console.error('load data missing: run `docker exec -i hsw_rebuild_pg psql -U postgres < ai/tests/load/seed.sql`'); process.exit(2) }
  console.log(`30 stores, ${users.length} users, ${PER_LEVEL} requests per level, levels ${LEVELS.join(', ')}`)
  const results = []
  await one(users[0], QUESTIONS[2]) // warm the plan caches; not counted
  // what one question costs the database: the calls the handler makes, counted one question at a time (a manager of store 4)
  const profile = {}
  for (const spec of QUESTIONS) { await fetch(`${API}/__calls?reset=1`); await one(users[15], spec); const c = await (await fetch(`${API}/__calls`)).json(); profile[spec.q()] = { total_calls: Object.values(c).reduce((a, b) => a + b, 0), by_call: c } }
  for (const c of LEVELS) { const r = await level(c); results.push(r); console.log(`c=${c}: ${r.throughput_rps} rps, p50 ${r.ms.all.p50} ms, p95 ${r.ms.all.p95} ms, p99 ${r.ms.all.p99} ms, errors ${r.errors}, timeouts ${r.timeouts}, wrong ${r.wrong_answers}, leaks ${r.cross_store_leaks}`) }
  // what the backend itself recorded for these requests: the tool (database) share of each request, the mocked model share separately
  let traces = null
  try { traces = sql("select count(*), round(avg(latency_ms)), round(avg(tool_ms)), round(avg(model_ms)), percentile_cont(0.95) within group (order by latency_ms)::int, percentile_cont(0.95) within group (order by tool_ms)::int from public.ai_traces where user_id::text like '20000000-%'").split('|') } catch { /* migration 129 not applied */ }
  const report = { at: new Date().toISOString(), stores: 30, users: users.length, requests_per_level: PER_LEVEL, db_calls_per_question: profile, note: 'Synthetic: local stand-in backend, instant provider stub, one machine shared with the load generator. Not a production capacity claim.', results, server_side_traces: traces ? { traces: Number(traces[0]), avg_total_ms: Number(traces[1]), avg_tool_ms: Number(traces[2]), avg_model_ms_mocked: Number(traces[3]), p95_total_ms: Number(traces[4]), p95_tool_ms: Number(traces[5]) } : null }
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(report, null, 2))
  const bad = results.some((r) => r.wrong_answers || r.cross_store_leaks)
  console.log(bad ? 'ISOLATION OR CORRECTNESS FAILURE' : 'no cross-store leak, every answer matched its own store'); process.exit(bad ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })
