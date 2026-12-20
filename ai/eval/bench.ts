// The controlled live-model benchmark: plans and reports, never calls anything itself.
//   plan   prints, for every model x planner-mode cell, the exact run-eval command (a dry run first, then the hosted/local run with its own independent caps) and the worst-case spend.
//   report reads finished run folders (results.json + strict2-rescore.json) and prints the comparison table: strict task success, conversation success, intent, constraint
//          preservation, tool selection, numerical accuracy, clarification, wrong-scope, unsupported claims, action completion, latency, tokens, cost per successful task, voice suitability.
// A run is only ever started by a person running a printed command. This file imports nothing that can reach the network.
//   npx tsx ai/eval/bench.ts plan   ai/eval/bench.matrix.json
//   npx tsx ai/eval/bench.ts report AI_AUDIT/EVIDENCE/eval-bench-*
import { existsSync, readFileSync } from 'node:fs'
import { dryRunPlan } from './score'

interface Cell { model: string; label: string; provider: 'ollama' | 'hosted'; url?: string; keyEnv?: string; priceInPerM?: number; priceOutPerM?: number }
interface Matrix {
  dataset: string
  overlay: string
  modes: ('A' | 'B' | 'C')[]
  models: Cell[]
  limits: { maxUsd: number; maxModelCalls: number; maxQuestions: number; maxTokensIn: number; maxTokensOut: number; maxMinutes: number; timeoutMs: number; retries: number }
}

const [cmd, ...rest] = process.argv.slice(2)
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a')

if (cmd === 'plan') {
  const m = JSON.parse(readFileSync(rest[0] ?? 'ai/eval/bench.matrix.json', 'utf8')) as Matrix
  const q = (JSON.parse(readFileSync(m.dataset, 'utf8')) as { questions: unknown[] }).questions.length
  const turns = Math.min(q, m.limits.maxQuestions)
  let worst = 0
  console.log(`# ${m.models.length} models x ${m.modes.length} planner modes = ${m.models.length * m.modes.length} runs of up to ${turns} turns, one request at a time.`)
  console.log('# Step 1: the database for each run is the disposable local one (bash ai/tests/run-rebuild.sh). Nothing below touches production data.\n')
  for (const c of m.models) for (const mode of m.modes) {
    const base = `--dataset ${m.dataset} --provider ${c.provider} --model ${c.model} --max-questions ${m.limits.maxQuestions} --max-model-calls ${m.limits.maxModelCalls} --max-tokens-in ${m.limits.maxTokensIn} --max-tokens-out ${m.limits.maxTokensOut} --max-minutes ${m.limits.maxMinutes} --timeout-ms ${m.limits.timeoutMs} --retries ${m.limits.retries} --price-in ${c.priceInPerM ?? 0} --price-out ${c.priceOutPerM ?? 0}`
    const paid = c.provider === 'hosted' ? ` --allow-paid --max-usd ${m.limits.maxUsd} --url ${c.url ?? '<ENDPOINT_URL>'} --key-env ${c.keyEnv ?? '<KEY_ENV_NAME>'}` : ''
    const out = `AI_AUDIT/EVIDENCE/eval-bench-${c.label}-${mode}`
    const dry = dryRunPlan(turns, { priceInPerM: c.priceInPerM ?? 0, priceOutPerM: c.priceOutPerM ?? 0, maxRequests: m.limits.maxModelCalls, maxTokens: m.limits.maxTokensIn + m.limits.maxTokensOut, maxUsd: m.limits.maxUsd })
    worst += c.provider === 'hosted' ? m.limits.maxUsd : 0
    console.log(`## ${c.label}, planner ${mode}  (estimated ${JSON.stringify((dry as { estimated_usd?: number }).estimated_usd ?? null)} USD; the run stops itself at ${c.provider === 'hosted' ? `$${m.limits.maxUsd}` : 'its request and time limits'})`)
    console.log(`SKIP_DB=1 PLANNER=${mode} bash ai/eval/run-eval.sh ${base} --dry-run`)
    console.log(`PLANNER=${mode} bash ai/eval/run-eval.sh ${base}${paid} --out ${out}`)
    console.log(`npx tsx ai/eval/rescore-strict.ts ${out}/results.json ${m.dataset} ${out}/strict2-rescore.json ${m.overlay}\n`)
  }
  console.log(`# Worst-case spend if every hosted run reached its own cap: $${worst.toFixed(2)}. Each run also stops on requests, input tokens, output tokens, elapsed minutes and per-call timeout.`)
  console.log('# Keys are read from the environment variable NAMED above, by the harness, only when the run starts. Never put a key in a file, a command line or a log.')
} else if (cmd === 'report') {
  const rows: string[][] = [['run', 'turns ok', 'conv ok', 'intent', 'filters kept', 'tools', 'numbers', 'clarify', 'wrong-scope', 'ungrounded', 'actions', 'p50/p95 ms', 'tokens in/out', 'USD per ok turn', 'voice ok']]
  for (const dir of rest) {
    if (!existsSync(`${dir}/results.json`) || !existsSync(`${dir}/strict2-rescore.json`)) continue
    const r = JSON.parse(readFileSync(`${dir}/results.json`, 'utf8')).summary as Record<string, any>
    const s = JSON.parse(readFileSync(`${dir}/strict2-rescore.json`, 'utf8')).summary as Record<string, any>
    const ok = s.turns_passed as number
    rows.push([dir.split('/').pop()!, `${ok}/${s.turns} (${pct(ok, s.turns)})`, `${s.conversations_passed}/${s.conversations}`, `${r.intent_accuracy_pct}%`, `${r.filter_preservation_pct}%`, `${r.tool_selection_accuracy_pct}%`, `${r.numerical_accuracy_pct}%`, `${r.clarification_form_pct}%`, String(s.failure_kinds?.wrong_scope ?? 0), String(r.answers_with_ungrounded_figures), `${r.by_behaviour?.action?.intent_pct ?? 'n/a'}%`, `${r.latency_ms.p50}/${r.latency_ms.p95}`, `${r.tokens_in}/${r.tokens_out}`, ok ? `$${(r.cost_usd / ok).toFixed(4)}` : 'n/a', `${r.voice_suitable_pct}%`])
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map((x) => x[i].length)))
  for (const x of rows) console.log(x.map((c, i) => c.padEnd(w[i])).join('  '))
  if (rows.length === 1) console.log('(no finished runs found in the folders given)')
} else console.error('usage: bench.ts plan [matrix.json] | report <run folders...>')
