-- George's "What are the best promo buys?" ran out of time on live. It asked ai_order_inputs once per supplier, and each call searched the store's
-- whole 13 weeks of sales again for EVERY item, so a store with many suppliers on promotion, or one big supplier, passed the time allowed.
-- ai_order_inputs_many reads those sales once and answers for all the suppliers together; p_promo keeps only items on a promotional cost
-- on that date or later. ai_order_inputs (draft orders, the bell) is now that same query for one supplier, so the two cannot drift apart.
-- The rules, the rows and row-level security are unchanged (checked against the old definition on the same data).
-- PL/pgSQL with force_custom_plan, as in 137: planned with the real values each call. Undo: re-run 072, 081, 082, 103 and 104 for ai_order_inputs.
create or replace function public.ai_order_inputs_many(p_store uuid, p_vendors text[], p_promo date default null)
returns table (
  item_code text, description text, division text, category text, vendor_no text, moq numeric, store_cost numeric,
  inventory numeric, on_order numeric, transfer_in numeric, in_order numeric, waiting numeric,
  series float8[], store_units float8[], cover_weeks integer
)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
  with gw as (select fy * 100 + week as wk from public.sales_weeks order by fy desc, week desc limit 13),
  rws as materialized (select s.item_code, s.wk, greatest(s.qty, 0)::float8 as q from public.sales_item_week s where s.store_id = p_store and s.wk = any (array(select wk from gw))),
  wks as (select d.wk, row_number() over (order by d.wk) as n from (select distinct r.wk from rws r) d),
  su as (select coalesce(array_agg(t.u order by t.n), '{}'::float8[]) as a from (select w.n, sum(r.q) as u from wks w join rws r on r.wk = w.wk group by w.n) t),
  wait as (
    select case when jsonb_typeof(l.value -> 'code') = 'string' then nullif(trim(l.value ->> 'code'), '') end as code,
           sum(case when trim(coalesce(l.value ->> 'qty', '')) ~ '^[0-9]+(\.[0-9]+)?$' and trim(l.value ->> 'qty')::numeric > 0 then round(trim(l.value ->> 'qty')::numeric) else 1 end) as w
      from public.documents d
      cross join lateral jsonb_array_elements(case when jsonb_typeof(d.payload -> 'lines') = 'array' then d.payload -> 'lines' else '[]'::jsonb end) as l(value)
     where d.doc_type = 'Customer Order' and d.fulfilment = 'to_order' and d.store_id = p_store
     group by 1
  ),
  inord as (
    select o.vendor_no, ol.item_code, sum(ol.qty) as q
      from public.orders o join public.order_lines ol on ol.order_id = o.id
     where o.store_id = p_store and o.vendor_no = any (p_vendors) and o.status <> 'ordered'
     group by o.vendor_no, ol.item_code
  ),
  pool as materialized (
    select k.*, it.description, it.division, it.category, w.w
      from public.store_stock k
      join public.items it on it.code = k.item_code
      left join wait w on w.code = k.item_code
     where k.store_id = p_store and k.vendor_no = any (p_vendors) and (p_promo is null or (k.cost_promo_until >= p_promo and k.store_cost > 0))
       and not it.blocked and not it.exclude_from_replen and not k.po_blocked and public.orderable_status(k.vendor_no, it.status) and upper(trim(coalesce(it.division, ''))) <> 'SYSTEMS'
       and (w.code is not null or k.item_code in (select r.item_code from rws r))
  ),
  ser as (
    select c.item_code, array_agg(coalesce(r.q, 0::float8) order by w.n) as a
      from pool c cross join wks w left join rws r on r.item_code = c.item_code and r.wk = w.wk
     group by c.item_code
  )
  select k.item_code, k.description, k.division, k.category, k.vendor_no, k.moq::numeric, k.store_cost::numeric,
         greatest(0, k.inventory), greatest(0, k.qty_on_po), greatest(0, k.transfer_in),
         coalesce(io.q, 0)::numeric, coalesce(k.w, 0)::numeric, coalesce(s.a, '{}'::float8[]), (select a from su),
         public.cover_target(coalesce(vc.cover_weeks, p.cover_weeks, 12), (select count(*) from public.sales_weeks)::int)
    from pool k
    left join ser s on s.item_code = k.item_code
    left join inord io on io.item_code = k.item_code and io.vendor_no = k.vendor_no
    left join public.store_prefs p on p.store_id = k.store_id
    left join public.vendor_cover vc on vc.vendor_no = k.vendor_no;
end $$;

create or replace function public.ai_order_inputs(p_store uuid, p_vendor text)
returns table (
  item_code text, description text, division text, category text, vendor_no text, moq numeric, store_cost numeric,
  inventory numeric, on_order numeric, transfer_in numeric, in_order numeric, waiting numeric,
  series float8[], store_units float8[], cover_weeks integer
)
language sql stable security invoker set search_path = public as $$
  select * from public.ai_order_inputs_many(p_store, array[p_vendor])
$$;

revoke all on function public.ai_order_inputs_many(uuid, text[], date) from public, anon;
grant execute on function public.ai_order_inputs_many(uuid, text[], date) to authenticated, service_role;
