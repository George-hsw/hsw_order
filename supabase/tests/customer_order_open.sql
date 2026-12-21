-- A customer order stays open after a deposit or full payment (109): it can still change and move Ordered and Arrived,
-- but never below what has been paid; quotes and tax invoices with money stay frozen. Uses ai/tests/seed.sql. Rolls back.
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
  mgrA uuid := 'a1a1a1a1-0000-0000-0000-000000000001';
  co uuid; inv uuid; n int;
begin
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment, created_by)
    values (A, 'Customer Order', 'CO-OPEN-1', 'Sarah Jones', 10000, '{"v":1}', 'to_order', 'a1@test.local') returning id into co;
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, created_by)
    values (A, 'Tax Invoice', 'INV-OPEN-1', 'Sarah Jones', 10000, '{"v":1}', 'a1@test.local') returning id into inv;
  insert into payments (document_id, store_id, kind, amount_cents) values (co, A, 'deposit', 10000), (inv, A, 'payment', 4000);
  update documents set status = 'paid' where id = co; -- what record-payment does (service role)
  update documents set status = 'part_paid' where id = inv;

  perform pg_temp.as_user(mgrA, 'a1@test.local');
  update documents set fulfilment = 'ordered' where id = co;
  get diagnostics n = row_count;                                      perform pg_temp.expect('a fully paid customer order is ticked Ordered', n = 1);
  update documents set fulfilment = 'arrived' where id = co;
  get diagnostics n = row_count;                                      perform pg_temp.expect('and Arrived', n = 1);
  update documents set payload = '{"v":2}', total_cents = 12000 where id = co;
  get diagnostics n = row_count;                                      perform pg_temp.expect('its lines and total can still change', n = 1);
  perform pg_temp.expect('a higher total makes it part paid again', (select status from documents where id = co) = 'part_paid');
  update documents set payload = '{"v":3}', total_cents = 10000 where id = co;
  perform pg_temp.expect('back to the amount paid makes it paid', (select status from documents where id = co) = 'paid');
  perform pg_temp.expect('the deposit is still on it', (select sum(amount_cents) from payments where document_id = co) = 10000);
  perform pg_temp.denied('the total cannot go below what has been paid', format($q$update documents set total_cents = 9000 where id = %L$q$, co));
  perform pg_temp.denied('its number cannot change', format($q$update documents set doc_number = 'CO-OPEN-9' where id = %L$q$, co));
  perform pg_temp.denied('its status cannot be set by hand', format($q$update documents set status = 'open' where id = %L$q$, co));
  perform pg_temp.denied('a tax invoice with a payment stays frozen', format($q$update documents set payload = '{"v":2}' where id = %L$q$, inv));
  perform pg_temp.back();
  raise notice 'ALL CUSTOMER ORDER CHECKS PASSED';
end $$;
rollback;
