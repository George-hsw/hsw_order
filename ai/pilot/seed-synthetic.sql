-- SYNTHETIC pilot data for the pilot Supabase project. Every number, item and customer here is invented. Safe to run twice (it skips what exists).
-- Two real stores are used only as places to attach the made-up figures: Brookvale (12100, a beach-side store) and Fyshwick (2609F, inland).
-- Dates are relative to today, so the sales and stock are always fresh enough for the assistant's freshness limits.

-- ---- 60 invented items from two vendors ----
insert into public.items (code, description, vendor_no, division, category, status, price)
select 'SYN' || lpad(g::text, 4, '0'),
       (array['Storage tub', 'Shelf unit', 'Drawer organiser', 'Beach crate', 'Picnic cooler', 'Wicker basket', 'Hook rack', 'Wardrobe box'])[1 + g % 8] || ' ' || g,
       case when g % 2 = 0 then 'V100' else 'V200' end,
       (array['Home', 'Outdoor', 'Laundry'])[1 + g % 3],
       (array['Tubs', 'Shelving', 'Beach', 'Picnic', 'Baskets'])[1 + g % 5],
       'ACTIVE', round((9 + (g * 7) % 90 + 0.95)::numeric, 2)
from generate_series(1, 60) g
on conflict (code) do nothing;

-- ---- stock now, for the two stores ----
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, vendor_no, qty_sold_not_posted)
select s.id, i.code, ((n * 3 + s.k) % 25)::numeric, case when n % 7 = 0 then 6 else 0 end, case when n % 3 = 0 then 6 else 1 end,
       round(i.price * 0.5, 2), i.vendor_no, -((n + s.k) % 3)
from (select id, case code when '12100' then 1 else 2 end as k from public.stores where code in ('12100', '2609F')) s
cross join (select code, vendor_no, price, row_number() over (order by code) as n from public.items where code like 'SYN%') i
on conflict do nothing;
insert into public.sync_runs (store_id, ok, rows, finished_at)
select id, true, 60, now() from public.stores where code in ('12100', '2609F');

-- ---- 13 weeks of sales. The latest week is lower than the one before, because transactions rose but the basket shrank. ----
insert into public.sales_weeks (fy, week, week_start, week_end)
select 2026, w, current_date - (45 - w) * 7 - 6, current_date - (45 - w) * 7 from generate_series(33, 45) w on conflict do nothing;

insert into public.store_week (fy, week, store_name, co_fran, store_id, ty_sales, ly_sales, ty_trans, qty_sold, basket, gp_ty)
select 2026, w, s.name, 'Company', s.id, x.sales, round(x.sales * 0.93, 2), round(x.sales / x.basket)::int, round(x.sales / x.basket * 2.1)::int, x.basket, round(x.sales * 0.42, 2)
from (select id, name, case code when '12100' then 38000 else 21000 end as base from public.stores where code in ('12100', '2609F')) s
cross join generate_series(33, 45) w
cross join lateral (select round((s.base * case when w = 45 then 0.88 when w = 44 then 1.05 else 0.85 + ((w * 37) % 30) / 100.0 end)::numeric, 2) as sales,
                           (case when w = 45 then 52 else 58 + (w % 5) * 3 end)::numeric as basket) x
on conflict do nothing;

-- ---- item sales for those weeks (beach and picnic items sell far more at Brookvale in the recent weeks) ----
insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales)
select 2026, w, s.id, i.code,
       q.qty, round(q.qty * i.price * 0.9, 2)
from (select id, case code when '12100' then 1 else 2 end as k from public.stores where code in ('12100', '2609F')) s
cross join generate_series(33, 45) w
cross join (select code, category, price, row_number() over (order by code) as n from public.items where code like 'SYN%') i
cross join lateral (select (1 + (i.n * w + s.k) % 8) * case when s.k = 1 and i.category in ('Beach', 'Picnic') and w >= 41 then 3 else 1 end as qty) q
on conflict do nothing;

-- ---- quotes, an invoice and a customer order for each store ----
insert into public.documents (store_id, doc_type, doc_number, customer_name, customer_email, total_cents, due_date, payload, status, fulfilment, created_by, created_at)
select s.id, d.t, d.pre || '-' || s.code || '-' || d.num, 'Synthetic Customer ' || d.num, null, d.cents, d.due,
       jsonb_build_object('validUntil', d.valid, 'lines', jsonb_build_array(jsonb_build_object('code', 'SYN0007', 'qty', '2'), jsonb_build_object('code', 'SYN0012', 'qty', ''))),
       d.status, d.fulfil, 'pilot-seed', now() - d.age
from public.stores s
cross join (values
  ('Quote', 'QUO', '2001', 125050, null::date, (current_date + 6)::text, 'open', null::text, interval '10 days'),
  ('Quote', 'QUO', '2002', 50000, null, (current_date - 4)::text, 'open', null, interval '40 days'),
  ('Tax Invoice', 'INV', '2003', 80000, current_date - 5, '', 'part_paid', null, interval '20 days'),
  ('Customer Order', 'ORD', '2004', 30000, null, '', 'open', 'to_order', interval '2 days')
) as d(t, pre, num, cents, due, valid, status, fulfil, age)
where s.code in ('12100', '2609F')
on conflict (store_id, doc_number) do nothing;
insert into public.payments (document_id, store_id, kind, amount_cents, paid_on)
select id, store_id, 'deposit', 30000, current_date - 15 from public.documents where doc_number like 'INV-%-2003' and created_by = 'pilot-seed'
  and not exists (select 1 from public.payments p where p.document_id = documents.id);

-- ---- ordering context for the Order supporter: Brookvale is a beach store, and beach items get a summer boost ----
insert into public.ai_store_context (store_id, tags, note) select id, array['beach', 'tourist'], 'Synthetic: near the beach' from public.stores where code = '12100'
on conflict (store_id) do update set tags = excluded.tags;
insert into public.ai_item_themes (match_kind, match_value, theme) values ('category', 'Beach', 'beach'), ('category', 'Picnic', 'picnic') on conflict do nothing;
insert into public.ai_order_rules (name, store_tag, theme, boost_pct, months, min_sold_weeks, active)
select 'Beach items, summer', 'beach', 'beach', 30, '{11,12,1,2}', 2, true
where not exists (select 1 from public.ai_order_rules where name = 'Beach items, summer');
