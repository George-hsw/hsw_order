-- Role cleanup (102): no area managers; Order and Sales are the store manager's; store staff keep the four areas. Uses ai/tests/seed.sql. Rolls back.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
create or replace function pg_temp.denied(name text, stmt text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok  % (%)', name, sqlerrm; return; end;
  raise exception 'FAILED (was allowed): %', name;
end $$;

do $$
declare
  A uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  mgr uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; stf uuid := 'a2a2a2a2-0000-0000-0000-000000000003';
  n int; oid uuid;
begin
  perform pg_temp.denied('nobody can be made an area manager', format($q$update app_users set sees_all_sales = true where user_id = %L$q$, stf));

  insert into orders (store_id, vendor_no, status) values (A, 'VROLE', 'open') returning id into oid;

  perform pg_temp.as_user(mgr, 'a1@test.local');
  select count(*) into n from orders where id = oid;               perform pg_temp.expect('the manager reads the store''s orders', n = 1);
  select count(*) into n from store_week where store_id = A;       perform pg_temp.expect('and its sales', n > 0);
  perform * from store_ranks(A, 2026, 45);                        perform pg_temp.expect('and its ranking', true);
  perform open_order(A, 'VMGR');                                  perform pg_temp.expect('and starts one', true);
  perform pg_temp.back();

  perform pg_temp.as_user(stf, 'a2@test.local');
  select count(*) into n from orders;                             perform pg_temp.expect('store staff see no orders', n = 0);
  select count(*) into n from order_lines;                        perform pg_temp.expect('nor order lines', n = 0);
  perform pg_temp.denied('store staff cannot start an order', format($q$select open_order(%L, 'VNEW')$q$, A));
  select count(*) into n from store_week;                         perform pg_temp.expect('store staff see no sales weeks of a store', n = 0);
  select count(*) into n from sales_item_week;                    perform pg_temp.expect('nor item sales', n = 0);
  perform pg_temp.denied('nor the chain totals', 'select * from chain_week(2026, 45)');
  perform pg_temp.denied('nor the ranking', format($q$select * from store_ranks(%L, 2026, 45)$q$, A));
  select count(*) into n from stores where id = A;                perform pg_temp.expect('store staff still work in their store', n = 1);
  select count(*) into n from items;                              perform pg_temp.expect('and see the items', n > 0);
  perform pg_temp.back();

  raise notice 'ALL ROLE CHECKS PASSED';
end $$;
rollback;
