-- Company rank: every item's place by sales revenue ($) across the whole group, for the Ordering list. It covers items a store does not stock,
-- so it reads every store's sales rows; it runs as the owner and returns only the rank, never a store's own figures.
-- Revenue is the report's group net sales (the same on every store's row for an item that week), added up over the last 13 weeks loaded.
-- Items with no group sales in those weeks are not ranked.
create or replace function public.item_group_ranks()
returns table (item_code text, rank int, of_items int)
language sql stable security definer set search_path = public as $$
  with w as (
    select sw.fy, sw.week from public.sales_weeks sw
     where exists (select 1 from public.sales_item_week s where s.fy = sw.fy and s.week = sw.week)
     order by sw.fy desc, sw.week desc limit 13
  ), per as (
    select s.item_code, s.fy, s.week, max(s.group_net) as net
      from public.sales_item_week s join w on w.fy = s.fy and w.week = s.week
     group by s.item_code, s.fy, s.week
  ), tot as (
    select p.item_code, sum(p.net) as net from per p group by p.item_code having sum(p.net) > 0
  )
  select t.item_code, (rank() over (order by t.net desc))::int, (count(*) over ())::int
    from tot t
   where public.in_any_store() or public.is_admin()
$$;
revoke execute on function public.item_group_ranks() from public, anon;
grant execute on function public.item_group_ranks() to authenticated, service_role;
