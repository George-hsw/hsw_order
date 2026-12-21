-- FIXTURE retail-1 (the version is checked by ai/eval/validate-fixture.ts). Synthetic, local only, additive.
-- A small but representative retail environment for evaluation: four stores in four regions, four suppliers, four divisions and eight categories, twelve weeks of
-- history, current stock, incoming purchase orders, supplier cost promotions, quotes, invoices (some overdue, some part-paid), a stocktake, label queues,
-- store procedures, and DELIBERATE negative controls (each one named below, each one expected to produce an honest "I do not have that", never a guess).
-- Everything is namespaced: item codes RT*, suppliers RTV*, documents *-RT-*. Clear it with fixture_retail_clear.sql. Safe to re-run.
-- Dates are fixed far from the frozen evaluation clock (2026-10-21) so a clock and a database clock cannot disagree about what is overdue.


-- Regions (the store_week rows carry state and region; Alpha and Bravo may already have rows from the base seed: only missing ones are added)
insert into public.store_week (fy, week, store_name, co_fran, store_id, state, region, centre_type, retail_sqm, ty_sales, ly_sales, ty_trans, ly_trans, member_sales, member_trans, stock, sys_sales, gp_ty, gp_ly, qty_sold, basket, l4l_adjust)
select 2026, w, s.name, 'CO', s.id, s.state, s.region, 'RT fixture', 400, 20000 + w * 100 + s.n * 1500, 19000 + w * 90 + s.n * 1400, 300 + w, 290 + w, 6000, 90, 90000, 20000, 8000, 7600, 1400, 66, 0
from generate_series(30, 41) w,
     (values (1, 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'Alpha Store', 'NSW', 'Sydney'), (2, 'bbbbbbbb-0000-0000-0000-000000000002'::uuid, 'Bravo Store', 'VIC', 'Melbourne'),
             (3, 'cccccccc-0000-0000-0000-000000000003'::uuid, 'Charlie Store', 'QLD', 'Brisbane'), (4, 'dddddddd-0000-0000-0000-000000000004'::uuid, 'Delta Store', 'WA', 'Perth')) as s(n, id, name, state, region)
where not exists (select 1 from public.store_week x where x.fy = 2026 and x.week = w and x.store_name = s.name and x.co_fran = 'CO');
-- (rows added here carry centre_type 'RT fixture' so the clear script removes exactly them; rows other fixtures loaded are never modified)

-- Items: 24 normal + 2 stale-control + 1 with no stock record anywhere (missing-data control)
insert into public.items (code, description, vendor_no, vendor_item_no, barcode, division, category, status, price, sales_uom, base_uom, blocked, exclude_from_replen, removed, synced_at)
select 'RT' || (100 + i), d.cat || ' ' || (100 + i), 'RTV0' || (1 + (i % 4)), 'VI-' || (100 + i), '93000000' || (100 + i), d.div, d.cat, 'ACTIVE', 10 + (i % 7) * 5, 'EA', 'EA', false, false, false, now()
from generate_series(0, 23) i,
     lateral (select case (i % 8) when 0 then 'STORAGE' when 1 then 'STORAGE' when 2 then 'KITCHEN' when 3 then 'KITCHEN' when 4 then 'LAUNDRY' when 5 then 'LAUNDRY' when 6 then 'GARDEN' else 'GARDEN' end as div,
                     case (i % 8) when 0 then 'Baskets' when 1 then 'Tubs' when 2 then 'Containers' when 3 then 'Racks' when 4 then 'Hampers' when 5 then 'Drying' when 6 then 'Planters' else 'Hooks' end as cat) d
on conflict (code) do nothing;
insert into public.items (code, description, vendor_no, vendor_item_no, barcode, division, category, status, price, sales_uom, base_uom, blocked, exclude_from_replen, removed, synced_at) values
  ('RTS001', 'Stale control one', 'RTV01', 'VI-S1', '930000009001', 'STORAGE', 'Baskets', 'ACTIVE', 20, 'EA', 'EA', false, false, false, now()),
  ('RTS002', 'Stale control two', 'RTV02', 'VI-S2', '930000009002', 'KITCHEN', 'Racks', 'ACTIVE', 25, 'EA', 'EA', false, false, false, now()),
  ('RTM001', 'Missing-data control', 'RTV03', 'VI-M1', '930000009003', 'LAUNDRY', 'Hampers', 'ACTIVE', 30, 'EA', 'EA', false, false, false, now())
on conflict (code) do nothing;

-- Weekly history: weeks 30-41 of 2026 for every normal item in every store. Items RT100-RT105 DECLINE over the last four weeks (a decline with identifiable products).
insert into public.sales_item_week (fy, week, store_id, item_code, description, vendor_no, division, qty, net_sales, store_rank, group_qty, group_net, stores_stocking, business_rank, potential_sales, potential_loss, moq)
select 2026, w, s.id, i.code, i.description, i.vendor_no, i.division,
       q.qty, q.qty * i.price, 1, 0, 0, 4, 1, 0, 0, 1
from generate_series(30, 41) w,
     (values ('aaaaaaaa-0000-0000-0000-000000000001'::uuid, 1), ('bbbbbbbb-0000-0000-0000-000000000002'::uuid, 2), ('cccccccc-0000-0000-0000-000000000003'::uuid, 3), ('dddddddd-0000-0000-0000-000000000004'::uuid, 4)) as s(id, n),
     public.items i,
     lateral (select greatest(0, 3 + ((substr(i.code, 3)::int + s.n) % 5) + case when substr(i.code, 3)::int between 100 and 105 and w >= 38 then -4 else 0 end)::numeric as qty) q
where i.code ~ '^RT1[0-9][0-9]$' and substr(i.code, 3)::int between 100 and 123
  -- negative control: Delta Store has NO sales rows for weeks 40 and 41 (a reporting period that is missing for one store)
  and not (s.n = 4 and w >= 40)
on conflict do nothing;
-- stale control: RTS001 and RTS002 sold until week 35 and then nothing is loaded for them
insert into public.sales_item_week (fy, week, store_id, item_code, description, vendor_no, division, qty, net_sales, store_rank, group_qty, group_net, stores_stocking, business_rank, potential_sales, potential_loss, moq)
select 2026, w, 'aaaaaaaa-0000-0000-0000-000000000001', c, 'Stale control', 'RTV01', 'STORAGE', 4, 80, 1, 0, 0, 1, 1, 0, 0, 1
from generate_series(30, 35) w, unnest(array['RTS001', 'RTS002']) c on conflict do nothing;

-- Stock: Alpha runs low on RT100-RT111 (some with incoming orders), Bravo is OVER-stocked on the same lines (transfer opportunities), Charlie and Delta are mixed.
-- Supplier RTV02 has a cost promotion in every store until 2027-03-31; RTV04 has none. Delta's stock was last synced long ago (stale-stock control).
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, sales_qty, vendor_no, po_blocked, synced_at, transfer_in, unavailable, qty_sold_not_posted, cost_promo_until, normal_cost, cost_promo_from)
select s.id, i.code,
       case s.n when 1 then (substr(i.code, 3)::int % 4) * 2 when 2 then 40 + (substr(i.code, 3)::int % 5) * 6 when 3 then 10 + (substr(i.code, 3)::int % 6) * 3 else 8 + (substr(i.code, 3)::int % 7) * 4 end,
       case when s.n = 1 and substr(i.code, 3)::int % 3 = 0 then 24 else 0 end,
       6, round((i.price * 0.45)::numeric, 2) * case when i.vendor_no = 'RTV02' then 0.9 else 1 end, 4, i.vendor_no, false,
       case when s.n = 4 then now() - interval '40 days' else now() end, 0, 0, 0,
       case when i.vendor_no = 'RTV02' then date '2027-03-31' else null end,
       case when i.vendor_no = 'RTV02' then round((i.price * 0.45)::numeric, 2) else null end,
       case when i.vendor_no = 'RTV02' then date '2026-09-01' else null end
from (values ('aaaaaaaa-0000-0000-0000-000000000001'::uuid, 1), ('bbbbbbbb-0000-0000-0000-000000000002'::uuid, 2), ('cccccccc-0000-0000-0000-000000000003'::uuid, 3), ('dddddddd-0000-0000-0000-000000000004'::uuid, 4)) as s(id, n),
     public.items i
where i.code ~ '^RT1[0-9][0-9]$' and substr(i.code, 3)::int between 100 and 123
on conflict (store_id, item_code) do nothing;
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, sales_qty, vendor_no, po_blocked, synced_at, transfer_in, unavailable, qty_sold_not_posted)
select 'aaaaaaaa-0000-0000-0000-000000000001', c, 2, 0, 6, 9, 4, v, false, now() - interval '30 days', 0, 0, 0 from (values ('RTS001', 'RTV01'), ('RTS002', 'RTV02')) t(c, v) on conflict (store_id, item_code) do nothing;
-- RTM001 deliberately has NO stock record and no sales (missing-data control).

-- Vendor cover (weeks of cover the buyer wants per supplier)
insert into public.vendor_cover (vendor_no, cover_weeks, updated_by, updated_at) values ('RTV01', 6, 'fixture', now()), ('RTV02', 8, 'fixture', now()), ('RTV03', 6, 'fixture', now()), ('RTV04', 4, 'fixture', now()) on conflict (vendor_no) do nothing;

-- Quotes and invoices (Alpha: three overdue invoices, one part-paid, one not yet due, one archived-by-status void; two quotes, one expired) and one overdue at Bravo
insert into public.documents (id, store_id, doc_type, doc_number, customer_name, customer_email, total_cents, due_date, payload, status, fulfilment, created_by, created_at) values
  ('d0c0aaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tax Invoice', 'INV-RT-0001', 'Rowan Hale',   'rowan@example.com', 150000, date '2026-08-01', '{"lines": []}'::jsonb, 'open',      null, 'a1@test.local', now() - interval '90 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tax Invoice', 'INV-RT-0002', 'Sam Okafor',   'sam@example.com',    80000, date '2026-09-01', '{"lines": []}'::jsonb, 'part_paid', null, 'a1@test.local', now() - interval '70 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tax Invoice', 'INV-RT-0003', 'Bea Lindqvist', null,                 42000, date '2026-09-15', '{"lines": []}'::jsonb, 'open',      null, 'a1@test.local', now() - interval '55 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tax Invoice', 'INV-RT-0004', 'Jo Marsh',      'jo@example.com',    99000, date '2027-06-01', '{"lines": []}'::jsonb, 'open',      null, 'a1@test.local', now() - interval '5 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a5', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tax Invoice', 'INV-RT-0005', 'Void Customer', 'void@example.com',  10000, date '2026-08-15', '{"lines": []}'::jsonb, 'void',      null, 'a1@test.local', now() - interval '80 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a6', 'aaaaaaaa-0000-0000-0000-000000000001', 'Quote',       'QUO-RT-0001', 'Ines Calder',   'ines@example.com',   62000, null, jsonb_build_object('validUntil', '2027-06-01', 'lines', '[]'::jsonb), 'open', null, 'a1@test.local', now() - interval '3 days'),
  ('d0c0aaaa-0000-4000-8000-0000000000a7', 'aaaaaaaa-0000-0000-0000-000000000001', 'Quote',       'QUO-RT-0002', 'Dev Anand',     null,                 31000, null, jsonb_build_object('validUntil', '2026-08-30', 'lines', '[]'::jsonb), 'open', null, 'a1@test.local', now() - interval '60 days'),
  ('d0c0bbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000002', 'Tax Invoice', 'INV-RT-1001', 'Bravo Buyer',   'bb@example.com',     55000, date '2026-08-20', '{"lines": []}'::jsonb, 'open',      null, 'b1@test.local', now() - interval '70 days')
on conflict do nothing;
insert into public.payments (id, document_id, store_id, kind, amount_cents, paid_on, reference, recorded_by, created_at)
select '9a9a0000-0000-4000-8000-0000000000a2', 'd0c0aaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'payment', 30000, date '2026-09-10', 'RT-PAY-1', 'a1@test.local', now() - interval '40 days'
where exists (select 1 from information_schema.columns where table_name = 'payments' and column_name = 'kind') on conflict do nothing;

-- Stocktake (Alpha, one saved full count with two variances) and label queue (Alpha: three labels waiting)
insert into public.stock_counts (id, store_id, kind, name, scope_type, scope_value, status, created_by, created_at, saved_at) values
  ('5c5c0000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'full', 'RT storage count', 'division', 'STORAGE', 'saved', 'a1@test.local', now() - interval '6 days', now() - interval '6 days') on conflict do nothing;
insert into public.stock_count_lines (id, count_id, store_id, item_code, counted, system_qty, unit_cost, description, division, category, vendor_no, uom, revision, updated_by, updated_at)
select gen_random_uuid(), '5c5c0000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', c, cnt, sys, 12, 'Count line ' || c, 'STORAGE', 'Baskets', 'RTV01', 'EA', 0, 'a1@test.local', now() - interval '6 days'
from (values ('RT100', 3, 8), ('RT108', 5, 5), ('RT116', 9, 4)) t(c, cnt, sys)
where not exists (select 1 from public.stock_count_lines l where l.count_id = '5c5c0000-0000-4000-8000-0000000000a1');
insert into public.label_queue (store_id, item_code, description, price, barcode, qty, discount, added_by, added_at, category, custom)
select 'aaaaaaaa-0000-0000-0000-000000000001', c, 'Label ' || c, 19.95, '930000000' || c, 2, '', 'a1@test.local', now() - interval '1 day', 'shelf', false
from unnest(array['RT100', 'RT101', 'RT102']) c on conflict do nothing;

-- Store procedures (found by keyword search; the embedding is a constant placeholder vector, so SEMANTIC ranking of these is not exercised)
insert into public.ai_docs (kind, title, version, published_at, roles, superseded, embed_model, ready)
select 'manual', 'RT Procedure: closing the store', 'retail-1', now(), array['store', 'manager', 'area', 'ops', 'admin'], false, 'none', true
where not exists (select 1 from public.ai_docs where title = 'RT Procedure: closing the store');
insert into public.ai_chunks (doc_id, ord, heading, body, roles, embedding)
select d.id, 1, 'Closing checklist', 'To close the store: count the till float, lock the stockroom, set the alarm and record the closing note in the diary.', array['store', 'manager', 'area', 'ops', 'admin'], (array_fill(0.01::real, array[768]))::vector
from public.ai_docs d where d.title = 'RT Procedure: closing the store' and not exists (select 1 from public.ai_chunks c where c.doc_id = d.id);
