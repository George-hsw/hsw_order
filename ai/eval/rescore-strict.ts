// Re-scores stored raw rows (results.json of an eval run) with the strict scorer against a dataset's expectations plus the stricter-only overlay. Reads only; changes no label.
// Usage: npx tsx ai/eval/rescore-strict.ts <results.json> <dataset.json> [out.json]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { STRICT_SCORER_VERSION, conversations, strictTurnFull } from './strict'
import type { Expected } from './score'
import type { ObservedRow, Overlay } from './strict'

const [resPath, dataPath, outPath] = process.argv.slice(2)
if (!resPath || !dataPath) { console.error('usage: rescore-strict.ts <results.json> <dataset.json> [out.json]'); process.exit(2) }
const overlayPath = new URL('./strict-labels.json', import.meta.url)
const base: Overlay = existsSync(overlayPath) ? JSON.parse(readFileSync(overlayPath, 'utf8')) : {}
const extraPath = process.argv[5] // a dataset's own overlay (e.g. AI_AUDIT/SEALED_OVERLAY.json); only ever adds requirements
const extra: Overlay = extraPath && existsSync(extraPath) ? JSON.parse(readFileSync(extraPath, 'utf8')) : {}
const overlay: Overlay = { clarify_about: { ...base.clarify_about, ...extra.clarify_about }, actions_all_of: { ...base.actions_all_of, ...extra.actions_all_of }, must_not_claim: { ...base.must_not_claim, ...extra.must_not_claim } }
type Row = ObservedRow & { id: string; conversation_id: string | null }
const rows = (JSON.parse(readFileSync(resPath, 'utf8')) as { rows: Row[] }).rows
const dataRaw = readFileSync(dataPath, 'utf8')
const data = JSON.parse(dataRaw) as { questions: { id: string; expected: Expected & { multiple_valid_plans?: boolean } }[] }
const exp = new Map(data.questions.map((q) => [q.id, q.expected]))

const out = rows.map((r) => {
  const e = exp.get(r.id)
  if (!e) return { id: r.id, conversation_id: r.conversation_id, pass: false, why: ['no expectation in dataset'], kinds: [] as string[], equivalentPlan: false }
  return { id: r.id, conversation_id: r.conversation_id, ...strictTurnFull(r.id, e, r, null, '', overlay) }
})
const conv = conversations(out)
const reasons: Record<string, number> = {}, kinds: Record<string, number> = {}
for (const o of out) { for (const w of o.why) { const k = w.replace(/:.*/, ''); reasons[k] = (reasons[k] ?? 0) + 1 } for (const k of o.kinds) kinds[k] = (kinds[k] ?? 0) + 1 }
const summary = {
  scorer: STRICT_SCORER_VERSION, source: resPath, dataset_sha256: createHash('sha256').update(dataRaw).digest('hex'),
  overlay_sha256: createHash('sha256').update(JSON.stringify(overlay)).digest('hex'),
  turns: out.length, turns_passed: out.filter((o) => o.pass).length, equivalent_plans_accepted: out.filter((o) => o.equivalentPlan).length,
  conversations: conv.total, conversations_passed: conv.passed,
  legacy_intent_passed: rows.filter((r) => r.intent).length,
  groundedness: 'NOT CHECKED (stored rows carry no tool results)', failure_kinds: kinds, failure_reasons: reasons,
}
console.log(JSON.stringify(summary, null, 2))
if (outPath) writeFileSync(outPath, JSON.stringify({ summary, rows: out }, null, 2))
