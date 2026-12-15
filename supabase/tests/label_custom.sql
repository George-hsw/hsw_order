-- Labels, own items (114): a line staff typed themselves is marked custom, keeps the mark when it moves to another label type,
-- and can be edited by its store only. Uses ai/tests/seed.sql. Rolls back.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;

do $$
declare
  alpha uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  stfA uuid := 'a2a2a2a2-0000-0000-0000-000000000003';
  mgrB uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
  r public.label_queue;
begin
  perform pg_temp.as_user(stfA, 'a2@test.local');
  perform queue_label(alpha, 'OWN1', 'Hand made basket', 24.95, null, 2, '', true);
  perform queue_label(alpha, 'SYS1', 'An item on the system', 9.95, null, 1);
  select * into r from label_queue where store_id = alpha and item_code = 'OWN1';
  perform pg_temp.expect('an own item is queued and marked', r.custom and r.qty = 2 and r.price = 24.95);
  perform pg_temp.expect('an item added the usual way is not marked', not (select custom from label_queue where store_id = alpha and item_code = 'SYS1'));

  update label_queue set item_code = 'OWN2', description = 'Hand made basket, large', price = 29.95 where store_id = alpha and item_code = 'OWN1' and category = '';
  select * into r from label_queue where store_id = alpha and item_code = 'OWN2';
  perform pg_temp.expect('its store can change the number, description and price', r.custom and r.description = 'Hand made basket, large' and r.price = 29.95 and r.qty = 2);

  perform move_labels(alpha, 'OWN2', '', 'hook');
  select * into r from label_queue where store_id = alpha and item_code = 'OWN2';
  perform pg_temp.expect('it keeps the mark when moved to a label type', r.custom and r.category = 'hook' and r.qty = 2);
  perform pg_temp.back();

  perform pg_temp.as_user(mgrB, 'b1@test.local');
  update label_queue set price = 1 where store_id = alpha and item_code = 'OWN2';
  perform pg_temp.expect('another store cannot see it', not exists (select 1 from label_queue where store_id = alpha));
  perform pg_temp.back();
  perform pg_temp.expect('nor change it', (select price from label_queue where store_id = alpha and item_code = 'OWN2') = 29.95);

  perform pg_temp.as_user(stfA, 'a2@test.local');
  perform take_labels(alpha, '[{"code":"OWN2","qty":99,"category":"hook"}]');
  perform pg_temp.back();
  perform pg_temp.expect('it is removed like any other line', not exists (select 1 from label_queue where store_id = alpha and item_code = 'OWN2'));
  raise notice 'ALL OWN LABEL CHECKS PASSED';
end $$;
rollback;
