-- George: sales of a FILTERED set of items (a code prefix and/or words in the description), over a set of weeks, with stock and incoming joined once.
-- Why: "sales of items starting with ELF over the last 8 weeks" was answered with store-wide weekly totals because no query could filter items (AI_AUDIT, failure 2).
-- Additive. Runs as the caller (security invoker), so row-level security decides whose sales are counted, and ai_ok() still gates it, like ai_sales_report (084).
--
--   p_weeks            fiscal week keys (fy * 100 + week) to add up; the caller resolves them from the trading calendar and says which are not loaded
--   p_prefix           literal code prefix, case-insensitive (starts_with: no wildcard is ever read from the text)
--   p_description      literal words in the description, case-insensitive (strpos: % and _ are ordinary characters)
--   p_stock_below      keep items whose current stock is BELOW this (5 keeps 4, not 5)
--   p_stock_at_most    keep items whose current stock is at most this
--   p_exclude_on_order drop items with anything on a purchase order
--   p_no_sales         the other way round: the store's eligible items matching the filter that sold nothing (or netted to zero) in the weeks
--   p_limit            rows returned (at most 1000); the totals cover EVERY match, never just the rows returned
-- Sales are added up per item BEFORE the stock join, and store_stock is joined once by store and item, so nothing is counted twice.
-- Items that no longer exist in the catalogue still count (the catalogue is only a fallback for the description). The amounts are the uploaded
-- net sales and quantities with returns as signed; their GST treatment is whatever the Power BI upload holds (not changed here).
create or replace function public.ai_item_sales_filtered(
  p_weeks int[], p_store uuid, p_prefix text default null, p_description text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null,
  p_exclude_on_order boolean default false, p_no_sales boolean default false, p_limit int default 200)
returns table (item_code text, description text, qty numeric, net_sales numeric, inventory numeric, qty_on_po numeric, had_rows boolean, matched bigint, total_qty numeric, total_sales numeric)
language sql stable security invoker set search_path = public as $$
  with sales as (
    select w.item_code, sum(w.qty) as qty, sum(w.net_sales) as net_sales, max(nullif(w.description, '')) as description
      from public.sales_item_week w
     where p_store is not null and w.store_id = p_store and w.wk = any (p_weeks) and public.ai_ok()
     group by w.item_code
  ), pool as (
    select s.item_code, s.qty, s.net_sales, s.description, true as had_rows
      from sales s where not p_no_sales
    union all
    select st.item_code, coalesce(s.qty, 0), coalesce(s.net_sales, 0), s.description, (s.item_code is not null)
      from public.store_stock st
      join public.items i on i.code = st.item_code and not coalesce(i.blocked, false)
      left join sales s on s.item_code = st.item_code
     where p_no_sales and p_store is not null and st.store_id = p_store and public.ai_ok()
       and coalesce(s.qty, 0) = 0 and coalesce(s.net_sales, 0) = 0
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = st.store_id and bi.item_code = st.item_code)
  ), f as (
    select p.item_code, coalesce(nullif(p.description, ''), i.description, '') as description, p.qty, p.net_sales, p.had_rows,
           k.inventory, k.qty_on_po
      from pool p
      left join public.items i on i.code = p.item_code
      left join public.store_stock k on k.store_id = p_store and k.item_code = p.item_code
     where (p_prefix is null or starts_with(upper(p.item_code), upper(p_prefix)))
       and (p_description is null or strpos(lower(coalesce(nullif(p.description, ''), i.description, '')), lower(p_description)) > 0)
       and (p_stock_below is null or (k.inventory is not null and k.inventory < p_stock_below))
       and (p_stock_at_most is null or (k.inventory is not null and k.inventory <= p_stock_at_most))
       and (not p_exclude_on_order or coalesce(k.qty_on_po, 0) = 0)
  )
  select f.item_code, f.description, f.qty, f.net_sales, f.inventory, f.qty_on_po, f.had_rows,
         count(*) over ()::bigint, sum(f.qty) over (), sum(f.net_sales) over ()
    from f
   order by f.net_sales desc, f.item_code
   limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;

revoke execute on function public.ai_item_sales_filtered(int[], uuid, text, text, numeric, numeric, boolean, boolean, int) from public, anon;
grant execute on function public.ai_item_sales_filtered(int[], uuid, text, text, numeric, numeric, boolean, boolean, int) to authenticated, service_role;

-- The sales supporter's next version, with sales_by_items, as a DRAFT: the release gate (059) lets it go live only after a passing evaluation run and
-- ai_publish_agent('sales', <version>). The live version is not touched. Undo: select ai_rollback_agent('sales');
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'sales'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['sales_by_items'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'sales' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'sales' and 'sales_by_items' = any (x.allowed_tools));

-- The kill switch for typed planning of restricted item questions (ai_settings 'typed_plan'; anything but 'off' keeps it on). Off: George still reads the
-- restriction and still refuses any plan that would answer without it, so text chat stays safe; only the filtered lookup is withheld.
alter table public.ai_settings drop constraint if exists ai_settings_key_check;
alter table public.ai_settings add constraint ai_settings_key_check check (key in ('tone', 'understand', 'typed_plan'));
