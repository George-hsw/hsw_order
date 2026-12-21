-- Sales of a filtered set of items, the weekly series and the breakdown, for the WHOLE BUSINESS as well as one store: when no store is given, every
-- store the caller may read is counted. Who may read which store is decided by row-level security on sales_item_week (security invoker, unchanged):
-- an admin reads every store, a person marked "sees all sales" reads every store's sales, anyone else only their own. George only asks for the
-- whole business for admins and "sees all sales" people (session.whole); stock limits stay one store at a time (the tools ask which store).
-- Only the store condition on the SALES rows changes ("p_store is not null and w.store_id = p_store" becomes "p_store is null or w.store_id = p_store");
-- everything else is exactly as in 125, 126 and 133, and the same signatures, so callers and grants are unchanged. Undo: re-run those definitions.

create or replace function public.ai_item_sales_filtered(
  p_weeks int[], p_store uuid, p_prefix text default null, p_description text default null,
  p_stock_below numeric default null, p_stock_at_most numeric default null,
  p_exclude_on_order boolean default false, p_no_sales boolean default false, p_limit int default 200)
returns table (item_code text, description text, qty numeric, net_sales numeric, inventory numeric, qty_on_po numeric, had_rows boolean, matched bigint, total_qty numeric, total_sales numeric)
language sql stable security invoker set search_path = public as $$
  with sales as (
    select w.item_code, sum(w.qty) as qty, sum(w.net_sales) as net_sales, max(nullif(w.description, '')) as description
      from public.sales_item_week w
     where (p_store is null or w.store_id = p_store) and w.wk = any (p_weeks) and public.ai_ok()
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
   where (p_store is null or w.store_id = p_store) and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
     and (p_prefix is null or starts_with(upper(w.item_code), upper(p_prefix)))
     and (p_description is null or strpos(lower(coalesce(nullif(w.description, ''), i.description, '')), lower(p_description)) > 0)
     and (p_stock_below is null or (k.inventory is not null and k.inventory < p_stock_below))
     and (p_stock_at_most is null or (k.inventory is not null and k.inventory <= p_stock_at_most))
     and (not coalesce(p_exclude_on_order, false) or coalesce(k.qty_on_po, 0) = 0)
     and (p_codes is null or w.item_code = any (p_codes))
   group by 1, 2
   order by 1, 2
$$;

create or replace function public.ai_sales_breakdown(p_weeks int[], p_store uuid, p_by text, p_then text default null, p_ranges text[] default null)
returns table (wk int, k1 text, k2 text, qty numeric, net_sales numeric, items bigint)
language sql stable security invoker set search_path = public as $$
  with s as (
    select w.wk, w.item_code, w.qty, w.net_sales,
           coalesce(nullif(i.category, ''), '(no category)') as category,
           coalesce(nullif(coalesce(w.division, i.division), ''), '(no division)') as division,
           coalesce(nullif(coalesce(w.vendor_no, i.vendor_no), ''), '(no vendor)') as vendor,
           coalesce(nullif(upper(trim(i.status)), ''), '(no status)') as status,
           coalesce(upper((regexp_match(w.item_code, '^[A-Za-z]+'))[1]), '(no range)') as rng
      from public.sales_item_week w
      left join public.items i on i.code = w.item_code
     where (p_store is null or w.store_id = p_store) and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
  ), f as (
    select s.*, case p_by when 'category' then category when 'division' then division when 'vendor' then vendor when 'status' then status when 'range' then rng when 'item' then item_code else '' end as a,
                case p_then when 'category' then category when 'division' then division when 'vendor' then vendor when 'status' then status when 'range' then rng when 'item' then item_code else '' end as b
      from s
     where p_ranges is null or rng = any (select upper(x) from unnest(p_ranges) x)
  )
  select f.wk, f.a, f.b, sum(f.qty), sum(f.net_sales), count(distinct f.item_code)::bigint
    from f group by 1, 2, 3 order by 1, 2, 3
$$;
revoke execute on function public.ai_sales_breakdown(int[], uuid, text, text, text[]) from public, anon;
grant execute on function public.ai_sales_breakdown(int[], uuid, text, text, text[]) to authenticated, service_role;
