-- LOCAL TEST DATABASE ONLY (hsw_rebuild_pg), applied by ai/tests/ui/try-george.sh for hands-on testing; never run against a real project.
-- The test fixtures load item sales for many weeks but store totals for only a few, so "last month" or "the last 4 weeks" found nothing.
-- This adds the missing store totals, worked out from the synthetic item sales already loaded. Existing rows are left alone.
-- After this, rebuild the database from scratch before running the end-to-end suite (docker rm -f hsw_rebuild_pg hsw_rebuild_rest).
insert into public.store_week (fy, week, store_name, store_id, ty_sales, qty_sold)
select s.fy, s.week, st.name, s.store_id, round(sum(s.net_sales), 2), round(sum(s.qty))::int
from public.sales_item_week s
join public.stores st on st.id = s.store_id
where not exists (select 1 from public.store_week w where w.store_id = s.store_id and w.fy = s.fy and w.week = s.week)
group by s.fy, s.week, st.name, s.store_id;
-- Store totals for weeks with no item sales at all (some dated after the app's frozen test date of 21 Oct 2026) are dropped, so "this week" is the
-- latest week that has item sales behind it.
delete from public.store_week w
where not exists (select 1 from public.sales_item_week s where s.store_id = w.store_id and s.fy = w.fy and s.week = w.week);
