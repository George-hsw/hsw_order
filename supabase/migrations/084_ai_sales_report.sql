-- George's sales report: item sales added up by store, vendor, category, division, status or item, with optional filters, for a set of weeks and the
-- weeks before them. Both functions run as the caller, so row-level security decides whose sales are counted: a store person only their own.
create or replace function public.ai_sales_report(
  p_by text, p_weeks int[], p_prev int[] default '{}', p_store uuid default null,
  p_vendor text default null, p_category text default null, p_division text default null, p_status text default null)
returns table (key text, label text, qty numeric, net_sales numeric, prev_qty numeric, prev_sales numeric, items bigint)
language sql stable security invoker set search_path = public as $$
  with s as (
    select w.wk, w.item_code, w.qty, w.net_sales,
           coalesce(nullif(w.description, ''), i.description, '') as description,
           coalesce(nullif(w.vendor_no, ''), nullif(i.vendor_no, ''), '') as vendor,
           coalesce(nullif(i.category, ''), '') as category,
           coalesce(nullif(w.division, ''), nullif(i.division, ''), '') as division,
           upper(trim(coalesce(i.status, ''))) as status,
           w.store_id::text as store, coalesce(b.name, '') as store_name
      from public.sales_item_week w
      left join public.items i on i.code = w.item_code
      left join public.stores_basic b on b.id = w.store_id
     where w.wk = any (p_weeks || p_prev) and (p_store is null or w.store_id = p_store) and public.ai_ok()
  ), f as (
    select s.*, case p_by when 'store' then s.store when 'vendor' then s.vendor when 'category' then s.category when 'division' then s.division when 'status' then s.status else s.item_code end as k
      from s
     where (p_vendor is null or upper(s.vendor) = upper(p_vendor))
       and (p_category is null or lower(s.category) = lower(p_category))
       and (p_division is null or lower(s.division) = lower(p_division))
       and (p_status is null or s.status = upper(p_status))
  )
  select coalesce(nullif(f.k, ''), '(none)'),
         case when p_by = 'item' then max(f.description) when p_by = 'store' then max(f.store_name) else coalesce(nullif(f.k, ''), '(none)') end,
         coalesce(sum(f.qty) filter (where f.wk = any (p_weeks)), 0),
         coalesce(sum(f.net_sales) filter (where f.wk = any (p_weeks)), 0),
         coalesce(sum(f.qty) filter (where f.wk = any (p_prev)), 0),
         coalesce(sum(f.net_sales) filter (where f.wk = any (p_prev)), 0),
         count(distinct f.item_code) filter (where f.wk = any (p_weeks))
    from f
   group by f.k
   order by 1
$$;

-- The categories, divisions and statuses that exist, so a name in a question is matched to a real one.
create or replace function public.ai_sales_dimensions()
returns table (kind text, value text)
language sql stable security invoker set search_path = public as $$
  select d.kind, d.value from (
    select 'category'::text as kind, category as value from public.items where coalesce(category, '') <> ''
    union select 'division', division from public.items where coalesce(division, '') <> ''
    union select 'status', upper(trim(status)) from public.items where coalesce(trim(status), '') <> ''
  ) d
  where public.ai_ok()
  order by 1, 2
$$;

revoke execute on function public.ai_sales_report(text, int[], int[], uuid, text, text, text, text), public.ai_sales_dimensions() from public, anon;
grant execute on function public.ai_sales_report(text, int[], int[], uuid, text, text, text, text), public.ai_sales_dimensions() to authenticated, service_role;
