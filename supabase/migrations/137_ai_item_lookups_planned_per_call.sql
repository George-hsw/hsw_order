-- George's item-sales lookups ran out of time on live (the audit log: "sales_series: tool timeout"). Measured on live-sized data (about 29,000
-- item rows a week, 23 stores): one store's weekly series took 1.5 s, the whole business's HSW items 5.4 s, and 13 weeks of everything over
-- 60 s, against a 10 s limit. The SQL inside is fast (92 ms run directly); the time went on how a SQL-language function is planned: once, with
-- every "p_x is null or ..." option left open, so no index and no shortcut could be used. These five functions keep EXACTLY the same query and
-- signature; only the wrapper changes, to PL/pgSQL with plan_cache_mode = force_custom_plan, so each call is planned with its real values
-- (the same three cases: 0.02 s, 0.11 s, 0.65 s). The ai_ok() check is now worked out once per call instead of once per row.
-- Row-level security, grants and results are unchanged (checked against the old definitions on the same data), with one exception: a breakdown
-- limited to ranges ("HSW") now keeps every code that STARTS WITH the range, as the rest of George does (it kept only codes whose letters were
-- exactly HSW, so HSWB001 was left out of the breakdown but counted in its cross-check, and the answer was refused as not adding up).
-- Undo: re-run 126 and 136.


create or replace function public.ai_item_sales_filtered(
  p_weeks int[], p_store uuid, p_prefix text default null, p_description text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null,
  p_exclude_on_order boolean default false, p_no_sales boolean default false, p_limit int default 200)
returns table (item_code text, description text, qty numeric, net_sales numeric, inventory numeric, qty_on_po numeric, had_rows boolean, matched bigint, total_qty numeric, total_sales numeric)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
with sales as (
    select w.item_code, sum(w.qty) as qty, sum(w.net_sales) as net_sales, max(nullif(w.description, '')) as description
      from public.sales_item_week w
     where (p_store is null or w.store_id = p_store) and w.wk = any (p_weeks) and (select public.ai_ok())
     group by w.item_code
  ), pool as (
    select s.item_code, s.qty, s.net_sales, s.description, true as had_rows
      from sales s where not p_no_sales
    union all
    select st.item_code, coalesce(s.qty, 0), coalesce(s.net_sales, 0), s.description, (s.item_code is not null)
      from public.store_stock st
      join public.items i on i.code = st.item_code and not coalesce(i.blocked, false)
      left join sales s on s.item_code = st.item_code
     where p_no_sales and p_store is not null and st.store_id = p_store and (select public.ai_ok())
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
   limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end $$;

create or replace function public.ai_sales_series(
  p_weeks int[], p_store uuid, p_prefix text default null, p_description text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null, p_exclude_on_order boolean default false,
  p_group text default 'none', p_codes text[] default null)
returns table (wk int, grp text, qty numeric, net_sales numeric, items bigint)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
select w.wk, case p_group when 'category' then coalesce(nullif(i.category, ''), '(no category)')
                            when 'division' then coalesce(nullif(coalesce(w.division, i.division), ''), '(no division)')
                            when 'vendor' then coalesce(nullif(coalesce(w.vendor_no, i.vendor_no), ''), '(no vendor)')
                            when 'item' then w.item_code
                            else '' end as grp,
         sum(w.qty), sum(w.net_sales), count(distinct w.item_code)::bigint
    from public.sales_item_week w
    left join public.items i on i.code = w.item_code
    left join public.store_stock k on k.store_id = w.store_id and k.item_code = w.item_code
   where (p_store is null or w.store_id = p_store) and w.wk = any (coalesce(p_weeks, '{}')) and (select public.ai_ok())
     and (p_prefix is null or starts_with(upper(w.item_code), upper(p_prefix)))
     and (p_description is null or strpos(lower(coalesce(nullif(w.description, ''), i.description, '')), lower(p_description)) > 0)
     and (p_stock_below is null or (k.inventory is not null and k.inventory < p_stock_below))
     and (p_stock_at_most is null or (k.inventory is not null and k.inventory <= p_stock_at_most))
     and (not coalesce(p_exclude_on_order, false) or coalesce(k.qty_on_po, 0) = 0)
     and (p_codes is null or w.item_code = any (p_codes))
   group by 1, 2
   order by 1, 2;
end $$;

create or replace function public.ai_sales_breakdown(p_weeks int[], p_store uuid, p_by text, p_then text default null, p_ranges text[] default null)
returns table (wk int, k1 text, k2 text, qty numeric, net_sales numeric, items bigint)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
with s as (
    select w.wk, w.item_code, w.qty, w.net_sales,
           coalesce(nullif(i.category, ''), '(no category)') as category,
           coalesce(nullif(coalesce(w.division, i.division), ''), '(no division)') as division,
           coalesce(nullif(coalesce(w.vendor_no, i.vendor_no), ''), '(no vendor)') as vendor,
           coalesce(nullif(upper(trim(i.status)), ''), '(no status)') as status,
           coalesce(upper((regexp_match(w.item_code, '^[A-Za-z]+'))[1]), '(no range)') as rng
      from public.sales_item_week w
      left join public.items i on i.code = w.item_code
     where (p_store is null or w.store_id = p_store) and w.wk = any (coalesce(p_weeks, '{}')) and (select public.ai_ok())
  ), f as (
    select s.*, case p_by when 'category' then category when 'division' then division when 'vendor' then vendor when 'status' then status when 'range' then rng when 'item' then item_code else '' end as a,
                case p_then when 'category' then category when 'division' then division when 'vendor' then vendor when 'status' then status when 'range' then rng when 'item' then item_code else '' end as b
      from s
     where p_ranges is null or exists (select 1 from unnest(p_ranges) x where starts_with(upper(s.item_code), upper(x)))
  )
  select f.wk, f.a, f.b, sum(f.qty), sum(f.net_sales), count(distinct f.item_code)::bigint
    from f group by 1, 2, 3 order by 1, 2, 3;
end $$;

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
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
with win as (
    select w.item_code, sum(w.qty) as qty, sum(w.net_sales) as net_sales, max(nullif(w.description, '')) as description
      from public.sales_item_week w
     where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_weeks, '{}')) and (select public.ai_ok())
     group by w.item_code
  ), rt as (
    select w.item_code, sum(w.qty) as q
      from public.sales_item_week w
     where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_rate_weeks, '{}')) and (select public.ai_ok())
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
     where p_store is not null and st.store_id = p_store and (select public.ai_ok())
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
   limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end $$;

create or replace function public.ai_item_weekly(p_store uuid, p_codes text[], p_weeks int[])
returns table (item_code text, wk int, qty numeric)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
select w.item_code, w.wk, sum(w.qty)
    from public.sales_item_week w
   where p_store is not null and w.store_id = p_store and w.item_code = any (coalesce(p_codes, '{}')) and w.wk = any (coalesce(p_weeks, '{}')) and (select public.ai_ok())
   group by 1, 2
   order by 1, 2;
end $$;
