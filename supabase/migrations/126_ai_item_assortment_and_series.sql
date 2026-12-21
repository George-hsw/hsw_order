-- George, analytics layer part 2 (after 125). Three typed, read-only queries over the store's own items. Additive and safe to re-run. All run as the caller
-- (security invoker): row-level security decides whose rows are read, and ai_ok() still gates them, exactly like ai_sales_report (084) and 125.
--
--   ai_item_assortment  the store's ELIGIBLE items (store_stock, not blocked, not on the store's blocked list) matching typed filters, with the sales of a question window,
--                       a 13-week rate and the weeks of cover. "ELF items with fewer than 5 in stock" starts from the assortment, so an item that never sold is not lost.
--   ai_sales_series     sales by week (and optionally by category, division or vendor) for a filtered set: one row per week and group, for a chart that adds up to the table.
--   ai_item_weekly      one item per week of units, for the ordering arithmetic (the same arithmetic as the Order screen), for a named list of codes.
--
-- Sales are added up per item BEFORE the stock join and store_stock is joined once by store and item, so nothing is counted twice. Text filters are literal
-- (starts_with, strpos), never patterns. Returns are signed as uploaded. Cover and the 13-week rate use only the week keys the caller passes, which it resolves from
-- the trading calendar and checks for uploaded history; with fewer than 4 loaded weeks the caller must not present cover at all.

create or replace function public.ai_item_assortment(
  p_store uuid, p_weeks int[], p_rate_weeks int[],
  p_prefix text default null, p_description text default null, p_vendor text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null,
  p_exclude_on_order boolean default false, p_on_order_only boolean default false, p_in_stock_only boolean default false,
  p_sold_only boolean default false, p_no_sales boolean default false,
  p_cover_below numeric default null, p_cover_above numeric default null,
  p_codes text[] default null, p_sort text default 'sales', p_limit int default 200)
returns table (item_code text, description text, vendor_no text, inventory numeric, qty_on_po numeric, moq numeric, qty numeric, net_sales numeric, rate numeric, cover_weeks numeric,
               matched bigint, total_qty numeric, total_sales numeric, total_stock numeric)
language sql stable security invoker set search_path = public as $$
  with win as (
    select w.item_code, sum(w.qty) as qty, sum(w.net_sales) as net_sales, max(nullif(w.description, '')) as description
      from public.sales_item_week w
     where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
     group by w.item_code
  ), rt as (
    select w.item_code, sum(w.qty) as q
      from public.sales_item_week w
     where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_rate_weeks, '{}')) and public.ai_ok()
     group by w.item_code
  ), base as (
    select st.item_code, coalesce(nullif(win.description, ''), i.description, '') as description, coalesce(nullif(st.vendor_no, ''), i.vendor_no) as vendor_no,
           st.inventory, st.qty_on_po, st.moq,
           coalesce(win.qty, 0) as qty, coalesce(win.net_sales, 0) as net_sales,
           greatest(coalesce(rt.q, 0), 0) / greatest(coalesce(cardinality(p_rate_weeks), 0), 1) as rate
      from public.store_stock st
      join public.items i on i.code = st.item_code and not coalesce(i.blocked, false)
      left join win on win.item_code = st.item_code
      left join rt on rt.item_code = st.item_code
     where p_store is not null and st.store_id = p_store and public.ai_ok()
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = st.store_id and bi.item_code = st.item_code)
  ), f as (
    select b.*, case when b.rate > 0 then (greatest(b.inventory, 0) + greatest(b.qty_on_po, 0)) / b.rate end as cover_weeks
      from base b
     where (p_prefix is null or starts_with(upper(b.item_code), upper(p_prefix)))
       and (p_description is null or strpos(lower(b.description), lower(p_description)) > 0)
       and (p_vendor is null or b.vendor_no = p_vendor)
       and (p_stock_below is null or b.inventory < p_stock_below)
       and (p_stock_at_most is null or b.inventory <= p_stock_at_most)
       and (not coalesce(p_exclude_on_order, false) or b.qty_on_po = 0)
       and (not coalesce(p_on_order_only, false) or b.qty_on_po > 0)
       and (not coalesce(p_in_stock_only, false) or b.inventory > 0)
       and (not coalesce(p_sold_only, false) or b.qty <> 0 or b.net_sales <> 0)
       and (not coalesce(p_no_sales, false) or (b.qty = 0 and b.net_sales = 0))
       and (p_codes is null or b.item_code = any (p_codes))
  ), g as (
    select f.* from f
     where (p_cover_below is null or (f.cover_weeks is not null and f.cover_weeks < p_cover_below))
       -- more cover than asked for, or stock that is not selling at all (it never runs down)
       and (p_cover_above is null or f.cover_weeks > p_cover_above or (f.rate = 0 and f.inventory > 0))
  )
  select g.item_code, g.description, g.vendor_no, g.inventory, g.qty_on_po, g.moq, g.qty, g.net_sales, g.rate, g.cover_weeks,
         count(*) over ()::bigint, sum(g.qty) over (), sum(g.net_sales) over (), sum(g.inventory) over ()
    from g
   order by (case p_sort when 'sales' then -g.net_sales when 'stock' then g.inventory when 'cover' then g.cover_weeks end) asc nulls last, g.item_code
   limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;

create or replace function public.ai_sales_series(
  p_weeks int[], p_store uuid, p_prefix text default null, p_description text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null, p_exclude_on_order boolean default false,
  p_group text default 'none', p_codes text[] default null)
returns table (wk int, grp text, qty numeric, net_sales numeric, items bigint)
language sql stable security invoker set search_path = public as $$
  select w.wk, case p_group when 'category' then coalesce(nullif(i.category, ''), '(no category)')
                            when 'division' then coalesce(nullif(coalesce(w.division, i.division), ''), '(no division)')
                            when 'vendor' then coalesce(nullif(coalesce(w.vendor_no, i.vendor_no), ''), '(no vendor)')
                            when 'item' then w.item_code
                            else '' end as grp,
         sum(w.qty), sum(w.net_sales), count(distinct w.item_code)::bigint
    from public.sales_item_week w
    left join public.items i on i.code = w.item_code
    left join public.store_stock k on k.store_id = w.store_id and k.item_code = w.item_code
   where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
     and (p_prefix is null or starts_with(upper(w.item_code), upper(p_prefix)))
     and (p_description is null or strpos(lower(coalesce(nullif(w.description, ''), i.description, '')), lower(p_description)) > 0)
     and (p_stock_below is null or (k.inventory is not null and k.inventory < p_stock_below))
     and (p_stock_at_most is null or (k.inventory is not null and k.inventory <= p_stock_at_most))
     and (not coalesce(p_exclude_on_order, false) or coalesce(k.qty_on_po, 0) = 0)
     and (p_codes is null or w.item_code = any (p_codes))
   group by 1, 2
   order by 1, 2
$$;

create or replace function public.ai_item_weekly(p_store uuid, p_codes text[], p_weeks int[])
returns table (item_code text, wk int, qty numeric)
language sql stable security invoker set search_path = public as $$
  select w.item_code, w.wk, sum(w.qty)
    from public.sales_item_week w
   where p_store is not null and w.store_id = p_store and w.item_code = any (coalesce(p_codes, '{}')) and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
   group by 1, 2
   order by 1, 2
$$;

revoke execute on function public.ai_item_assortment(uuid, int[], int[], text, text, text, numeric, numeric, boolean, boolean, boolean, boolean, boolean, numeric, numeric, text[], text, int) from public, anon;
revoke execute on function public.ai_sales_series(int[], uuid, text, text, numeric, numeric, boolean, text, text[]) from public, anon;
revoke execute on function public.ai_item_weekly(uuid, text[], int[]) from public, anon;
grant execute on function public.ai_item_assortment(uuid, int[], int[], text, text, text, numeric, numeric, boolean, boolean, boolean, boolean, boolean, numeric, numeric, text[], text, int) to authenticated, service_role;
grant execute on function public.ai_sales_series(int[], uuid, text, text, numeric, numeric, boolean, text, text[]) to authenticated, service_role;
grant execute on function public.ai_item_weekly(uuid, text[], int[]) to authenticated, service_role;

-- The next versions of the sales and orders supporters, as DRAFTS behind the release gate (059), derived from whatever is live. The live versions are not touched.
-- sales gains the weekly series; orders gains the stock list and the reorder list. Each insert is skipped when its draft (or a live version with the tool) exists.
-- Undo: select ai_rollback_agent('sales'); select ai_rollback_agent('orders');
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'sales'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['sales_by_items', 'sales_series'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'sales' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'sales' and 'sales_series' = any (x.allowed_tools) and x.status in ('active', 'draft'));

insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'orders'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['stock_by_items', 'reorder_for_items'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'orders' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'orders' and 'stock_by_items' = any (x.allowed_tools) and x.status in ('active', 'draft'));
