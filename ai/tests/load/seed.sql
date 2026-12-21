-- Load-test data: 30 synthetic stores, 5 synthetic users each (150), different sales per store so a cross-store leak is visible in any answer.
-- Store NN sells ELF001 for NN x $100 a week over weeks 34-41, so its 8-week ELF total is NN x $800 and nobody else's. LOCAL scratch database only.
-- The app caps active stores at 25 (trigger enforce_store_cap); the load test needs 30, so the cap is off for this scratch database only.
alter table public.stores disable trigger user;
do $$
declare s uuid; u uuid; n int; k int; w int;
begin
  for n in 1..30 loop
    s := ('10000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid;
    insert into public.stores (id, name, code) values (s, 'Load Store ' || lpad(n::text, 2, '0'), 'LOAD' || lpad(n::text, 2, '0')) on conflict do nothing;
    for w in 34..41 loop
      insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, s, 'ELF001', n, n * 100) on conflict do nothing;
      insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, s, 'ABC001', 2 * n, n * 50) on conflict do nothing;
    end loop;
    insert into public.store_stock (store_id, item_code, inventory, qty_on_po) values (s, 'ELF001', n % 7, 0), (s, 'ABC001', 20, 0) on conflict do nothing;
    insert into public.sync_runs (store_id, started_at, finished_at, ok, rows, message) values (s, timestamptz '2026-10-21 11:00+11', timestamptz '2026-10-21 11:05+11', true, 16, 'load fixture');
    for k in 1..5 loop
      u := ('20000000-0000-0000-' || lpad(n::text, 4, '0') || '-' || lpad(k::text, 12, '0'))::uuid;
      insert into auth.users (id, email) values (u, 'load' || lpad(n::text, 2, '0') || '_' || k || '@test.local') on conflict do nothing;
      insert into public.app_users (user_id, email, full_name, is_admin, ai_enabled) values (u, 'load' || lpad(n::text, 2, '0') || '_' || k || '@test.local', 'Load ' || n || '-' || k, false, true) on conflict do nothing;
      insert into public.store_members (user_id, store_id, role) values (u, s, case when k <= 2 then 'manager' else 'staff' end) on conflict do nothing;
    end loop;
  end loop;
end $$;
alter table public.stores enable trigger user;
