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

insert into public.sales_weeks (fy, week, week_start, week_end) values (2026, 45, '2026-11-09', '2026-11-15') on conflict do nothing;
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
