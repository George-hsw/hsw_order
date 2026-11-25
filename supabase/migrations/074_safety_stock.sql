-- Safety stock: a buffer on top of rate x cover weeks for items whose weekly sales are uneven (docs/DESIGN-safety-stock-and-signin.md).
--   buffer = z x (spread of the item's weekly sales) x sqrt(cover weeks), never more than half of rate x cover, and only for an item that has at least 8 weeks of sales
--   and sells at least half a unit a week (slower ones already use the "order one when it sells" rule). The spread is measured on the same capped weekly sales the rate uses.
-- z is one chain-wide setting, 0 to 3. It starts at 0, which gives exactly today's quantities. src/lib/suggest.ts (the Order screen and Alex's draft orders) uses the same rule.
-- Changed here: order_needs (the Needs list) and closure_need (closures). The low-stock bell measures how long stock lasts against the target and is not changed.

create table if not exists public.order_settings (
  key        text primary key check (key in ('safety_z')),
  value      numeric not null check (value >= 0 and value <= 3),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.order_settings enable row level security;
revoke all on public.order_settings from anon;
grant select, insert, update on public.order_settings to authenticated;
drop policy if exists order_settings_read on public.order_settings;
create policy order_settings_read on public.order_settings for select to authenticated using (true);
drop policy if exists order_settings_write on public.order_settings;
create policy order_settings_write on public.order_settings for insert to authenticated with check ((select public.is_admin()));
drop policy if exists order_settings_update on public.order_settings;
create policy order_settings_update on public.order_settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
insert into public.order_settings (key, value) values ('safety_z', 0) on conflict (key) do nothing;

create or replace function public.safety_z() returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.order_settings where key = 'safety_z'), 0)
$$;
revoke all on function public.safety_z() from public, anon;
grant execute on function public.safety_z() to authenticated;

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
  sdev as (select c.store_id, c.item_code, stddev_samp(c.c) as sd, max(c.cnt) as nwk from cap c group by c.store_id, c.item_code),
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
           coalesce(vc.cover_weeks, p.cover_weeks, 4)::float8 as cover, coalesce(s.units, 0) as units, coalesce(sv.sd, 0::float8) as sd, coalesce(sv.nwk, 0) as nwk, coalesce(w.w, 0::float8) as waiting,
           (coalesce(d.recent, 0) * 0.6 + coalesce(d.long, 0) * 0.4) * coalesce(t.trend, 1::float8) as rate,
           greatest(0, k.inventory - abs(k.qty_sold_not_posted))::float8 + greatest(0, k.qty_on_po)::float8 + greatest(0, k.transfer_in)::float8 + coalesce(io.q, 0::float8) as have
      from public.store_stock k
      join public.items it on it.code = k.item_code
      left join dem d on d.store_id = k.store_id and d.item_code = k.item_code
      left join st s on s.store_id = k.store_id and s.item_code = k.item_code
      left join sdev sv on sv.store_id = k.store_id and sv.item_code = k.item_code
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
    select b.*, case when b.rate < 0.5 then (case when b.have - b.waiting <= 0 and b.units >= 2 then 1 else 0 end) + b.waiting else b.rate * b.cover + (case when b.nwk >= 8 then least((select public.safety_z()) * b.sd * sqrt(b.cover), 0.5 * b.rate * b.cover) else 0::float8 end) + b.waiting end as wanted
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
  sdev as (select c.store_id, c.item_code, stddev_samp(c.c) as sd, max(c.cnt) as nwk from cap c group by c.store_id, c.item_code),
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
           k.store_cost::float8 as cost, coalesce(vc.cover_weeks, pf.cover_weeks, 4)::float8 as cover, coalesce(s.units, 0) as units, coalesce(sv.sd, 0::float8) as sd, coalesce(sv.nwk, 0) as nwk, coalesce(w.w, 0::float8) as waiting,
           (coalesce(d.recent, 0) * 0.6 + coalesce(d.long, 0) * 0.4) * coalesce(t.trend, 1::float8) as rate,
           greatest(0, k.inventory - abs(k.qty_sold_not_posted))::float8 + greatest(0, k.qty_on_po)::float8 + greatest(0, k.transfer_in)::float8
             + coalesce(io.q, 0::float8) + coalesce(pe.q, 0::float8) as have
      from public.store_stock k
      join public.stores sto on sto.id = k.store_id and sto.active
      join public.items it on it.code = k.item_code and not it.removed
      left join public.vendor_cover vc on vc.vendor_no = k.vendor_no
      left join dem d on d.store_id = k.store_id and d.item_code = k.item_code
      left join st s on s.store_id = k.store_id and s.item_code = k.item_code
      left join sdev sv on sv.store_id = k.store_id and sv.item_code = k.item_code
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
    select b.*, case when b.rate < 0.5 then (case when b.have - b.waiting <= 0 and b.units >= 2 then 1 else 0 end) + b.waiting else b.rate * b.cover + (case when b.nwk >= 8 then least((select public.safety_z()) * b.sd * sqrt(b.cover), 0.5 * b.rate * b.cover) else 0::float8 end) + b.waiting end as wanted
      from base b
  )
  select w.store_id, w.item_code, w.rate, w.have, w.wanted, greatest(0, ceil(w.wanted - w.have))::numeric, w.cost::numeric
    from want w;
end $function$;
