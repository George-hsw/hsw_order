-- ai_item_assortment, ai_sales_series, ai_item_weekly (migration 126) against the committed ELF fixture (ai/tests/fixture_elf.sql, apply it first). LOCAL scratch database only.
-- Expected values are written by hand from the fixture table, not read back from the functions. Store A units per week: ELF001 wk30 3, wk32 3, wk34-36 4 each (18 over 12 weeks);
-- ELF002 wk35-36 4 each (8); ELF003 wk38-39 2 each (4); XELF004 wk40-41 45 each; ABC001 wk37-38 30 each. Stock: ELF001 4, ELF002 5, ELF003 2 (+6 on PO), XELF004 1, ABC001 3, ELF005 3 (never sold).
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
create or replace function pg_temp.codes(j jsonb) returns text language sql as $$ select coalesce(string_agg(x->>'item_code', ',' order by x->>'item_code'), '') from jsonb_array_elements(j) x $$;

select pg_temp.expect('fixture is loaded (run fixture_elf.sql first)', (select count(*) from public.sales_item_week where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' and item_code = 'ELF001') = 5);
select pg_temp.as_user('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local');

do $$
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; w8 int[] := array[202634,202635,202636,202637,202638,202639,202640,202641];
        w12 int[] := array[202630,202631,202632,202633,202634,202635,202636,202637,202638,202639,202640,202641]; j jsonb;
begin
  -- Q9: the eligible ASSORTMENT below five (strict), not only the lines that sold: ELF001 (4), ELF003 (2), ELF005 (3, never sold). Not ELF002 (exactly 5), not XELF004 (a different code)
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', null, null, 5) r;
  perform pg_temp.expect('Q9 ELF below 5 in stock = ELF001, ELF003, ELF005', pg_temp.codes(j) = 'ELF001,ELF003,ELF005');
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', null, null, null, 5) r;
  perform pg_temp.expect('5 or fewer adds ELF002', pg_temp.codes(j) = 'ELF001,ELF002,ELF003,ELF005');
  -- the sold subset over 12 weeks, below five: ELF001 and ELF003, $2,200 and 22 units (the follow-up chain of the brief)
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, w12, w12, 'ELF', null, null, 5, null, false, false, false, true) r;
  perform pg_temp.expect('sold subset below 5 = ELF001, ELF003', pg_temp.codes(j) = 'ELF001,ELF003');
  perform pg_temp.expect('sold subset totals $2,200 and 22 units', (select total_sales = 2200 and total_qty = 22 and matched = 2 from public.ai_item_assortment(A, w12, w12, 'ELF', null, null, 5, null, false, false, false, true) limit 1));
  -- excluding anything on order: ELF001 (and unsold ELF005); ELF003 has 6 on PO
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', null, null, 5, null, true) r;
  perform pg_temp.expect('exclude on order, below 5 = ELF001, ELF005', pg_temp.codes(j) = 'ELF001,ELF005');
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', null, null, null, null, false, true) r;
  perform pg_temp.expect('Q27 only what is on order = ELF003', pg_temp.codes(j) = 'ELF003');
  -- zero sales in the eight weeks, from the assortment: ELF005 only
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, w8, w12, 'ELF', null, null, null, null, false, false, false, false, true) r;
  perform pg_temp.expect('Q7 zero sales in 8 weeks = ELF005', pg_temp.codes(j) = 'ELF005');
  -- cover (units sold over the 12 loaded weeks / 12): ELF001 rate 1.5, cover (4+0)/1.5 = 2.67; ELF002 .667, 7.5; ELF003 .333, (2+6)/.333 = 24; ELF005 no rate, so no cover figure
  perform pg_temp.expect('cover ELF001 = 2.67 weeks', (select round(cover_weeks, 2) = 2.67 and rate = 1.5 from public.ai_item_assortment(A, '{}', w12, 'ELF', p_codes => array['ELF001'])));
  perform pg_temp.expect('cover ELF003 = 24 weeks', (select round(cover_weeks, 1) = 24.0 from public.ai_item_assortment(A, '{}', w12, 'ELF', p_codes => array['ELF003'])));
  perform pg_temp.expect('ELF005 has no cover figure (nothing sells)', (select cover_weeks is null and rate = 0 from public.ai_item_assortment(A, '{}', w12, 'ELF', p_codes => array['ELF005'])));
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', p_cover_below => 3) r;
  perform pg_temp.expect('Q28 under 3 weeks of cover = ELF001 only (ELF005 never sells, so it has no cover)', pg_temp.codes(j) = 'ELF001');
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, 'ELF', p_cover_above => 20) r;
  perform pg_temp.expect('Q18 more than 20 weeks of cover = ELF003 and the unsold ELF005', pg_temp.codes(j) = 'ELF003,ELF005');
  -- Whole store, no prefix: the fast sellers with the least cover
  select jsonb_agg(to_jsonb(r)) into j from public.ai_item_assortment(A, '{}', w12, null, null, null, null, null, false, false, false, false, false, 3) r where r.item_code ~ '^(ELF|XELF|ABC)';
  perform pg_temp.expect('whole-store cover under 3 weeks includes ABC001 (.6) and XELF004 (.13)', pg_temp.codes(j) = 'ABC001,ELF001,XELF004');
  -- sorting and totals: the totals cover every match, whatever the limit
  perform pg_temp.expect('sort by stock puts the lowest first', (select string_agg(item_code, ',' order by ord) from (select item_code, row_number() over () ord from public.ai_item_assortment(A, '{}', w12, 'ELF', p_sort => 'stock')) q) = 'ELF003,ELF005,ELF001,ELF002');
  perform pg_temp.expect('totals cover all matches with limit 1', (select count(*) = 1 and max(matched) = 4 and max(total_stock) = 14 from public.ai_item_assortment(A, '{}', w12, 'ELF', p_limit => 1)));
  -- literal text: an underscore or percent is an ordinary character; a different code never matches
  perform pg_temp.expect('E_F matches nothing (no wildcard)', not exists (select 1 from public.ai_item_assortment(A, '{}', w12, 'E_F')));
  perform pg_temp.expect('XELF004 is not an ELF prefix match', not exists (select 1 from public.ai_item_assortment(A, '{}', w12, 'ELF') where item_code = 'XELF004'));
  -- the series: five week rows for ELF over the eight weeks, adding up to $2,400 and 24 units; weeks 37, 40 and 41 have no ELF rows (the caller fills them with a real zero)
  perform pg_temp.expect('series has 5 week rows', (select count(*) = 5 from public.ai_sales_series(w8, A, 'ELF')));
  perform pg_temp.expect('series adds up to $2,400 / 24', (select sum(net_sales) = 2400 and sum(qty) = 24 from public.ai_sales_series(w8, A, 'ELF')));
  perform pg_temp.expect('series week 35 = $800, 8 units, 2 items', (select net_sales = 800 and qty = 8 and items = 2 from public.ai_sales_series(w8, A, 'ELF') where wk = 202635));
  perform pg_temp.expect('series below 5 in stock adds up to $1,600 / 16', (select sum(net_sales) = 1600 and sum(qty) = 16 from public.ai_sales_series(w8, A, 'ELF', null, 5)));
  perform pg_temp.expect('series by category adds up to the same', (select sum(net_sales) = 2400 from public.ai_sales_series(w8, A, 'ELF', null, null, null, false, 'category')));
  perform pg_temp.expect('item history ELF001: 3,3,4,4,4 units', (select string_agg(qty::int::text, ',' order by wk) = '3,3,4,4,4' from public.ai_item_weekly(A, array['ELF001'], w12)));
end $$;

-- another store's manager sees nothing of Store A, and a person with no sign-in cannot run any of the three
select pg_temp.back();
select pg_temp.as_user('b1b1b1b1-0000-0000-0000-000000000002', 'b1@test.local');
select pg_temp.expect('Bravo manager sees no Alpha assortment', not exists (select 1 from public.ai_item_assortment('aaaaaaaa-0000-0000-0000-000000000001', '{}', array[202641], 'ELF')));
select pg_temp.expect('Bravo manager sees no Alpha series', not exists (select 1 from public.ai_sales_series(array[202641, 202640, 202635], 'aaaaaaaa-0000-0000-0000-000000000001', 'ELF')));
select pg_temp.expect('Bravo manager sees no Alpha history', not exists (select 1 from public.ai_item_weekly('aaaaaaaa-0000-0000-0000-000000000001', array['ELF001'], array[202634])));
select pg_temp.back();
set local role anon;
do $$ begin
  begin perform * from public.ai_item_assortment('aaaaaaaa-0000-0000-0000-000000000001', '{}', '{}'); raise exception 'FAILED: anon ran the assortment'; exception when insufficient_privilege then null; end;
  begin perform * from public.ai_sales_series('{}', 'aaaaaaaa-0000-0000-0000-000000000001'); raise exception 'FAILED: anon ran the series'; exception when insufficient_privilege then null; end;
  begin perform * from public.ai_item_weekly('aaaaaaaa-0000-0000-0000-000000000001', '{}', '{}'); raise exception 'FAILED: anon ran the history'; exception when insufficient_privilege then null; end;
  raise notice 'ok  anon is denied all three';
end $$;
reset role;
do $$ begin raise notice 'ALL ASSORTMENT CHECKS PASSED'; end $$;
rollback;
