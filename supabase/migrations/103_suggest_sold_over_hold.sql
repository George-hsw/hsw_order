-- The suggested order, as in suggestLine (src/lib/suggest.ts), for the Needs ordering list:
--   * the target is the units the item sold over the Hold weeks (the Sold column): hold 12 weeks, the target is what sold in the last 12 weeks.
--     No recent-week weighting, spike cap or store trend any more. Up to 26 weeks are read, the most the Hold choice allows;
--   * the rate (for slow sellers and an oversized MOQ) is that total over those weeks;
--   * unchanged: reordered only once stock less what customers are waiting for is under half the target, then back up to the full target, to the
--     nearest MOQ (halves up), at least one MOQ, never fewer than customers are waiting for; slow sellers (under 0.5 a week) only when out;
--     safety stock as before (off at 0), its spread still from the last 13 weeks;
--   * items in the Systems category are never suggested (they can still be ordered by hand). The Order supporter's inputs skip them too.
create or replace function public.order_needs(p_stores uuid[])
returns table (store_id uuid, vendor_no text, items integer, units bigint, cost numeric, held integer, customers integer)
language sql stable set search_path = public as $$
  with gw as (select fy * 100 + week as wk from public.sales_weeks order by fy desc, week desc limit 26),
  rws as (
    select s.store_id, s.item_code, s.wk, greatest(s.qty, 0)::float8 as q
      from public.sales_item_week s where s.store_id = any(p_stores) and s.wk in (select wk from gw)
  ),
  sw as (
    select d.store_id, d.wk, row_number() over (partition by d.store_id order by d.wk) as n, count(*) over (partition by d.store_id) as cnt
      from (select distinct r.store_id, r.wk from rws r) d
  ),
  its as (select distinct r.store_id, r.item_code from rws r),
  grid as (
    select i.store_id, i.item_code, w.n, w.cnt, coalesce(r.q, 0::float8) as q
      from its i join sw w on w.store_id = i.store_id
      left join rws r on r.store_id = i.store_id and r.item_code = i.item_code and r.wk = w.wk
  ),
  -- Units sold over the latest `back` weeks, for every possible back
  cum as (
    select g.store_id, g.item_code, g.cnt - g.n + 1 as back, g.cnt, sum(g.q) over (partition by g.store_id, g.item_code order by g.n desc) as sold
      from grid g
  ),
  -- The last 13 weeks: the slow-seller check that it has really sold, and the spread for safety stock (as the app's 13-week series)
  g13 as (select g.* from grid g where g.n > g.cnt - 13),
  st as (select g.store_id, g.item_code, avg(g.q) as m, sum(g.q) as units from g13 g group by g.store_id, g.item_code),
  cap as (
    select g.store_id, g.item_code, least(g.q, greatest(2.5 * s.m, 3::float8)) as c
      from g13 g join st s on s.store_id = g.store_id and s.item_code = g.item_code
  ),
  sdev as (select c.store_id, c.item_code, stddev_samp(c.c) as sd, count(*) as nwk from cap c group by c.store_id, c.item_code),
  wait as (
    select d.store_id,
           case when jsonb_typeof(l.value -> 'code') = 'string' then nullif(trim(l.value ->> 'code'), '') end as code,
           sum(case when trim(coalesce(l.value ->> 'qty', '')) ~ '^[0-9]+(\.[0-9]+)?$' and trim(l.value ->> 'qty')::numeric > 0
                    then round(trim(l.value ->> 'qty')::numeric) else 1 end)::float8 as w
      from public.documents d
      cross join lateral jsonb_array_elements(case when jsonb_typeof(d.payload -> 'lines') = 'array' then d.payload -> 'lines' else '[]'::jsonb end) as l(value)
     where d.doc_type = 'Customer Order' and d.fulfilment = 'to_order' and d.store_id = any(p_stores)
     group by 1, 2
  ),
  inord as (
    select o.store_id, o.vendor_no, ol.item_code, sum(ol.qty)::float8 as q
      from public.orders o join public.order_lines ol on ol.order_id = o.id
     where o.store_id = any(p_stores) and o.status <> 'ordered'
     group by o.store_id, o.vendor_no, ol.item_code
  ),
  base0 as (
    select k.store_id, k.vendor_no, k.item_code, greatest(1, round(coalesce(nullif(k.moq, 0), 1)))::float8 as step, k.store_cost::float8 as cost,
           public.cover_target(coalesce(vc.cover_weeks, p.cover_weeks, 12), (select count(*) from public.sales_weeks)::int)::float8 as cover,
           coalesce(s.units, 0) as units, coalesce(sv.sd, 0::float8) as sd, coalesce(sv.nwk, 0) as nwk, coalesce(w.w, 0::float8) as waiting,
           greatest(0, k.inventory - abs(k.qty_sold_not_posted))::float8 + greatest(0, k.qty_on_po)::float8 + greatest(0, k.transfer_in)::float8 + coalesce(io.q, 0::float8) as have
      from public.store_stock k
      join public.items it on it.code = k.item_code
      left join st s on s.store_id = k.store_id and s.item_code = k.item_code
      left join sdev sv on sv.store_id = k.store_id and sv.item_code = k.item_code
      left join wait w on w.store_id = k.store_id and w.code = k.item_code
      left join inord io on io.store_id = k.store_id and io.vendor_no = k.vendor_no and io.item_code = k.item_code
      left join public.store_prefs p on p.store_id = k.store_id
      left join public.vendor_cover vc on vc.vendor_no = k.vendor_no
     where k.store_id = any(p_stores) and k.vendor_no is not null
       and not it.blocked and not it.exclude_from_replen and not k.po_blocked and public.orderable_status(k.vendor_no, it.status)
       and upper(trim(coalesce(it.category, ''))) <> 'SYSTEMS'
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = k.store_id and bi.item_code = k.item_code)
       and (s.item_code is not null or w.code is not null)
  ),
  base as (
    select b.*, coalesce(c.sold, 0::float8) as sold, coalesce(c.back, 0) as wks, coalesce(c.sold / nullif(c.back, 0), 0::float8) as rate
      from base0 b
      left join lateral (select x.sold, x.back from cum x where x.store_id = b.store_id and x.item_code = b.item_code and x.back = least(b.cover, x.cnt)) c on true
  ),
  want as (
    select b.*, case when b.rate < 0.5 then 0::float8 else (case when b.wks = b.cover then b.sold else b.rate * b.cover end) + (case when b.nwk >= 8 then least((select public.safety_z()) * b.sd * sqrt(b.cover), 0.5 * b.rate * b.cover) else 0::float8 end) end as target
      from base b
  ),
  want2 as (
    select w.*, case when w.rate < 0.5 then (case when w.have - w.waiting <= 0 and w.units >= 2 then 1 else 0 end) + w.waiting else w.target + w.waiting end as wanted
      from want w
  ),
  qty as (
    select w.*, case when w.wanted - w.have <= 0 then 0
                     when w.rate >= 0.5 and w.have - w.waiting >= 0.5 * w.target then 0
                     else greatest(w.step, floor((w.wanted - w.have) / w.step + 0.5) * w.step, ceil(greatest(0, w.waiting - w.have) / w.step) * w.step) end as q
      from want2 w
  ),
  fin as (select q.*, (q.q > 0 and q.rate > 0 and q.q / q.rate > 26) as hold from qty q)
  select f.store_id, f.vendor_no,
         (count(*) filter (where f.q > 0 and not f.hold))::integer,
         coalesce(sum(f.q) filter (where f.q > 0 and not f.hold), 0)::bigint,
         coalesce(sum(f.q * f.cost) filter (where f.q > 0 and not f.hold), 0)::numeric,
         (count(*) filter (where f.hold))::integer,
         (count(*) filter (where f.q > 0 and not f.hold and f.waiting > 0))::integer
    from fin f
   group by f.store_id, f.vendor_no
  having count(*) filter (where f.q > 0) > 0
$$;

-- The Order supporter's items skip Systems too. Only its item filter changes, in its own current definition; if that is not found, nothing is changed.
do $$
declare
  d text := pg_get_functiondef('public.ai_order_inputs(uuid, text)'::regprocedure);
  n text;
begin
  n := replace(d,
    'and not it.blocked and not it.exclude_from_replen and not k.po_blocked and public.orderable_status(k.vendor_no, it.status)',
    'and not it.blocked and not it.exclude_from_replen and not k.po_blocked and public.orderable_status(k.vendor_no, it.status) and upper(trim(coalesce(it.category, ''''))) <> ''SYSTEMS''');
  if n = d then raise exception 'ai_order_inputs: the item filter to change was not found'; end if;
  execute n;
end $$;
