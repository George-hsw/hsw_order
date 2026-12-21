-- EX-APL items no store ranges (116): every signed-in user and store login may read them, for Labels and Price check; only the sync writes.
-- Uses ai/tests/seed.sql. Rolls back.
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
  stfA uuid := 'a2a2a2a2-0000-0000-0000-000000000003';
  n int;
begin
  insert into nav_items (code, description, price, status, barcode) values ('MAD26142', 'MARINA OAT MIRROR 90X56X4.5CM', 279, 'EX-APL', '9320947210609');

  perform pg_temp.as_user(stfA, 'a2@test.local');
  select count(*) into n from nav_items where barcode = '9320947210609' and status = 'EX-APL';
  perform pg_temp.expect('store staff find an unranged EX-APL item by its barcode', n = 1);
  perform pg_temp.denied('but cannot add one', $q$insert into nav_items (code) values ('ZZZ1')$q$);
  begin -- refused outright, or (with Supabase's table grants) no row the rules let it change
    update nav_items set price = 1 where code = 'MAD26142';
    delete from nav_items where code = 'MAD26142';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.back();
  perform pg_temp.expect('nor change or delete one', (select price from nav_items where code = 'MAD26142') = 279);

  perform pg_temp.expect('a store login may read it', 'nav_items' = any(staff_device_tables()));
  raise notice 'ALL NAV ITEMS CHECKS PASSED';
end $$;
rollback;
