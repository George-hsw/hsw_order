-- The weeks of cover set for a vendor (vendor_cover, migration 065: head office matches a vendor's lead time) now apply everywhere the store's own target did:
-- the Order screen and Alex's outlook already used it; this adds the places the database works the target out itself.
--   order_needs        the Needs list: what each vendor needs ordering
--   low_stock_by_vendor  the low-stock bell
--   closure_need       the closures screen
--   ai_order_inputs    the draft orders Alex prepares
-- Each is the existing definition with one change: coalesce(vendor weeks, the store's target, 4) in place of coalesce(the store's target, 4), and a join to vendor_cover.
-- A vendor with no weeks set behaves exactly as before.

CREATE OR REPLACE FUNCTION public.order_needs(p_stores uuid[])
 RETURNS TABLE(store_id uuid, vendor_no text, items integer, units bigint, cost numeric, held integer, customers integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with gw as (select fy * 100 + week as wk from public.sales_weeks order by fy desc, week desc limit 13),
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
  st as (select g.store_id, g.item_code, avg(g.q) as m, sum(g.q) as units from grid g group by g.store_id, g.item_code),
  cap as (
    select g.store_id, g.item_code, g.n, g.cnt, least(g.q, greatest(2.5 * s.m, 3::float8)) as c
      from grid g join st s on s.store_id = g.store_id and s.item_code = g.item_code
  ),
  dem as (
    select c.store_id, c.item_code, avg(c.c) filter (where c.n > c.cnt - 5) as recent, avg(c.c) as long
      from cap c group by c.store_id, c.item_code
  ),
  tot as (select r.store_id, r.wk, sum(r.q) as u from rws r group by r.store_id, r.wk),
  trend as (
    select t.store_id, least(1.3::float8, greatest(0.4::float8, avg(t.u) filter (where w.n > w.cnt - 4) / nullif(avg(t.u), 0))) as trend
      from tot t join sw w on w.store_id = t.store_id and w.wk = t.wk group by t.store_id
  ),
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
  base as (
    select k.store_id, k.vendor_no, k.item_code, greatest(1, round(coalesce(nullif(k.moq, 0), 1)))::float8 as step, k.store_cost::float8 as cost,
           coalesce(vc.cover_weeks, p.cover_weeks, 4)::float8 as cover, coalesce(s.units, 0) as units, coalesce(w.w, 0::float8) as waiting,
           (coalesce(d.recent, 0) * 0.6 + coalesce(d.long, 0) * 0.4) * coalesce(t.trend, 1::float8) as rate,
           greatest(0, k.inventory - abs(k.qty_sold_not_posted))::float8 + greatest(0, k.qty_on_po)::float8 + greatest(0, k.transfer_in)::float8 + coalesce(io.q, 0::float8) as have
      from public.store_stock k
      join public.items it on it.code = k.item_code
      left join dem d on d.store_id = k.store_id and d.item_code = k.item_code
      left join st s on s.store_id = k.store_id and s.item_code = k.item_code
      left join trend t on t.store_id = k.store_id
      left join wait w on w.store_id = k.store_id and w.code = k.item_code
      left join inord io on io.store_id = k.store_id and io.vendor_no = k.vendor_no and io.item_code = k.item_code
      left join public.store_prefs p on p.store_id = k.store_id
      left join public.vendor_cover vc on vc.vendor_no = k.vendor_no
     where k.store_id = any(p_stores) and k.vendor_no is not null
       and not it.blocked and not it.exclude_from_replen and not k.po_blocked and not (upper(left(k.vendor_no, 3)) = 'MYH' and upper(trim(it.status)) = 'TOS')
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = k.store_id and bi.item_code = k.item_code)
       and (d.item_code is not null or w.code is not null)
  ),
  want as (
    select b.*, case when b.rate < 0.5 then (case when b.have - b.waiting <= 0 and b.units >= 2 then 1 else 0 end) + b.waiting else b.rate * b.cover + b.waiting end as wanted
      from base b
  ),
  qty as (
    select w.*, case when w.wanted - w.have > 0 then ceil((w.wanted - w.have) / w.step) * w.step else 0 end as q from want w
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
$function$;

CREATE OR REPLACE FUNCTION public.low_stock_by_vendor(p_stores uuid[])
 RETURNS TABLE(store_id uuid, vendor_no text, items integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with win as (select fy * 100 + week as wk from public.sales_weeks order by fy desc, week desc limit 13),
  recent as (
    select s.store_id, s.item_code, s.wk, greatest(s.qty, 0) as qty
      from public.sales_item_week s
     where s.store_id = any(p_stores) and s.wk in (select wk from win)
  ),
  nweeks as (select r.store_id, count(distinct r.wk) as n from recent r group by r.store_id),
  rate as (
    select r.store_id, r.item_code, sum(r.qty) / w.n as per_week
      from recent r join nweeks w on w.store_id = r.store_id
     where w.n >= 4
     group by r.store_id, r.item_code, w.n
  )
  select st.store_id, st.vendor_no, count(*)::integer
    from rate r
    join public.store_stock st on st.store_id = r.store_id and st.item_code = r.item_code
    join public.items i on i.code = st.item_code and not i.removed and not i.blocked and not i.exclude_from_replen and not (upper(left(st.vendor_no, 3)) = 'MYH' and upper(trim(i.status)) = 'TOS')
    left join public.store_prefs p on p.store_id = r.store_id
    left join public.vendor_cover vc on vc.vendor_no = st.vendor_no
   where r.per_week > 0 and not st.po_blocked and st.vendor_no is not null
     and not exists (select 1 from public.store_blocked_items bi where bi.store_id = st.store_id and bi.item_code = st.item_code)
     and (greatest(st.inventory - abs(st.qty_sold_not_posted), 0) + greatest(st.qty_on_po, 0) + greatest(st.transfer_in, 0)) / r.per_week < coalesce(vc.cover_weeks, p.cover_weeks, 4)
   group by st.store_id, st.vendor_no
$function$;

CREATE OR REPLACE FUNCTION public.closure_need(p_stores uuid[], p_items text[], p_exclude_closure uuid DEFAULT NULL::uuid)
 RETURNS TABLE(store_id uuid, item_code text, rate double precision, have double precision, wanted double precision, shortfall numeric, cost numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.ops_ok() then raise exception 'Operations only' using errcode = '42501'; end if;
  return query
  with gw as (select s.fy * 100 + s.week as wk from public.sales_weeks s order by s.fy desc, s.week desc limit 13),
  rws as (
    select s.store_id, s.item_code, s.wk, greatest(s.qty, 0)::float8 as q
      from public.sales_item_week s
     where s.store_id = any(p_stores) and s.item_code = any(p_items) and s.wk in (select wk from gw)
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
  st as (select g.store_id, g.item_code, avg(g.q) as m, sum(g.q) as units from grid g group by g.store_id, g.item_code),
  cap as (
    select g.store_id, g.item_code, g.n, g.cnt, least(g.q, greatest(2.5 * s.m, 3::float8)) as c
      from grid g join st s on s.store_id = g.store_id and s.item_code = g.item_code
  ),
  dem as (
    select c.store_id, c.item_code, avg(c.c) filter (where c.n > c.cnt - 5) as recent, avg(c.c) as long
      from cap c group by c.store_id, c.item_code
  ),
  tot as (select r.store_id, r.wk, sum(r.q) as u from rws r group by r.store_id, r.wk),
  trend as (
    select t.store_id, least(1.3::float8, greatest(0.4::float8, avg(t.u) filter (where w.n > w.cnt - 4) / nullif(avg(t.u), 0))) as trend
      from tot t join sw w on w.store_id = t.store_id and w.wk = t.wk group by t.store_id
  ),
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
     where o.store_id = any(p_stores) and o.status <> 'ordered' and ol.item_code = any(p_items)
     group by o.store_id, o.vendor_no, ol.item_code
  ),
  pend as (
    select r.to_store_id as store_id, l.item_code,
           sum(case when r.status = 'accepted' then coalesce(l.qty_accepted, l.qty_requested) else l.qty_requested end)::float8 as q
      from public.transfer_requests r join public.transfer_request_lines l on l.request_id = r.id
     where r.status in ('sent', 'accepted') and r.to_store_id = any(p_stores) and l.item_code = any(p_items)
       and (p_exclude_closure is null or r.closure_id <> p_exclude_closure)
     group by r.to_store_id, l.item_code
  ),
  base as (
    select k.store_id, k.item_code,
           k.store_cost::float8 as cost, coalesce(vc.cover_weeks, pf.cover_weeks, 4)::float8 as cover, coalesce(s.units, 0) as units, coalesce(w.w, 0::float8) as waiting,
           (coalesce(d.recent, 0) * 0.6 + coalesce(d.long, 0) * 0.4) * coalesce(t.trend, 1::float8) as rate,
           greatest(0, k.inventory - abs(k.qty_sold_not_posted))::float8 + greatest(0, k.qty_on_po)::float8 + greatest(0, k.transfer_in)::float8
             + coalesce(io.q, 0::float8) + coalesce(pe.q, 0::float8) as have
      from public.store_stock k
      join public.stores sto on sto.id = k.store_id and sto.active
      join public.items it on it.code = k.item_code and not it.removed
      left join public.vendor_cover vc on vc.vendor_no = k.vendor_no
      left join dem d on d.store_id = k.store_id and d.item_code = k.item_code
      left join st s on s.store_id = k.store_id and s.item_code = k.item_code
      left join trend t on t.store_id = k.store_id
      left join wait w on w.store_id = k.store_id and w.code = k.item_code
      left join inord io on io.store_id = k.store_id and io.vendor_no = k.vendor_no and io.item_code = k.item_code
      left join pend pe on pe.store_id = k.store_id and pe.item_code = k.item_code
      left join public.store_prefs pf on pf.store_id = k.store_id
     where k.store_id = any(p_stores) and k.item_code = any(p_items)
       and not it.blocked and not it.exclude_from_replen and not k.po_blocked
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = k.store_id and bi.item_code = k.item_code)
  ),
  want as (
    select b.*, case when b.rate < 0.5 then (case when b.have - b.waiting <= 0 and b.units >= 2 then 1 else 0 end) + b.waiting else b.rate * b.cover + b.waiting end as wanted
      from base b
  )
  select w.store_id, w.item_code, w.rate, w.have, w.wanted, greatest(0, ceil(w.wanted - w.have))::numeric, w.cost::numeric
    from want w;
end $function$;

CREATE OR REPLACE FUNCTION public.ai_order_inputs(p_store uuid, p_vendor text)
 RETURNS TABLE(item_code text, description text, division text, category text, vendor_no text, moq numeric, store_cost numeric, inventory numeric, on_order numeric, transfer_in numeric, in_order numeric, waiting numeric, series double precision[], store_units double precision[], cover_weeks integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with gw as (select fy * 100 + week as wk from public.sales_weeks order by fy desc, week desc limit 13),
  rws as (select s.item_code, s.wk, greatest(s.qty, 0)::float8 as q from public.sales_item_week s where s.store_id = p_store and s.wk in (select wk from gw)),
  wks as (select wk, row_number() over (order by wk) as n from (select distinct wk from rws) d),
  tot as (select w.n, coalesce(sum(r.q), 0::float8) as u from wks w left join rws r on r.wk = w.wk group by w.n),
  su as (select coalesce(array_agg(u order by n), '{}'::float8[]) as a from tot),
  wait as (
    select case when jsonb_typeof(l.value -> 'code') = 'string' then nullif(trim(l.value ->> 'code'), '') end as code,
           sum(case when trim(coalesce(l.value ->> 'qty', '')) ~ '^[0-9]+(\.[0-9]+)?$' and trim(l.value ->> 'qty')::numeric > 0 then round(trim(l.value ->> 'qty')::numeric) else 1 end) as w
      from public.documents d
      cross join lateral jsonb_array_elements(case when jsonb_typeof(d.payload -> 'lines') = 'array' then d.payload -> 'lines' else '[]'::jsonb end) as l(value)
     where d.doc_type = 'Customer Order' and d.fulfilment = 'to_order' and d.store_id = p_store
     group by 1
  ),
  inord as (
    select ol.item_code, sum(ol.qty) as q
      from public.orders o join public.order_lines ol on ol.order_id = o.id
     where o.store_id = p_store and o.vendor_no = p_vendor and o.status <> 'ordered'
     group by ol.item_code
  )
  select k.item_code, it.description, it.division, it.category, k.vendor_no, k.moq, k.store_cost,
         greatest(0, k.inventory - abs(k.qty_sold_not_posted)), greatest(0, k.qty_on_po), greatest(0, k.transfer_in),
         coalesce(io.q, 0), coalesce(w.w, 0),
         (select coalesce(array_agg(coalesce(r.q, 0::float8) order by wk.n), '{}'::float8[]) from wks wk left join rws r on r.item_code = k.item_code and r.wk = wk.wk),
         (select a from su),
         coalesce(vc.cover_weeks, p.cover_weeks, 4)
    from public.store_stock k
    join public.items it on it.code = k.item_code
    left join wait w on w.code = k.item_code
    left join inord io on io.item_code = k.item_code
    left join public.store_prefs p on p.store_id = k.store_id
    left join public.vendor_cover vc on vc.vendor_no = k.vendor_no
   where k.store_id = p_store and k.vendor_no = p_vendor
     and not it.blocked and not it.exclude_from_replen and not k.po_blocked
     and (exists (select 1 from rws r where r.item_code = k.item_code) or w.code is not null)
$function$;
