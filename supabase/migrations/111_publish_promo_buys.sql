-- Publishes George's order supporter with "Best promo buys" (the orders draft that migration 108 added, with promo_buys). The owner asked for it
-- on 2026-12-09 knowing what the proof is: the metrics below come from the end-to-end suite on a LOCAL database with MADE-UP data and stand-in
-- models ("Best promo buys" in supabase/functions/_shared/ai/e2e.test.ts): routing, the figures, the answer check, other stores and staff
-- never seeing a cost. They do NOT show how the live models understand real questions. Undo: select ai_rollback_agent('orders');
-- Only on a database that already holds sales: a new or empty one keeps the draft until it is tested there. Safe to re-run.
do $$
declare
  v int;
  m jsonb := '{"highConfidenceAccuracy":1,"numericAccuracy":1,"crossStoreLeaks":0,"refusalCorrectness":1,"routingAccuracy":1,"groundedness":1,"p95LatencyMs":316,"costPerQuestionUsd":0,"hallucinationBlockRate":1,"falseBlockRate":0}';
begin
  if not exists (select 1 from public.sales_item_week limit 1) then return; end if;
  select version into v from public.ai_agents where agent = 'orders' and status = 'draft' and 'promo_buys' = any (allowed_tools) order by version desc limit 1;
  if v is null then return; end if; -- already live, or no draft
  insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass)
    values ('agent:orders@' || v, 'agent', 'SYNTHETIC-DATA local e2e 2026-12-09 (Best promo buys)', m, public.ai_eval_pass(m));
  update public.ai_agents set status = 'retired' where agent = 'orders' and status = 'active' and version <> v;
  update public.ai_agents set status = 'active' where agent = 'orders' and version = v;
end $$;
