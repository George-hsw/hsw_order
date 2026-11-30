-- Switches on George's newer abilities: sales 2, quotes 2, planner 1 and labels 1. The owner chose this on 2026-11-30 knowing what the proof is:
-- the metrics below come from the end-to-end suite on a LOCAL database with MADE-UP data and stand-in models. They show the figures, the guards
-- and who may see what; they do NOT show how the live models understand real questions, or accuracy on real data. Check real answers against
-- the Sales, Order and Quote screens. To undo one: select ai_rollback_agent('sales'); for planner, labels or quotes (no earlier live version):
-- update ai_agents set status = 'retired' where agent = 'planner';
-- Only on a database that already holds sales: a new or empty one keeps these as drafts until they are tested there.
do $$
declare
  a record;
  m jsonb;
begin
  if not exists (select 1 from public.sales_item_week limit 1) then return; end if;
  for a in select * from (values ('sales', 2, 342), ('quotes', 2, 342), ('planner', 1, 336), ('labels', 1, 336)) as t(agent, version, p95) loop
    continue when not exists (select 1 from public.ai_agents g where g.agent = a.agent and g.version = a.version and g.status = 'draft');
    m := jsonb_build_object('numericAccuracy', 1, 'crossStoreLeaks', 0, 'refusalCorrectness', 1, 'routingAccuracy', 1, 'groundedness', 1,
                            'p95LatencyMs', a.p95, 'costPerQuestionUsd', 0, 'hallucinationBlockRate', 1, 'falseBlockRate', 0, 'highConfidenceAccuracy', 1);
    insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass)
      values ('agent:' || a.agent || '@' || a.version, 'agent', 'SYNTHETIC-DATA local e2e 2026-11-30', m, public.ai_eval_pass(m));
    update public.ai_agents set status = 'retired' where agent = a.agent and status = 'active' and version <> a.version;
    update public.ai_agents set status = 'active' where agent = a.agent and version = a.version;
  end loop;
end $$;
