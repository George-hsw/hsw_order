-- Yesterday's sales, this period against the one before (and where the change came from), and the discrepancies of the latest stocktake. These tools read tables and functions
-- that already exist (store_day, stock_counts, stock_count_lines, ai_sales_series), under the caller's own row-level security, so there is no new function here: only the next versions
-- of the sales and orders supporters, as DRAFTS behind the release gate (059). The live versions are not touched.
-- A draft that migration 126 already made is extended in place (a draft may change); otherwise one is derived from whatever is live.
-- Undo: select ai_rollback_agent('sales'); select ai_rollback_agent('orders');
update public.ai_agents
   set allowed_tools = array(select distinct unnest(allowed_tools || array['sales_day', 'sales_compare']))
 where agent = 'sales' and status = 'draft' and not ('sales_compare' = any (allowed_tools)) and 'sales_series' = any (allowed_tools);
update public.ai_agents
   set allowed_tools = array(select distinct unnest(allowed_tools || array['stocktake_gaps', 'transfer_options', 'promo_risk']))
 where agent = 'orders' and status = 'draft' and not ('transfer_options' = any (allowed_tools)) and 'stock_by_items' = any (allowed_tools);

insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'sales'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['sales_by_items', 'sales_series', 'sales_day', 'sales_compare'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'sales' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'sales' and 'sales_compare' = any (x.allowed_tools) and x.status in ('active', 'draft'));
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'orders'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['stock_by_items', 'reorder_for_items', 'stocktake_gaps', 'transfer_options', 'promo_risk'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'orders' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'orders' and 'transfer_options' = any (x.allowed_tools) and x.status in ('active', 'draft'));
