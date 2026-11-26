-- A store person's working day against the real database rules (row-level security on, signed in as them), and the things they must not be able to do.
-- Run after run-local.sh:  docker exec -i hsw_ai_pg psql -q -U postgres < ai/tests/store_day.sql
-- Everything happens inside one transaction that is rolled back, so nothing is left behind. Alpha Store staff = a2, Alpha manager = a1, Bravo manager = b1.
\set ON_ERROR_STOP 1
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated', 'aal', 'aal1')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.ok(name text, good boolean) returns void language plpgsql as $$
begin if good is not true then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
-- passes when the statement is refused, or silently changes nothing
create or replace function pg_temp.refused(name text, stmt text) returns void language plpgsql as $$
declare n bigint;
begin
  begin execute stmt; get diagnostics n = row_count;
  exception when others then raise notice 'ok  refused: % (%)', name, left(sqlerrm, 60); return; end;
  if n = 0 then raise notice 'ok  refused: % (nothing changed)', name; return; end if;
  raise exception 'FAILED: allowed: % (% rows)', name, n;
end $$;

insert into items (code, description, vendor_no, status) values ('DAY1', 'Day test tub', 'VDAY', 'ACTIVE') on conflict do nothing;
insert into store_stock (store_id, item_code, inventory, qty_on_po, moq, store_cost, vendor_no) values ('aaaaaaaa-0000-0000-0000-000000000001', 'DAY1', 3, 0, 2, 5, 'VDAY') on conflict do nothing;

do $$
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  staff uuid := 'a2a2a2a2-0000-0000-0000-000000000003'; mgr uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; other uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
  o orders; c stock_counts; n int; docno int; docid uuid := gen_random_uuid(); j jsonb;
begin
  perform pg_temp.as_user(staff, 'a2@test.local');
  -- ---- morning: look around ----
  select count(*) into n from stores_basic;                                   perform pg_temp.ok('staff sees only their own store', n = 1);
  select count(*) into n from store_stock where store_id = A;                 perform pg_temp.ok('and its stock', n > 0);
  select count(*) into n from items where code = 'DAY1';                      perform pg_temp.ok('and the item list', n = 1);
  select count(*) into n from order_needs(array[A]);                          perform pg_temp.ok('the Needs list runs', n >= 0);
  select count(*) into n from low_stock_by_vendor(array[A]);                  perform pg_temp.ok('the low-stock bell runs', n >= 0);
  select count(*) into n from vendor_cover;                                   perform pg_temp.ok('vendor cover weeks can be read', n >= 0);
  perform pg_temp.ok('safety stock reads as off', safety_z() = 0);
  perform pg_temp.ok('two-step sign-in asks nothing of staff', mfa_needed() = 'none');
  -- ---- a stock order, start to finish ----
  o := open_order(A, 'VDAY');                                                 perform pg_temp.ok('start an order', o.status = 'open');
  j := save_line(o.id, 'DAY1', 4, 0, 5, 'Div', 'Day test tub', '', 'EA');     perform pg_temp.ok('add a line', j->>'status' is distinct from 'conflict');
  select count(*) into n from order_lines where order_id = o.id and qty = 4;  perform pg_temp.ok('the line is there', n = 1);
  o := set_order_status(o.id, 'copied');                                      perform pg_temp.ok('copy for NAV', o.status = 'copied');
  perform pg_temp.refused('marking ordered with no NAV number', format($q$select set_order_status(%L, 'ordered', '')$q$, o.id));
  o := set_order_status(o.id, 'ordered', 'PO-DAY-1');                         perform pg_temp.ok('mark it ordered with the NAV number', o.status = 'ordered');
  o := receive_order(o.id, (select jsonb_agg(jsonb_build_object('id', id, 'qty_received', qty)) from order_lines where order_id = o.id), 'all here'); perform pg_temp.ok('receive the delivery', o.received_at is not null);
  -- ---- a stock count ----
  c := open_count(A, 'rolling', 'Day count', 'vendor', 'VDAY');               perform pg_temp.ok('start a rolling count', c.id is not null);
  j := save_count_line(c.id, 'DAY1', 6, 0, 'Day test tub', 'Div', 'Cat', 'VDAY', '', 'EA'); perform pg_temp.ok('count an item', j->>'status' = 'ok');
  select count(*) into n from stock_count_lines where count_id = c.id;        perform pg_temp.ok('the count line is saved', n = 1);
  -- ---- a quote ----
  docno := next_doc_number(A);                                                perform pg_temp.ok('get the next quote number', docno > 0);
  insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, status, created_by)
    values (docid, A, 'Quote', 'Q-DAY-' || docno, 'Walk In', 1595, '{"lines":[{"code":"DAY1","qty":"1"}]}', 'open', 'a2@test.local');
  select count(*) into n from documents where id = docid;                     perform pg_temp.ok('save a quote and read it back', n = 1);
  update documents set customer_name = 'Walk In Customer' where id = docid; get diagnostics n = row_count; perform pg_temp.ok('edit it', n = 1);
  -- ---- what staff must not be able to do ----
  select count(*) into n from store_stock where store_id = B;                 perform pg_temp.ok('cannot see another store''s stock', n = 0);
  select count(*) into n from documents where store_id = B;                   perform pg_temp.ok('nor its quotes', n = 0);
  select count(*) into n from order_summaries where store_id = B;             perform pg_temp.ok('nor its orders', n = 0);
  -- staff see the people who work in their own store (the live app's rule since migration 001), and nobody from anywhere else
  select count(*) into n from app_users u where u.user_id <> staff and not exists (select 1 from store_members m where m.user_id = u.user_id and m.store_id = A);
  perform pg_temp.ok('sees colleagues in their own store only', n = 0);
  select count(*) into n from app_events;                                     perform pg_temp.ok('cannot read usage records', n = 0);
  perform pg_temp.refused('start an order for another store', format($q$select open_order(%L, 'VDAY')$q$, B));
  perform pg_temp.refused('start a count in another store', format($q$select open_count(%L, 'rolling', 'x', 'vendor', 'VDAY')$q$, B));
  perform pg_temp.refused('write a quote into another store', format($q$insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, status, created_by) values (gen_random_uuid(), %L, 'Quote', 'X-1', 'x', 1, '{}', 'open', 'a2@test.local')$q$, B));
  perform pg_temp.refused('record a payment directly', format($q$insert into payments (document_id, store_id, kind, amount_cents) values (%L, %L, 'payment', 100)$q$, docid, A));
  perform pg_temp.refused('mark a quote paid by hand', format($q$update documents set status = 'paid' where id = %L$q$, docid));
  perform pg_temp.refused('change stock figures', format($q$update store_stock set inventory = 999 where store_id = %L$q$, A));
  perform pg_temp.refused('change an item price', $q$update items set price = 0.01 where code = 'DAY1'$q$);
  perform pg_temp.refused('make themselves an admin', format($q$update app_users set is_admin = true where user_id = %L$q$, staff));
  perform pg_temp.refused('join another store', format($q$insert into store_members (user_id, store_id, role) values (%L, %L, 'manager')$q$, staff, B));
  perform pg_temp.refused('promote themselves to manager', format($q$update store_members set role = 'manager' where user_id = %L$q$, staff));
  perform pg_temp.refused('set vendor cover weeks', $q$insert into vendor_cover (vendor_no, cover_weeks) values ('VDAY', 9)$q$);
  perform pg_temp.refused('turn up safety stock', $q$update order_settings set value = 2 where key = 'safety_z'$q$);
  perform pg_temp.ok('cannot switch two-step sign-in', set_mfa_mode('off') = false);
  perform pg_temp.refused('switch George on for themselves', format($q$update app_users set ai_enabled = true where user_id = %L$q$, staff));
  perform pg_temp.refused('approve a model for real data', $q$update ai_models set approved = true$q$);
  perform pg_temp.refused('change how George sounds', $q$insert into ai_settings (key, value) values ('tone', 'x')$q$);
  perform pg_temp.back();
  -- ---- the manager of the same store, and the other store ----
  perform pg_temp.as_user(mgr, 'a1@test.local');
  select count(*) into n from documents where id = docid;                     perform pg_temp.ok('the store manager sees the staff quote', n = 1);
  c := set_count_status(c.id, 'saved');                                       perform pg_temp.ok('the manager can save the count', c.status = 'saved');
  perform pg_temp.back();
  perform pg_temp.as_user(other, 'b1@test.local');
  select count(*) into n from documents where id = docid;                     perform pg_temp.ok('the other store cannot see that quote', n = 0);
  select count(*) into n from order_lines where order_id = o.id;              perform pg_temp.ok('nor that order', n = 0);
  perform pg_temp.refused('nor change it', format($q$select save_line(%L, 'DAY1', 99, 4, 5, '', '', '', '')$q$, o.id));
  perform pg_temp.back();
  raise notice 'STORE DAY PASSED';
end $$;
rollback;
