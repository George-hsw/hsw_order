-- Synthetic data for the isolated AI build. No real stores, people or figures. Run as the database owner on the LOCAL scratch database only.
-- Two stores (Alpha, Bravo), five people: a1 manager of Alpha, b1 manager of Bravo, a2 store user at Alpha, g admin, n a user with the assistant off.

insert into public.stores (id, name, code) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Store', 'ALPHA'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'Bravo Store', 'BRAVO')
on conflict do nothing;

insert into auth.users (id, email) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local'), ('b1b1b1b1-0000-0000-0000-000000000002', 'b1@test.local'),
  ('a2a2a2a2-0000-0000-0000-000000000003', 'a2@test.local'), ('99999999-0000-0000-0000-000000000009', 'admin@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'noai@test.local')
on conflict do nothing;
insert into public.app_users (user_id, email, full_name, is_admin, ai_enabled) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local', 'A One', false, true),
  ('b1b1b1b1-0000-0000-0000-000000000002', 'b1@test.local', 'B One', false, true),
  ('a2a2a2a2-0000-0000-0000-000000000003', 'a2@test.local', 'A Two', false, true),
  ('99999999-0000-0000-0000-000000000009', 'admin@test.local', 'Admin', true, true),
  ('eeeeeeee-0000-0000-0000-000000000005', 'noai@test.local', 'No AI', false, false)
on conflict do nothing;
insert into public.store_members (user_id, store_id, role) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'manager'),
  ('b1b1b1b1-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'manager'),
  ('a2a2a2a2-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'staff'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'staff')
on conflict do nothing;

insert into public.sales_weeks (fy, week, week_start, week_end) values (2026, 45, current_date - 6, current_date) on conflict do nothing; -- dated from today, so the sales are always fresh enough for the 10-day limit
insert into public.store_week (fy, week, store_name, co_fran, store_id, ty_sales, ly_sales, ty_trans, qty_sold, basket, gp_ty) values
  (2026, 45, 'Alpha Store', 'Company', 'aaaaaaaa-0000-0000-0000-000000000001', 50000.5, 40000, 300, 900, 166.67, 20000),
  (2026, 45, 'Bravo Store', 'Company', 'bbbbbbbb-0000-0000-0000-000000000002', 99999, 80000, 700, 2000, 142.86, 40000)
on conflict do nothing;
insert into public.report_uploads (kind, fy, week, row_count) values ('weekly', 2026, 45, 2);

insert into public.items (code, description) values ('X1', 'Drawer unit') on conflict do nothing;
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'X1', 14, 2, 1, 7),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'X1', 999, 0, 1, 1)
on conflict do nothing;
insert into public.sync_runs (store_id, ok, rows, finished_at) values
  ('aaaaaaaa-0000-0000-0000-000000000001', true, 1, now()), ('bbbbbbbb-0000-0000-0000-000000000002', true, 1, now());

insert into public.app_events (user_id, email, kind) values ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local', 'session_start');


-- Order supporter, kept apart from the stores above so the earlier checks are untouched. Charlie has a beach item, a picnic item and a plain item
-- from one vendor (V100), 4 a week of each for 13 weeks. Delta sells 50 a week of the beach item. c1 manages Charlie, c2 is a store user there, d1 manages Delta.
-- The migrations load the real store list, which is near the 25-store cap; switch those off in this scratch copy to make room.
update public.stores set active = false where code not in ('ALPHA', 'BRAVO');
insert into public.stores (id, name, code) values
  ('cccccccc-0000-0000-0000-000000000003', 'Charlie Store', 'CHARL'), ('dddddddd-0000-0000-0000-000000000004', 'Delta Store', 'DELTA') on conflict do nothing;
insert into auth.users (id, email) values
  ('c1c1c1c1-0000-0000-0000-000000000011', 'c1@test.local'), ('c2c2c2c2-0000-0000-0000-000000000012', 'c2@test.local'), ('d1d1d1d1-0000-0000-0000-000000000013', 'd1@test.local') on conflict do nothing;
insert into public.app_users (user_id, email, full_name, is_admin, ai_enabled) values
  ('c1c1c1c1-0000-0000-0000-000000000011', 'c1@test.local', 'C One', false, true), ('c2c2c2c2-0000-0000-0000-000000000012', 'c2@test.local', 'C Two', false, true),
  ('d1d1d1d1-0000-0000-0000-000000000013', 'd1@test.local', 'D One', false, true) on conflict do nothing;
insert into public.store_members (user_id, store_id, role) values
  ('c1c1c1c1-0000-0000-0000-000000000011', 'cccccccc-0000-0000-0000-000000000003', 'manager'), ('c2c2c2c2-0000-0000-0000-000000000012', 'cccccccc-0000-0000-0000-000000000003', 'staff'),
  ('d1d1d1d1-0000-0000-0000-000000000013', 'dddddddd-0000-0000-0000-000000000004', 'manager') on conflict do nothing;
insert into public.sync_runs (store_id, ok, rows, finished_at) values
  ('cccccccc-0000-0000-0000-000000000003', true, 1, now()), ('dddddddd-0000-0000-0000-000000000004', true, 1, now());
insert into public.sales_weeks (fy, week, week_start, week_end)
  select 2026, w, date '2026-08-17' + (w - 33) * 7, date '2026-08-23' + (w - 33) * 7 from generate_series(33, 44) w on conflict do nothing;
insert into public.items (code, description, category, division) values
  ('BEACH1', 'Beach tub', 'Beach', 'Outdoor'), ('PIC1', 'Picnic box', 'Picnic', 'Outdoor'), ('GEN1', 'Kitchen tub', 'Kitchen', 'Home') on conflict do nothing;
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, vendor_no) values
  ('cccccccc-0000-0000-0000-000000000003', 'BEACH1', 0, 0, 1, 10, 'V100'), ('cccccccc-0000-0000-0000-000000000003', 'PIC1', 0, 0, 1, 5, 'V100'),
  ('cccccccc-0000-0000-0000-000000000003', 'GEN1', 0, 0, 1, 8, 'V100'), ('dddddddd-0000-0000-0000-000000000004', 'BEACH1', 0, 0, 1, 10, 'V100') on conflict do nothing;
insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales)
  select 2026, w, 'cccccccc-0000-0000-0000-000000000003', c, 4, 40 from generate_series(33, 45) w, unnest(array['BEACH1', 'PIC1', 'GEN1']) c on conflict do nothing;
insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales)
  select 2026, w, 'dddddddd-0000-0000-0000-000000000004', 'BEACH1', 50, 500 from generate_series(33, 45) w on conflict do nothing;

-- Sales analyst and Quote supporter, kept apart again in their own store (Echo) so the earlier checks are untouched. e1 manages Echo.
-- Echo's last two weeks: week 45 sold 12000 from 300 transactions, week 44 sold 13500 from 250 (so the dollars fell although transactions rose:
-- the basket shrank). Item sales for both weeks. Four documents: an open quote that has not expired (two item lines), an expired quote, a part-paid
-- invoice past its due date, and a customer order still to be ordered. Alpha has a quote with the same number 1042 and a secret item, which Echo must never reach.
insert into public.stores (id, name, code) values ('ffffffff-0000-0000-0000-000000000006', 'Echo Store', 'ECHOS') on conflict do nothing;
insert into auth.users (id, email) values ('e1e1e1e1-0000-0000-0000-000000000014', 'e1@test.local') on conflict do nothing;
insert into public.app_users (user_id, email, full_name, is_admin, ai_enabled) values ('e1e1e1e1-0000-0000-0000-000000000014', 'e1@test.local', 'E One', false, true) on conflict do nothing;
insert into public.store_members (user_id, store_id, role) values ('e1e1e1e1-0000-0000-0000-000000000014', 'ffffffff-0000-0000-0000-000000000006', 'manager') on conflict do nothing;
insert into public.sync_runs (store_id, ok, rows, finished_at) values ('ffffffff-0000-0000-0000-000000000006', true, 1, now());
insert into public.store_week (fy, week, store_name, co_fran, store_id, ty_sales, ly_sales, ty_trans, qty_sold, basket, gp_ty) values
  (2026, 44, 'Echo Store', 'Company', 'ffffffff-0000-0000-0000-000000000006', 13500, 9000, 250, 800, 54, 5500),
  (2026, 45, 'Echo Store', 'Company', 'ffffffff-0000-0000-0000-000000000006', 12000, 10000, 300, 900, 40, 5000) on conflict do nothing;
insert into public.items (code, description, category, division) values
  ('Z1', 'Zed tub', 'Tubs', 'Home'), ('Z2', 'Zee crate', 'Crates', 'Home'), ('ECH100', 'Tan shelf', 'Shelves', 'Home'), ('ECH200', 'Ana drawer', 'Drawers', 'Home') on conflict do nothing;
insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values
  (2026, 45, 'ffffffff-0000-0000-0000-000000000006', 'Z1', 30, 900), (2026, 45, 'ffffffff-0000-0000-0000-000000000006', 'Z2', 10, 500),
  (2026, 44, 'ffffffff-0000-0000-0000-000000000006', 'Z1', 10, 300), (2026, 44, 'ffffffff-0000-0000-0000-000000000006', 'Z2', 20, 1000) on conflict do nothing;
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, vendor_no, qty_sold_not_posted) values
  ('ffffffff-0000-0000-0000-000000000006', 'ECH100', 5, 4, 1, 10, 'V9', -2), ('ffffffff-0000-0000-0000-000000000006', 'ECH200', 0, 10, 1, 10, 'V9', 0) on conflict do nothing;
insert into public.documents (id, store_id, doc_type, doc_number, customer_name, customer_email, total_cents, due_date, payload, status, fulfilment, created_by, created_at) values
  ('d0c00000-0000-4000-8000-000000000001', 'ffffffff-0000-0000-0000-000000000006', 'Quote', 'QUO-ECH-1042', 'Pat Smith', 'pat@example.com', 125050, null,
   jsonb_build_object('validUntil', (current_date + 5)::text, 'lines', jsonb_build_array(jsonb_build_object('code', 'ECH100', 'qty', '2'), jsonb_build_object('code', 'ECH200', 'qty', ''))), 'open', null, 'e1@test.local', now() - interval '10 days'),
  ('d0c00000-0000-4000-8000-000000000002', 'ffffffff-0000-0000-0000-000000000006', 'Quote', 'QUO-ECH-1040', 'Lee Jones', null, 50000, null,
   jsonb_build_object('validUntil', (current_date - 5)::text, 'lines', '[]'::jsonb), 'open', null, 'e1@test.local', now() - interval '40 days'),
  ('d0c00000-0000-4000-8000-000000000003', 'ffffffff-0000-0000-0000-000000000006', 'Tax Invoice', 'INV-ECH-1043', 'Sam Wu', null, 80000, current_date - 3,
   '{"lines": []}'::jsonb, 'part_paid', null, 'e1@test.local', now() - interval '20 days'),
  ('d0c00000-0000-4000-8000-000000000004', 'ffffffff-0000-0000-0000-000000000006', 'Customer Order', 'ORD-ECH-1044', 'Kim Ho', null, 30000, null,
   '{"lines": []}'::jsonb, 'open', 'to_order', 'e1@test.local', now() - interval '2 days'),
  ('d0c00000-0000-4000-8000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000001', 'Quote', 'QUO-ALP-1042', 'Other Store Customer', null, 99999900, null,
   '{"lines": [{"code": "SECRETB", "qty": "9"}]}'::jsonb, 'open', null, 'a1@test.local', now()) on conflict do nothing;
insert into public.payments (document_id, store_id, kind, amount_cents, paid_on) values
  ('d0c00000-0000-4000-8000-000000000003', 'ffffffff-0000-0000-0000-000000000006', 'deposit', 30000, current_date - 15),
  ('d0c00000-0000-4000-8000-000000000001', 'ffffffff-0000-0000-0000-000000000006', 'deposit', 20000, current_date - 8),
  ('d0c00000-0000-4000-8000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000001', 'deposit', 777700, current_date);

-- Sales outlook: Foxtrot has 12 loaded weeks (34 to 45) so the outlook has a history to work from. Sales: $10,000 a week, then $15,000 for the last three.
-- FOX100 sold 6 a week, then 10 for the last three: average (9 x 6 + 3 x 10) / 12 = 7 a week, 91 over 13 weeks, last 4 weeks average 9 (running higher).
-- Stock 20 less 2 not posted = 18, plus 6 on order = 24, which lasts 3 weeks; to hold 4 weeks (28) it needs 4, so one box of 6.
insert into public.stores (id, name, code) values ('ffffffff-0000-0000-0000-000000000007', 'Foxtrot Store', 'FOXS') on conflict do nothing;
insert into auth.users (id, email) values ('f1f1f1f1-0000-0000-0000-000000000015', 'f1@test.local') on conflict do nothing;
insert into public.app_users (user_id, email, full_name, is_admin, ai_enabled) values ('f1f1f1f1-0000-0000-0000-000000000015', 'f1@test.local', 'F One', false, true) on conflict do nothing;
insert into public.store_members (user_id, store_id, role) values ('f1f1f1f1-0000-0000-0000-000000000015', 'ffffffff-0000-0000-0000-000000000007', 'manager') on conflict do nothing;
insert into public.sync_runs (store_id, ok, rows, finished_at) values ('ffffffff-0000-0000-0000-000000000007', true, 1, now());
insert into public.store_week (fy, week, store_name, co_fran, store_id, ty_sales, ly_sales, ty_trans, qty_sold, basket, gp_ty)
  select 2026, w, 'Foxtrot Store', 'Company', 'ffffffff-0000-0000-0000-000000000007', case when w >= 43 then 15000 else 10000 end, 9000, 250, 800, 50, 4000 from generate_series(34, 45) w on conflict do nothing;
insert into public.items (code, description, category, division) values ('FOX100', 'Fox shelf', 'Shelves', 'Home') on conflict do nothing;
insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales)
  select 2026, w, 'ffffffff-0000-0000-0000-000000000007', 'FOX100', case when w >= 43 then 10 else 6 end, 100 from generate_series(34, 45) w on conflict do nothing;
insert into public.store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, vendor_no, qty_sold_not_posted)
  values ('ffffffff-0000-0000-0000-000000000007', 'FOX100', 20, 6, 6, 10, 'V9', -2) on conflict do nothing;

-- Items from NAV carry a status, and only ACTIVE, NEW and TOS can be ordered (migration 082).
update public.items set status = 'ACTIVE' where coalesce(status, '') = '';
-- Purchasing promotions (108): Charlie's BEACH1 and PIC1 are on a promotional cost that began today. 4 a week each, no stock.
update public.store_stock set store_cost = 8, normal_cost = 10, cost_promo_from = current_date, cost_promo_until = current_date + 13 where store_id = 'cccccccc-0000-0000-0000-000000000003' and item_code = 'BEACH1';
update public.store_stock set store_cost = 4, normal_cost = 5, cost_promo_from = current_date, cost_promo_until = current_date + 6 where store_id = 'cccccccc-0000-0000-0000-000000000003' and item_code = 'PIC1';
