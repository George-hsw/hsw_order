-- What the Order supporter needs to work out a draft for one store and one vendor: the same inputs order_needs (migration 020) and the Order screen
-- use, one row per item. It only GATHERS facts; the rules that turn them into a quantity are src/lib/suggest.ts (copied for the edge function), so the
-- draft always agrees with the Order screen. Security invoker: it runs as the caller, so Row Level Security limits it to the caller's own stores.
--   series      units sold in each of the store's last 13 loaded weeks, oldest first (zero when it did not sell)
--   store_units the whole store's units in those weeks (the trend)
--   inventory   actual stock: inventory minus the size of Qty. Sold not Posted (migration 044), never below 0
--   in_order    already in this vendor's open order for the store
--   waiting     units customers are waiting on (customer orders not yet ordered)
create or replace function public.ai_order_inputs(p_store uuid, p_vendor text)
returns table (
  item_code text, description text, division text, category text, vendor_no text, moq numeric, store_cost numeric,
  inventory numeric, on_order numeric, transfer_in numeric, in_order numeric, waiting numeric,
  series float8[], store_units float8[], cover_weeks integer
)
language sql stable security invoker set search_path = public as $$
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
         coalesce(p.cover_weeks, 4)
    from public.store_stock k
    join public.items it on it.code = k.item_code
    left join wait w on w.code = k.item_code
    left join inord io on io.item_code = k.item_code
    left join public.store_prefs p on p.store_id = k.store_id
   where k.store_id = p_store and k.vendor_no = p_vendor
     and not it.blocked and not it.exclude_from_replen and not k.po_blocked
     and (exists (select 1 from rws r where r.item_code = k.item_code) or w.code is not null)
$$;
revoke all on function public.ai_order_inputs(uuid, text) from public, anon;
grant execute on function public.ai_order_inputs(uuid, text) to authenticated, service_role;
