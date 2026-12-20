-- Deterministic synthetic fixture for the George rebuild acceptance tests (brief section 11A). LOCAL scratch database only, after seed.sql and migration 125.
-- Time is frozen by the tests at Wednesday 2026-10-21, so the eight latest completed Monday-Sunday weeks are 2026 weeks 34-41 (week 41 ends Sunday 2026-10-18)
-- and the four before them are weeks 30-33. Store A = Alpha, Store B = Bravo. Re-runnable: it clears its own rows first.
delete from public.sales_item_week where item_code in ('ELF001','ELF002','ELF003','XELF004','ABC001','ELF005') and fy = 2026 and week between 30 and 41;
delete from public.store_stock where item_code in ('ELF001','ELF002','ELF003','XELF004','ABC001','ELF005');

insert into public.sales_weeks (fy, week, week_start, week_end)
select 2026, w, date '2026-01-05' + (w - 1) * 7, date '2026-01-11' + (w - 1) * 7 from generate_series(1, 41) w on conflict do nothing;

insert into public.items (code, description, status, blocked) values
  ('ELF001', 'Elfa shelf', 'ACTIVE', false), ('ELF002', 'Elfa basket', 'ACTIVE', false), ('ELF003', 'Elfa drawer', 'ACTIVE', false),
  ('XELF004', 'Not an ELF code', 'ACTIVE', false), ('ABC001', 'Other thing', 'ACTIVE', false), ('ELF005', 'Elfa unsold', 'ACTIVE', false)
on conflict (code) do nothing;

do $$
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002'; w int;
begin
  for w in 34..36 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF001', 4, 400); end loop;   -- 12 / $1,200
  for w in 35..36 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF002', 4, 400); end loop;   -- 8 / $800
  for w in 38..39 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF003', 2, 200); end loop;   -- 4 / $400
  for w in 40..41 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'XELF004', 45, 4500); end loop; -- 90 / $9,000
  for w in 37..38 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ABC001', 30, 3000); end loop;   -- 60 / $6,000
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, 34, B, 'ELF001', 250, 25000), (2026, 35, B, 'ELF001', 250, 25000); -- Store B, $50,000
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, 30, A, 'ELF001', 3, 300), (2026, 32, A, 'ELF001', 3, 300);      -- the four weeks before: $600 / 6
  -- a week where every other item sold, so each week 30-41 has an upload for Store A and Store B
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) select 2026, g, A, 'ABC001', 0, 0 from generate_series(30, 41) g where not exists (select 1 from public.sales_item_week x where x.fy = 2026 and x.week = g and x.store_id = A);
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) select 2026, g, B, 'ABC001', 0, 0 from generate_series(30, 41) g where not exists (select 1 from public.sales_item_week x where x.fy = 2026 and x.week = g and x.store_id = B);
  insert into public.store_stock (store_id, item_code, inventory, qty_on_po, vendor_no, moq, store_cost) values
    (A, 'ELF001', 4, 0, 'ELFV01', 1, 100), (A, 'ELF002', 5, 0, 'ELFV01', 1, 60), (A, 'ELF003', 2, 6, 'ELFV01', 1, 80), (A, 'XELF004', 1, 0, 'XV01', 1, 10), (A, 'ABC001', 3, 0, 'ABCV01', 1, 10), (A, 'ELF005', 3, 0, 'ELFV01', 1, 5);
end $$;
-- Store A's stock was synced "now" (the test clock is frozen at 2026-10-21 12:00 Melbourne, so the sync is stamped to match).
delete from public.sync_runs where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' and message = 'fixture';
insert into public.sync_runs (store_id, started_at, finished_at, ok, rows, message) values ('aaaaaaaa-0000-0000-0000-000000000001', timestamptz '2026-10-21 11:00+11', timestamptz '2026-10-21 11:05+11', true, 6, 'fixture');
