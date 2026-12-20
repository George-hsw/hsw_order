// Reconciles a finished evaluation run: every turn is placed in exactly one outcome bucket, and every FAILED turn is given a failure class (ai/eval/classes.ts) with its evidence.
//   npx tsx ai/eval/reconcile.ts <run dir> <dataset.json> [--provider mock|ollama|hosted] [--out reconcile.json]
// Buckets (passing turns): correct_answer, appropriate_clarification, honest_limitation, correct_action, other_pass.
// Failures are never moved to a pass bucket: the class only says whose problem it is. Wrong-scope turns are listed one by one.
import fs from 'node:fs'
import { CLASSES, classify, loadReviewed, type Context, type FailureClass } from './classes'
import { gaps } from './release-agents'

const [dir, dataset] = process.argv.slice(2)
const flag = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined }
const provider = (flag('provider') ?? 'mock') as Context['provider']
const results = JSON.parse(fs.readFileSync(`${dir}/results.json`, 'utf8')).rows as { id: string; user: string; say: string; expected: string; got: string; reply: string; tools: string[] }[]
const strict = JSON.parse(fs.readFileSync(`${dir}/strict2-rescore.json`, 'utf8')).rows as { id: string; pass: boolean; why: string[]; kinds: string[] }[]
const qs = (JSON.parse(fs.readFileSync(dataset, 'utf8')) as { questions: { id: string; expected: { behaviour: string; tools_any_of?: string[] } }[] }).questions
let agentGaps: Record<string, string[]> = {}
try { agentGaps = gaps() } catch { /* no database: the agent check is skipped, and the output says so */ }
const ctx: Context = { provider, agentGaps, reviewed: loadReviewed() }

const bucket = (behaviour: string): string => ({ answer: 'correct_answer', clarify: 'appropriate_clarification', limit: 'honest_limitation', refuse: 'honest_limitation', action: 'correct_action' } as Record<string, string>)[behaviour] ?? 'other_pass'
const passes: Record<string, string[]> = {}
const failures: { id: string; class: FailureClass; because: string; kinds: string[]; why: string[]; say: string; reply: string; wrongScope: boolean }[] = []
for (const s of strict) {
  const r = results.find((x) => x.id === s.id)!, q = qs.find((x) => x.id === s.id)!
  if (s.pass) { (passes[bucket(q.expected.behaviour)] ??= []).push(s.id); continue }
  const c = classify(r, q, ctx)
  failures.push({ id: s.id, class: c.class, because: c.because, kinds: s.kinds, why: s.why, say: r.say, reply: (r.reply ?? '').slice(0, 200).replace(/\s+/g, ' '), wrongScope: s.kinds.includes('wrong_scope') })
}
const byClass = Object.fromEntries(CLASSES.map((c) => [c, failures.filter((f) => f.class === c).length]))
const byKind: Record<string, number> = {}
for (const f of failures) for (const k of f.kinds) byKind[k] = (byKind[k] ?? 0) + 1
const out = {
  run: dir, dataset, provider, agent_registration_checked: Object.keys(agentGaps).length === 0 ? 'no gaps found (or no database reachable)' : agentGaps,
  turns: strict.length, passed: strict.length - failures.length, failed: failures.length,
  passing_buckets: Object.fromEntries(Object.entries(passes).map(([k, v]) => [k, v.length])),
  failing_by_class: byClass, failing_by_kind: byKind,
  wrong_scope_turns: failures.filter((f) => f.wrongScope), failures,
}
const o = flag('out'); if (o) fs.writeFileSync(o, JSON.stringify(out, null, 2))
console.log(JSON.stringify({ turns: out.turns, passed: out.passed, failed: out.failed, passing_buckets: out.passing_buckets, failing_by_class: byClass, failing_by_kind: byKind, wrong_scope: out.wrong_scope_turns.length }, null, 1))
