-- Publishes the labels and quotes supporters that migration 119 added as drafts (labels_waiting, label_help, quote_help). The owner asked for it
-- on 2026-12-15 knowing what the proof is: the metrics below come from the end-to-end suite on a LOCAL database with MADE-UP data and stand-in
-- models ("Newer screens" in supabase/functions/_shared/ai/e2e.test.ts): routing, the figures, the answer check, another store's labels and
-- customer names never shown. They do NOT show how the live models understand real questions; the three new tools are answered by code, not by
-- a model. Undo: select ai_rollback_agent('labels'); select ai_rollback_agent('quotes');
-- Only on a database that already holds sales: a new or empty one keeps the drafts until they are tested there. Safe to re-run.
do $$
declare
  a record;
  v int;
  m jsonb := '{"highConfidenceAccuracy":1,"numericAccuracy":1,"crossStoreLeaks":0,"refusalCorrectness":1,"routingAccuracy":1,"groundedness":1,"p95LatencyMs":273,"costPerQuestionUsd":0,"hallucinationBlockRate":1,"falseBlockRate":0}';
begin
  if not exists (select 1 from public.sales_item_week limit 1) then return; end if;
  for a in select * from (values ('labels', 'labels_waiting'), ('quotes', 'quote_help')) as t(agent, tool) loop
    select version into v from public.ai_agents where agent = a.agent and status = 'draft' and a.tool = any (allowed_tools) order by version desc limit 1;
    if v is null then continue; end if; -- already live, or no draft
    insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass)
      values ('agent:' || a.agent || '@' || v, 'agent', 'SYNTHETIC-DATA local e2e 2026-12-15 (Newer screens)', m, public.ai_eval_pass(m));
    update public.ai_agents set status = 'retired' where agent = a.agent and status = 'active' and version <> v;
    update public.ai_agents set status = 'active' where agent = a.agent and version = v;
  end loop;
end $$;
