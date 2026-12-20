-- Sales broken down by up to two dimensions, week by week (V10.1). One function behind the "sales_breakdown" tool: category, division, supplier, status, item, or product RANGE (the letters a
-- code starts with, such as ELF or ABC), optionally two at once. Weekly rows, so the code can add up any number of periods itself and check them against the filtered-sales total.
-- Read-only, security invoker: row-level security and ai_ok() decide what is seen, exactly as for ai_sales_series. Additive: nothing existing changes.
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
     where p_store is not null and w.store_id = p_store and w.wk = any (coalesce(p_weeks, '{}')) and public.ai_ok()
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
