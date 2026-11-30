-- Item sales added up across stores for one week, so George can answer about the whole business without reading every store's rows.
-- It runs as the caller (not as the owner), so row-level security decides which stores are counted: an admin and an area manager all of them,
-- anyone else only their own.
create or replace function public.ai_business_item_sales(p_fy int, p_week int)
returns table (item_code text, description text, qty numeric, net_sales numeric)
language sql stable security invoker set search_path = public as $$
  select s.item_code, coalesce(max(nullif(s.description, '')), max(i.description), ''), sum(s.qty), sum(s.net_sales)
    from public.sales_item_week s
    left join public.items i on i.code = s.item_code
   where s.fy = p_fy and s.week = p_week and public.ai_ok()
   group by s.item_code
   order by s.item_code
$$;
revoke execute on function public.ai_business_item_sales(int, int) from public, anon;
grant execute on function public.ai_business_item_sales(int, int) to authenticated, service_role;
