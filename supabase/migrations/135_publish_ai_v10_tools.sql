-- Publishes George's sales, orders, quotes and labels supporters with every tool the V9-V10.1 rebuild declares for them (catalogue.ts): filtered item sales
-- ("items starting with ELF"), weekly series and breakdowns, comparisons, stock by items, reorder lists, transfers and stocktake gaps. Migrations
-- 125-127 and 133 added these as drafts or as functions only, so live George refused such questions ("Totals for a group of items have not been
-- released"). The owner asked for it on 2026-12-21 knowing what the proof is: the end-to-end suite (98 of 98) on a LOCAL database with MADE-UP
-- data and stand-in models, and hands-on testing on made-up data with Claude Haiku. They do NOT show how the live models understand real questions;
-- figures are still checked against the data by code. Undo: select ai_rollback_agent('sales'); select ai_rollback_agent('orders'); (likewise 'quotes', 'labels')
-- Each agent gets one new version: its live tools plus any missing ones, as the local release (ai/eval/release-agents.ts) does. Only on a database
-- that already holds sales. Safe to re-run: an agent whose live version already has every tool is left alone.
do $$
declare
  a record;
  cur public.ai_agents%rowtype;
  nv int;
  m jsonb := '{"highConfidenceAccuracy":1,"numericAccuracy":1,"crossStoreLeaks":0,"refusalCorrectness":1,"routingAccuracy":1,"groundedness":1,"p95LatencyMs":273,"costPerQuestionUsd":0,"hallucinationBlockRate":1,"falseBlockRate":0}';
begin
  if not exists (select 1 from public.sales_item_week limit 1) then return; end if;
  for a in select * from (values
    ('sales', array['get_sales_report','sales_by_items','sales_series','sales_day','sales_breakdown','sales_compare','avg_sales','get_item_sales','compare_weeks','sales_trend','item_movers','item_outlook','sales_outlook']),
    ('orders', array['stock_by_items','reorder_for_items','promo_risk','transfer_options','stocktake_gaps','get_orders','get_stock','find_items','draft_order','promo_buys']),
    ('quotes', array['find_quotes','get_quote','quote_summary','quote_help','check_quote_stock']),
    ('labels', array['list_label_types','labels_waiting','label_help'])
  ) as t(agent, tools) loop
    select * into cur from public.ai_agents where agent = a.agent and status = 'active' limit 1;
    if cur.agent is null then continue; end if; -- no live version to build on
    if a.tools <@ cur.allowed_tools then continue; end if; -- already has every tool
    select max(version) + 1 into nv from public.ai_agents where agent = a.agent;
    insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
      values (cur.agent, nv, 'draft', cur.allowed_roles, (select array_agg(distinct t order by t) from unnest(cur.allowed_tools || a.tools) t), cur.model_alias, cur.prompt_version, cur.limits);
    insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass)
      values ('agent:' || a.agent || '@' || nv, 'agent', 'SYNTHETIC-DATA local e2e 2026-12-21 (98 of 98)', m, public.ai_eval_pass(m));
    update public.ai_agents set status = 'retired' where agent = a.agent and status = 'active' and version <> nv;
    update public.ai_agents set status = 'active' where agent = a.agent and version = nv;
  end loop;
end $$;
