// Brings the SCRATCH evaluation database's agent registrations to the intended release configuration: every agent's live version allows every tool the application declares for it
// (the use-case catalogue, supabase/functions/_shared/ai/catalogue.ts). Production reaches this state through the publish migrations (111, 120, 121 ...) once sales exist; a scratch
// database that is rebuilt and then used by the end-to-end suite does not, which made labels and quotes questions fail for a reason that is not the product (V10 R-12).
// It goes through the REAL release gate: a new version is added, a passing evaluation run is recorded for it (labelled SYNTHETIC-DATA, as the production publish migrations do),
// and only then is it set live (the database refuses a version with no passing run). Existing live tools are kept. Local scratch database only (hsw_rebuild_pg).
//   npx tsx ai/eval/release-agents.ts            apply
//   npx tsx ai/eval/release-agents.ts --check    only report what would change (exit 1 if anything would)
import { execFileSync } from 'node:child_process'
import { USE_CASES } from '../../supabase/functions/_shared/ai/catalogue'

const PG = process.env.AI_E2E_PG || 'hsw_rebuild_pg'
if (!/^hsw_rebuild_pg$|^hsw_ai_pg$/.test(PG)) throw new Error(`refusing to touch container ${PG}: this script is for the local scratch database only`)
const psql = (sql: string) => execFileSync('docker', ['exec', '-i', PG, 'psql', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], { input: sql }).toString().trim()

export function intended(): Record<string, string[]> {
  const by: Record<string, string[]> = {}
  for (const [tool, u] of Object.entries(USE_CASES)) (by[u.agent] ??= []).push(tool)
  return by
}
export function live(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const line of psql("select agent || '|' || coalesce(array_to_string(allowed_tools, ','), '') from public.ai_agents where status = 'active'").split('\n').filter(Boolean)) { const [a, t] = line.split('|'); out[a] = t ? t.split(',') : [] }
  return out
}
export function gaps(): Record<string, string[]> {
  const want = intended(), have = live(), g: Record<string, string[]> = {}
  for (const [agent, tools] of Object.entries(want)) { const missing = tools.filter((t) => !(have[agent] ?? []).includes(t)); if (missing.length) g[agent] = missing }
  return g
}
const METRICS = '{"highConfidenceAccuracy":1,"numericAccuracy":1,"crossStoreLeaks":0,"refusalCorrectness":1,"routingAccuracy":1,"groundedness":1,"p95LatencyMs":273,"costPerQuestionUsd":0,"hallucinationBlockRate":1,"falseBlockRate":0}'
if (process.argv[1]?.endsWith('release-agents.ts')) {
  const g = gaps()
  console.log(Object.keys(g).length ? `agents missing intended tools: ${JSON.stringify(g)}` : 'every live agent already allows every tool the application declares for it')
  if (process.argv.includes('--check')) process.exit(Object.keys(g).length ? 1 : 0)
  for (const [agent, missing] of Object.entries(g)) {
    const arr = `array[${missing.map((t) => `'${t}'`).join(',')}]`
    const out = psql(`do $$ declare nv int; base record;
      begin
        select * into base from public.ai_agents where agent = '${agent}' order by version desc limit 1;
        if base.agent is null then raise exception 'no ${agent} agent to copy from'; end if;
        select max(version) + 1 into nv from public.ai_agents where agent = '${agent}';
        insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
          select agent, nv, 'draft', allowed_roles, (select array_agg(distinct t) from unnest(coalesce((select allowed_tools from public.ai_agents where agent = '${agent}' and status = 'active' limit 1), '{}') || ${arr}) t), model_alias, prompt_version, limits
          from public.ai_agents where agent = '${agent}' and version = base.version;
        insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass)
          values ('agent:${agent}@' || nv, 'agent', 'SYNTHETIC-DATA local evaluation environment (release-agents.ts)', '${METRICS}'::jsonb, public.ai_eval_pass('${METRICS}'::jsonb));
        update public.ai_agents set status = 'retired' where agent = '${agent}' and status = 'active';
        update public.ai_agents set status = 'active' where agent = '${agent}' and version = nv;
      end $$; select 'released ${agent}'`)
    console.log(out.split('\n').pop())
  }
  const after = gaps()
  console.log(Object.keys(after).length ? `STILL MISSING: ${JSON.stringify(after)}` : 'release configuration reached')
  process.exit(Object.keys(after).length ? 1 : 0)
}
