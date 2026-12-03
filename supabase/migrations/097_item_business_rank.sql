-- Company rank in the Ordering list is the Business Rank column of the Detailed Sales report, from the newest week loaded: the same number
-- the uploaded Excel shows. It covers items a store does not stock, so it reads every store's rows (the rank is the same on each); it runs as the
-- owner and returns only the rank. Only the codes asked for are read, from one week, so it stays quick however much sales history is loaded.
-- It replaces item_group_ranks (096), which added up 13 weeks of every store's rows and was too slow on the live data.
drop function if exists public.item_group_ranks();

create or replace function public.item_business_ranks(p_codes text[])
returns jsonb
language sql stable security definer set search_path = public as $$
  with w as (
    select s.fy, s.week from public.sales_item_week s order by s.fy desc, s.week desc limit 1
  )
  select jsonb_build_object('fy', w.fy, 'week', w.week, 'ranks', coalesce((
    select jsonb_object_agg(x.item_code, x.br) from (
      select s.item_code, min(s.business_rank) as br
        from public.sales_item_week s
       where s.fy = w.fy and s.week = w.week and s.item_code = any (p_codes) and s.business_rank > 0
       group by s.item_code) x), '{}'::jsonb))
    from w
   where public.in_any_store() or public.is_admin()
$$;
revoke execute on function public.item_business_ranks(text[]) from public, anon;
grant execute on function public.item_business_ranks(text[]) to authenticated, service_role;
