-- ai_item_sales_filtered (migration 125) against the exact financial fixture of the George rebuild brief (section 11A). LOCAL scratch database only, after seed.sql.
-- Every figure below is an independent expected value written by hand from the fixture table, not read back from the function.
-- Runs inside one transaction and rolls back. A failed check raises "FAILED: <name>" and stops.
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;

-- Start clean whatever else is loaded (inside this transaction, so the rollback restores it): the committed fixture of fixture_elf.sql may be present.
delete from public.sales_item_week where fy = 2026 and week between 17 and 41 and item_code ~ '^(ELF|XELF|ABC|EL_|ELX|RET|MANY)';
delete from public.store_stock where item_code ~ '^(ELF|XELF|ABC|EL_|ELX|RET|MANY)';

-- Calendar: eight latest completed weeks 202634..202641 and the four before them 202630..202633. Store A = Alpha, Store B = Bravo (seed.sql).
insert into public.sales_weeks (fy, week, week_start, week_end)
select 2026, w, date '2026-01-05' + (w - 1) * 7, date '2026-01-11' + (w - 1) * 7 from generate_series(30, 41) w on conflict do nothing;

insert into public.items (code, description, status, blocked) values
  ('ELF001', 'Elfa shelf', 'ACTIVE', false), ('ELF002', 'Elfa basket', 'ACTIVE', false), ('ELF003', 'Elfa drawer', 'ACTIVE', false),
  ('XELF004', 'Not an ELF code', 'ACTIVE', false), ('ABC001', 'Other thing', 'ACTIVE', false), ('ELF005', 'Elfa unsold', 'ACTIVE', false),
  ('EL_01', 'Underscore 100% item', 'ACTIVE', false), ('ELX01', 'Wildcard decoy', 'ACTIVE', false), ('RET001', 'Returned item', 'ACTIVE', false)
on conflict (code) do nothing;
insert into public.items (code, description, status, blocked) select 'MANY' || lpad(g::text, 3, '0'), 'Many item', 'ACTIVE', false from generate_series(1, 250) g on conflict (code) do nothing;

do $$
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002'; w int;
begin
  -- Store A, latest 8 weeks, split over several weeks: ELF001 12 units $1,200 (3 weeks), ELF002 8/$800 (2), ELF003 4/$400 (2), XELF004 90/$9,000 (2), ABC001 60/$6,000 (2)
  for w in 34..36 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF001', 4, 400); end loop;
  for w in 35..36 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF002', 4, 400); end loop;
  for w in 38..39 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ELF003', 2, 200); end loop;
  for w in 40..41 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'XELF004', 45, 4500); end loop;
  for w in 37..38 loop insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, w, A, 'ABC001', 30, 3000); end loop;
  -- Store B ELF001 $50,000 (outside A's scope), same weeks
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, 34, B, 'ELF001', 250, 25000), (2026, 35, B, 'ELF001', 250, 25000);
  -- A's ELF001 in the four weeks before: $600, 6 units
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) values (2026, 30, A, 'ELF001', 3, 300), (2026, 32, A, 'ELF001', 3, 300);
  -- Edge cases in weeks outside the eight: wildcard characters, returns, more than 200 matches
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales, description) values
    (2026, 20, A, 'EL_01', 1, 10, 'Underscore 100% item'), (2026, 20, A, 'ELX01', 1, 10, 'Wildcard decoy'),
    (2026, 18, A, 'RET001', 5, 500, ''), (2026, 19, A, 'RET001', -1, -100, '');
  insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) select 2026, 17, A, 'MANY' || lpad(g::text, 3, '0'), 1, 10 from generate_series(1, 250) g;
  -- Stock: ELF001 4 on hand, ELF002 exactly 5, ELF003 2 with 6 on PO, XELF004 1, ABC001 3, ELF005 3 (eligible, never sold)
  insert into public.store_stock (store_id, item_code, inventory, qty_on_po) values
    (A, 'ELF001', 4, 0), (A, 'ELF002', 5, 0), (A, 'ELF003', 2, 6), (A, 'XELF004', 1, 0), (A, 'ABC001', 3, 0), (A, 'ELF005', 3, 0);
end $$;

do $$
declare
  A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  wk8 int[] := array(select 202600 + g from generate_series(34, 41) g);
  wk12 int[] := array(select 202600 + g from generate_series(30, 41) g);
  r record; n int; s numeric; q numeric; codes text;
begin
  perform pg_temp.as_user('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local');

  select max(total_sales), max(total_qty), max(matched), string_agg(item_code, ',' order by item_code) into s, q, n, codes from public.ai_item_sales_filtered(wk8, A, 'ELF');
  perform pg_temp.expect('8 weeks ELF = $2,400', s = 2400);
  perform pg_temp.expect('8 weeks ELF = 24 units', q = 24);
  perform pg_temp.expect('8 weeks ELF has exactly the three contributing codes (not XELF004, not store B)', codes = 'ELF001,ELF002,ELF003' and n = 3);
  select sum(net_sales) into s from public.sales_item_week where wk = any (wk8);
  perform pg_temp.expect('unfiltered control for store A = $17,400 (store B hidden by RLS)', s = 17400);
  select item_code into codes from public.ai_item_sales_filtered(wk8, A, 'ELF') limit 1;
  perform pg_temp.expect('ranked after filtering: ELF001 first', codes = 'ELF001');

  select max(total_sales), max(total_qty) into s, q from public.ai_item_sales_filtered(wk12, A, 'elf');
  perform pg_temp.expect('12 weeks ELF (lower-case prefix) = $3,000 / 30 units', s = 3000 and q = 30);

  select max(total_sales), max(total_qty), string_agg(item_code, ',' order by item_code) into s, q, codes from public.ai_item_sales_filtered(wk12, A, 'ELF', p_stock_below => 5);
  perform pg_temp.expect('12 weeks, sold items with fewer than 5 on hand = ELF001+ELF003, $2,200 / 22', s = 2200 and q = 22 and codes = 'ELF001,ELF003');
  select string_agg(item_code, ',' order by item_code) into codes from public.ai_item_sales_filtered(wk12, A, 'ELF', p_stock_at_most => 5);
  perform pg_temp.expect('exactly five is kept by "at most 5" but not by "below 5"', codes = 'ELF001,ELF002,ELF003');

  select max(total_sales), max(total_qty), string_agg(item_code, ',') into s, q, codes from public.ai_item_sales_filtered(wk12, A, 'ELF', p_stock_below => 5, p_exclude_on_order => true);
  perform pg_temp.expect('exclude anything on order = ELF001 only, $1,800 / 18', s = 1800 and q = 18 and codes = 'ELF001');

  select string_agg(item_code, ',') into codes from public.ai_item_sales_filtered(wk8, A, 'ELF', p_no_sales => true);
  perform pg_temp.expect('zero sales: only the eligible, unsold ELF005', codes = 'ELF005');
  select count(*) into n from public.ai_item_sales_filtered(wk8, A, 'ELF', p_no_sales => true) where had_rows;
  perform pg_temp.expect('ELF005 is "no activity", not a net-zero row', n = 0);

  select max(total_sales), max(total_qty) into s, q from public.ai_item_sales_filtered(wk8, A, 'ABC');
  perform pg_temp.expect('a non-ELF prefix works the same way', s = 6000 and q = 60);
  select count(*) into n from public.ai_item_sales_filtered(wk8, A, 'ZZZ');
  perform pg_temp.expect('no match returns no rows (the caller says so; never a store total)', n = 0);

  select count(*), max(matched) into n, q from public.ai_item_sales_filtered(array[202620], A, 'EL_');
  perform pg_temp.expect('underscore is literal: EL_ matches EL_01 only', n = 1 and q = 1);
  select count(*) into n from public.ai_item_sales_filtered(array[202620], A, 'EL%');
  perform pg_temp.expect('percent is literal: EL% matches nothing', n = 0);
  select count(*) into n from public.ai_item_sales_filtered(array[202620], A, null, '100%');
  perform pg_temp.expect('description search treats % literally', n = 1);
  select count(*) into n from public.ai_item_sales_filtered(array[202620], A, null, 'zzz%');
  perform pg_temp.expect('description wildcard does not match', n = 0);

  select max(total_sales), max(total_qty) into s, q from public.ai_item_sales_filtered(array[202618, 202619], A, 'RET');
  perform pg_temp.expect('returns are signed: $500 sold less $100 returned = $400 / 4 units', s = 400 and q = 4);

  select count(*), max(matched), max(total_sales) into n, q, s from public.ai_item_sales_filtered(array[202617], A, 'MANY', p_limit => 200);
  perform pg_temp.expect('more than 200 matches: 200 rows, matched = 250, total covers all 250 ($2,500)', n = 200 and q = 250 and s = 2500);

  -- Store B's user cannot read A's sales through the function, and sees B's own
  perform pg_temp.back();
  perform pg_temp.as_user('b1b1b1b1-0000-0000-0000-000000000002', 'b1@test.local');
  select count(*) into n from public.ai_item_sales_filtered(wk8, A, 'ELF');
  perform pg_temp.expect('another store manager gets nothing for store A', n = 0);
  select max(total_sales) into s from public.ai_item_sales_filtered(wk8, B, 'ELF');
  perform pg_temp.expect('store B sees its own $50,000 (and never adds it to A)', s = 50000);
  perform pg_temp.back();

  -- Anonymous callers have no execute right
  begin
    perform set_config('request.jwt.claims', '{}', true); execute 'set local role anon';
    perform 1 from public.ai_item_sales_filtered(wk8, A, 'ELF');
    raise exception 'FAILED: anon was allowed';
  exception when insufficient_privilege then raise notice 'ok  anon cannot execute'; end;
  perform pg_temp.back();
  raise notice 'ALL ITEM-SALES CHECKS PASSED';
end $$;
rollback;
