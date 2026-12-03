-- Checks for 100_staff_logins.sql. Makes its own throwaway stores, logins and staff, runs every check, then ROLLS BACK: nothing is kept.
-- Run it on a LOCAL database (bash ai/tests/run-local.sh runs it) or on a Supabase BRANCH database. Never on production.
-- Push checks (099) run only when push_devices exists; the rest needs nothing from 099.
-- Each check runs as the "authenticated" role with that login's JWT claims, and the API headers / path PostgREST would set.
-- A failed check raises 'FAILED: <name>' and stops; the last line is 'ALL STAFF CHECKS PASSED'.

begin;

create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  perform set_config('request.path', '', true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.as_user_aal(uid uuid, mail text, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('request.headers', '{}', true);
  perform set_config('request.path', '', true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '{}', true);
end $$;
create or replace function pg_temp.header(sess text) returns void language plpgsql as $$
begin perform set_config('request.headers', json_build_object('x-staff-session', sess)::text, true); end $$;
create or replace function pg_temp.path(p text) returns void language plpgsql as $$
begin perform set_config('request.path', p, true); end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
-- The statement must fail with this SQLSTATE (or with any error when code is null).
create or replace function pg_temp.fails(name text, stmt text, code text default null) returns void language plpgsql as $$
begin
  begin execute stmt;
  exception when others then
    if code is null or sqlstate = code then raise notice 'ok  % (% %)', name, sqlstate, sqlerrm; return; end if;
    raise exception 'FAILED: % (wanted %, got % %)', name, code, sqlstate, sqlerrm;
  end;
  raise exception 'FAILED (was allowed): %', name;
end $$;

-- ---------- Fixtures (as the owner) ----------
insert into public.stores (id, name, code) values
  ('5a000000-0000-0000-0000-000000000001', 'Staff Test One', 'STT1'),
  ('5a000000-0000-0000-0000-000000000002', 'Staff Test Two', 'STT2');
insert into auth.users (id, email) values
  ('5b000000-0000-0000-0000-000000000001', 'store1@staff.test'),  -- store login of store 1 (also in store 2, to test the store check)
  ('5b000000-0000-0000-0000-000000000002', 'mgr1@staff.test'),    -- manager of store 1
  ('5b000000-0000-0000-0000-000000000003', 'person1@staff.test'), -- personal store user at store 1
  ('5b000000-0000-0000-0000-000000000004', 'admin@staff.test');   -- an admin
insert into public.app_users (user_id, email, full_name, is_store_account, is_admin) values
  ('5b000000-0000-0000-0000-000000000001', 'store1@staff.test', 'Store One', true, false),
  ('5b000000-0000-0000-0000-000000000002', 'mgr1@staff.test', 'Manager One', false, false),
  ('5b000000-0000-0000-0000-000000000003', 'person1@staff.test', 'Person One', false, false),
  ('5b000000-0000-0000-0000-000000000004', 'admin@staff.test', 'Admin', false, true);
insert into public.store_members (user_id, store_id, role) values
  ('5b000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000001', 'staff'),
  ('5b000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000002', 'staff'),
  ('5b000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-000000000001', 'manager'),
  ('5b000000-0000-0000-0000-000000000003', '5a000000-0000-0000-0000-000000000001', 'staff');
insert into public.items (code, description) values ('STAFFX1', 'Staff test item') on conflict do nothing;
insert into public.store_stock (store_id, item_code, inventory, moq, store_cost) values ('5a000000-0000-0000-0000-000000000001', 'STAFFX1', 5, 1, 2);
insert into public.orders (store_id, vendor_no, created_by) values ('5a000000-0000-0000-0000-000000000001', 'V1', 'mgr1@staff.test');

do $$
declare
  S1 uuid := '5a000000-0000-0000-0000-000000000001'; S2 uuid := '5a000000-0000-0000-0000-000000000002';
  sa uuid := '5b000000-0000-0000-0000-000000000001'; mgr uuid := '5b000000-0000-0000-0000-000000000002';
  per uuid := '5b000000-0000-0000-0000-000000000003'; adm uuid := '5b000000-0000-0000-0000-000000000004';
  ann uuid; bob uuid; cat uuid; r jsonb; sess text; n int; doc uuid; cnt public.stock_counts; sid uuid; h text; i int;
begin
  -- ---- A store login cannot be given wider rights ----
  perform pg_temp.fails('a store login cannot also be an admin', format('update app_users set is_admin = true where user_id = %L', sa), '23514');

  -- ---- Managing staff ----
  perform pg_temp.as_user(mgr, 'mgr1@staff.test');
  ann := staff_add(S1, 'Ann', '1001', '482915');
  bob := staff_add(S1, ' Bob ', '1002', '739104');
  perform pg_temp.expect('a manager adds staff to their store', ann is not null and bob is not null);
  perform pg_temp.fails('passcode of one repeated digit is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1003', '111111'), 'HSW04');
  perform pg_temp.fails('passcode 123456 is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1003', '123456'), 'HSW04');
  perform pg_temp.fails('passcode 654321 is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1003', '654321'), 'HSW04');
  perform pg_temp.fails('passcode 345678 is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1003', '345678'), 'HSW04');
  perform pg_temp.fails('a 5-digit passcode is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1003', '48291'), 'HSW04');
  perform pg_temp.fails('a 3-digit staff ID is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '103', '482915'), 'HSW04');
  perform pg_temp.fails('an empty name is refused', format('select staff_add(%L, %L, %L, %L)', S1, '  ', '1003', '482915'), 'HSW04');
  perform pg_temp.fails('a staff ID used twice in a store is refused', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1001', '582915'), 'HSW05');
  perform pg_temp.fails('a manager cannot add staff to another store', format('select staff_add(%L, %L, %L, %L)', S2, 'X', '1001', '482915'), '42501');
  perform pg_temp.fails('nobody reads the staff table directly (the hash)', 'select passcode_hash from store_staff', '42501');
  select count(*) into n from staff_list(S1);                            perform pg_temp.expect('a manager lists their staff', n = 2);
  select count(*) into n from staff_list(S1) where name = 'Bob';         perform pg_temp.expect('names are trimmed', n = 1);
  perform staff_rename(bob, 'Bobby');
  select count(*) into n from staff_events where store_id = S1 and kind in ('added', 'renamed');
  perform pg_temp.expect('a manager reads their store''s staff log', n = 3);
  perform pg_temp.back();

  select passcode_hash into h from store_staff where id = ann;
  perform pg_temp.expect('the passcode is stored as a bcrypt hash, cost 10', h like '$2a$10$%' and h not like '%482915%');
  select count(*) into n from staff_events where detail::text like '%482915%' or detail::text like '%739104%';
  perform pg_temp.expect('no passcode is ever written to the log', n = 0);

  perform pg_temp.as_user(per, 'person1@staff.test');
  perform pg_temp.fails('a store user (not a manager) cannot list staff', format('select * from staff_list(%L)', S1), '42501');
  perform pg_temp.fails('a store user cannot add staff', format('select staff_add(%L, %L, %L, %L)', S1, 'X', '1009', '482915'), '42501');
  select count(*) into n from staff_events;                              perform pg_temp.expect('a store user cannot read the staff log', n = 0);
  perform pg_temp.fails('a personal login cannot unlock', format('select staff_unlock(%L, %L, %L)', S1, '1001', '482915'), 'HSW03');
  perform pg_temp.back();

  perform pg_temp.as_user(adm, 'admin@staff.test');
  cat := staff_add(S2, 'Cat', '2001', '583920');
  perform pg_temp.expect('an admin adds staff to any store', cat is not null);
  perform pg_temp.back();

  -- ---- The store login: a manager role in store_members still does not let it manage staff ----
  update store_members set role = 'manager' where user_id = sa and store_id = S1;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.fails('a store login cannot manage staff, even as a manager', format('select * from staff_list(%L)', S1), '42501');
  select count(*) into n from staff_events;                              perform pg_temp.expect('a store login cannot read the staff log', n = 0);
  perform pg_temp.back();
  update store_members set role = 'staff' where user_id = sa and store_id = S1;

  -- ---- Unlocking ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_unlock(S1, '1001', '000001');                               perform pg_temp.expect('wrong passcode: invalid', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '9999', '482915');                               perform pg_temp.expect('unknown staff ID: the same answer', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '1001', 'abc');                                  perform pg_temp.expect('a malformed passcode: invalid', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '2001', '583920');                               perform pg_temp.expect('a staff member of another store cannot unlock here', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '1001', '482915');
  perform pg_temp.expect('the right ID and passcode unlock', (r ->> 'ok')::boolean and r ->> 'staff_id' = ann::text and r ->> 'name' = 'Ann');
  perform pg_temp.expect('the session lasts 12 hours at most and 5 minutes idle',
    (r ->> 'expires_at')::timestamptz = now() + interval '12 hours' and (r ->> 'idle_expires_at')::timestamptz = now() + interval '5 minutes');
  sess := r ->> 'session_id';

  -- five wrong tries lock the ID for 15 minutes, even against the right passcode
  for i in 1..4 loop r := staff_unlock(S1, '1002', '000001'); end loop;
  perform pg_temp.expect('four wrong tries: still just invalid', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '1002', '000001');
  perform pg_temp.expect('the fifth wrong try locks the ID for 15 minutes', r ->> 'error' = 'locked' and (r ->> 'locked_until')::timestamptz = now() + interval '15 minutes');
  r := staff_unlock(S1, '1002', '739104');                               perform pg_temp.expect('a locked ID refuses even the right passcode', r ->> 'error' = 'locked');
  perform pg_temp.back();
  update store_staff set locked_until = now() - interval '1 second' where id = bob;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_unlock(S1, '1002', '739104');                               perform pg_temp.expect('after 15 minutes the ID unlocks again', (r ->> 'ok')::boolean);
  perform staff_lock((r ->> 'session_id')::uuid);
  perform pg_temp.back();
  select count(*) into n from staff_events where staff_id = bob and kind = 'locked_out';
  perform pg_temp.expect('the lock-out is logged', n = 1);

  -- ---- Writing in the four areas ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.fails('a store login cannot save a quote without a staff session',
    format($q$insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, created_by) values (%L, 'Quote', 'Q-1', 'C', 100, '{}', 'store1@staff.test')$q$, S1), 'HSW01');
  perform pg_temp.path('/rpc/next_doc_number');
  perform pg_temp.fails('the gate refuses an area RPC without a staff session', 'select staff_request_gate()', 'HSW01');
  perform pg_temp.header('not-a-uuid');
  perform pg_temp.fails('a malformed session header is no session', 'select staff_request_gate()', 'HSW01');
  perform pg_temp.header('5c000000-0000-0000-0000-000000000000');
  perform pg_temp.fails('a made-up session id is no session', 'select staff_request_gate()', 'HSW01');
  perform pg_temp.header(sess);
  perform staff_request_gate();                                          perform pg_temp.expect('the gate lets an area RPC through with a live session', true);
  perform pg_temp.expect('current_staff_id() reads the header', current_staff_id() = ann);

  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, created_by, staff_id)
    values (S1, 'Quote', 'Q-1', 'C', 100, '{}', 'store1@staff.test', bob) returning id into doc;
  select staff_id into sid from documents where id = doc;                perform pg_temp.expect('a quote records the unlocked staff member, not the one in the request', sid = ann);
  update documents set customer_name = 'D', staff_id = bob where id = doc;
  select staff_id into sid from documents where id = doc;                perform pg_temp.expect('an edit cannot set staff_id either', sid = ann);
  perform pg_temp.fails('a staff session cannot write for another store of the same login',
    format($q$insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, created_by) values (%L, 'Quote', 'Q-2', 'C', 1, '{}', 'store1@staff.test')$q$, S2), 'HSW02');

  insert into quote_drafts (user_id, payload) values (sa, '{}');
  select staff_id into sid from quote_drafts where user_id = sa;         perform pg_temp.expect('the quote draft records the staff member', sid = ann);

  cnt := open_count(S1, 'rolling', 'shelf', 'none', null);
  perform save_count_line(cnt.id, 'STAFFX1', 3, 0, 'Staff test item', null, null, null, null, null);
  select staff_id into sid from stock_counts where id = cnt.id;          perform pg_temp.expect('a stock count records the staff member (through a definer function)', sid = ann);
  select staff_id into sid from stock_count_lines where count_id = cnt.id;
  perform pg_temp.expect('a count line records the staff member', sid = ann);

  perform queue_label(S1, 'STAFFX1', 'Staff test item', 9.95, null, 2);
  select staff_id into sid from label_queue where store_id = S1 and item_code = 'STAFFX1' limit 1;
  perform pg_temp.expect('a queued label records the staff member', sid = ann);
  insert into label_jobs (store_id, template, lines) values (S1, 'shelf', '[]') returning staff_id into sid;
  perform pg_temp.expect('a label print records the staff member', sid = ann);

  delete from documents where id = doc;
  perform pg_temp.back();
  select count(*) into n from staff_events where staff_id = ann and kind = 'row_deleted' and detail ->> 'number' = 'Q-1';
  perform pg_temp.expect('a deleted quote is logged against the staff member', n = 1);

  -- ---- Everything else is closed to a store login, even with a live staff session ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  select count(*) into n from orders where store_id = S1;                perform pg_temp.expect('a store login sees no orders', n = 0);
  select count(*) into n from order_summaries where store_id = S1;       perform pg_temp.expect('a store login sees no order summaries', n = 0);
  select count(*) into n from store_week;                                perform pg_temp.expect('a store login sees no sales', n = 0);
  perform pg_temp.fails('a store login cannot change Order settings', format($q$insert into store_prefs (store_id, cover_weeks) values (%L, 5)$q$, S1));
  perform pg_temp.fails('a store login cannot dismiss notices', format($q$insert into notice_dismissals (user_id, key, until) values (%L, 'k', now())$q$, sa));
  perform pg_temp.expect('the assistant is off for a store login', not ai_ok());
  perform pg_temp.path('/rpc/open_order');     perform pg_temp.fails('the gate refuses an Order RPC', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/rpc/respond_request'); perform pg_temp.fails('the gate refuses a Stock transfer RPC', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/rpc/staff_add');      perform pg_temp.fails('the gate refuses staff management', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/orders');             perform pg_temp.fails('the gate refuses the orders table', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/sales_item_week');    perform pg_temp.fails('the gate refuses a sales table', 'select staff_request_gate()', 'HSW03');
  -- 097 and 098 (Order's company rank and Needs list) are SECURITY DEFINER and open to any store member, so only the gate keeps them off a store device
  perform pg_temp.path('/rpc/item_business_ranks'); perform pg_temp.fails('the gate refuses the company rank (097)', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/rpc/order_needs');    perform pg_temp.fails('the gate refuses the Needs list (098)', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/store_holds');        perform pg_temp.fails('the gate refuses held stock', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('');                    perform pg_temp.fails('no path: the gate refuses (fails closed)', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/documents');          perform staff_request_gate(); perform pg_temp.expect('the gate lets the documents table through', true);
  perform pg_temp.header('');
  perform pg_temp.path('/rpc/staff_unlock');   perform staff_request_gate(); perform pg_temp.expect('unlocking needs no staff session', true);
  perform pg_temp.path('/rpc/mfa_needed');     perform staff_request_gate(); perform pg_temp.expect('sign-in checks need no staff session', true);
  select count(*) into n from stock_counts where store_id = S1;          perform pg_temp.expect('a store login can read the four areas while locked', n = 1);
  perform pg_temp.back();

  -- ---- Personal logins are unchanged ----
  perform pg_temp.as_user(mgr, 'mgr1@staff.test');
  perform pg_temp.path('/rpc/open_order');     perform staff_request_gate(); perform pg_temp.expect('the gate passes a personal login', true);
  perform pg_temp.path('/rpc/item_business_ranks'); perform staff_request_gate(); perform pg_temp.expect('the gate passes a personal login to the company rank (097)', true);
  perform pg_temp.expect('a personal login still gets the company rank answer (097)', item_business_ranks(array['STAFFX1']) is not null or not exists (select 1 from sales_item_week));
  select count(*) into n from orders where store_id = S1;               perform pg_temp.expect('a manager still sees the store''s orders', n = 1);
  perform pg_temp.expect('ai_ok is unchanged for a personal login', ai_ok() = false); -- the fixtures did not switch the assistant on
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, created_by, staff_id)
    values (S1, 'Quote', 'Q-3', 'C', 100, '{}', 'mgr1@staff.test', ann) returning id, staff_id into doc, sid;
  perform pg_temp.expect('a personal login saves a quote with no session, and cannot set staff_id', doc is not null and sid is null);
  insert into store_prefs (store_id, cover_weeks) values (S1, 5);       perform pg_temp.expect('a manager can still change Order settings', true);
  perform pg_temp.back();
  perform pg_temp.as_user(per, 'person1@staff.test');
  perform pg_temp.header(sess); -- a store login's session id is useless to anyone else
  perform pg_temp.expect('another login cannot use a store login''s session', current_staff_id() is null);
  perform queue_label(S1, 'STAFFX1', 'Staff test item', 9.95, null, 1);
  select staff_id into sid from label_queue where store_id = S1 and item_code = 'STAFFX1' limit 1;
  perform pg_temp.expect('a personal login''s label edit keeps the earlier staff member', sid = ann);
  perform pg_temp.back();

  -- ---- The server (service role) ----
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
  select count(*) into n from staff_session_for(sa, sess::uuid) where staff_id = ann and store_id = S1;
  perform pg_temp.expect('the server checks a session for a login', n = 1);
  select count(*) into n from staff_session_for(per, sess::uuid);       perform pg_temp.expect('the server refuses a session for the wrong login', n = 0);
  insert into payments (document_id, store_id, kind, amount_cents, recorded_by, staff_id)
    select id, store_id, 'deposit', 10, 'store1@staff.test', ann from documents where doc_number = 'Q-3' and store_id = S1 returning staff_id into sid;
  perform pg_temp.expect('the server''s staff_id on a payment is kept', sid = ann);
  perform pg_temp.back();

  -- ---- Sessions end ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_session_touch(sess::uuid);                                  perform pg_temp.expect('touch keeps a live session alive', (r ->> 'ok')::boolean);
  perform pg_temp.back();
  update staff_sessions set last_seen_at = now() - interval '6 minutes' where id = sess::uuid;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  perform pg_temp.fails('5 minutes idle ends the session', format($q$insert into label_jobs (store_id, template, lines) values (%L, 'shelf', '[]')$q$, S1), 'HSW01');
  r := staff_session_touch(sess::uuid);                                  perform pg_temp.expect('touch reports an idle session as expired', r ->> 'error' = 'expired');
  r := staff_unlock(S1, '1001', '482915'); sess := r ->> 'session_id';
  perform pg_temp.back();
  update staff_sessions set ends_at = now() - interval '1 second' where id = sess::uuid;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  perform pg_temp.expect('12 hours ends the session however busy', current_staff_id() is null);
  r := staff_unlock(S1, '1001', '482915'); sess := r ->> 'session_id';
  perform pg_temp.header(sess);
  perform pg_temp.expect('lock reports that it ended the session', staff_lock(sess::uuid));
  perform pg_temp.expect('lock ends the session', current_staff_id() is null);
  r := staff_unlock(S1, '1001', '482915'); sess := r ->> 'session_id';
  perform pg_temp.back();

  perform pg_temp.as_user(mgr, 'mgr1@staff.test');
  perform staff_reset_passcode(ann, '271828');
  perform pg_temp.fails('a reset refuses a weak passcode', format('select staff_reset_passcode(%L, %L)', ann, '000000'), 'HSW04');
  perform pg_temp.back();
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  perform pg_temp.expect('a passcode reset ends the staff member''s sessions', current_staff_id() is null);
  r := staff_unlock(S1, '1001', '482915');                               perform pg_temp.expect('the old passcode no longer works', r ->> 'error' = 'invalid');
  r := staff_unlock(S1, '1001', '271828'); sess := r ->> 'session_id';   perform pg_temp.expect('the new passcode works', (r ->> 'ok')::boolean);
  perform pg_temp.back();

  perform pg_temp.as_user(mgr, 'mgr1@staff.test');
  perform staff_set_active(ann, false);
  perform pg_temp.back();
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  perform pg_temp.expect('deactivating ends the staff member''s sessions', current_staff_id() is null);
  r := staff_unlock(S1, '1001', '271828');                               perform pg_temp.expect('a deactivated staff member cannot unlock', r ->> 'error' = 'inactive');
  perform pg_temp.back();
  select count(*) into n from stock_counts where staff_id = ann;         perform pg_temp.expect('history keeps the link to a deactivated staff member', n = 1);
  perform pg_temp.as_user(mgr, 'mgr1@staff.test');
  perform staff_set_active(ann, true);
  perform pg_temp.back();
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_unlock(S1, '1001', '271828');                               perform pg_temp.expect('a reactivated staff member unlocks again', (r ->> 'ok')::boolean);
  perform pg_temp.back();

  -- turning the login back into a personal one ends its sessions' use straight away
  update app_users set is_store_account = false where user_id = sa;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(r ->> 'session_id');
  perform pg_temp.expect('a session stops when the login is no longer a store login', current_staff_id() is null);
  perform pg_temp.back();
  update app_users set is_store_account = true where user_id = sa;

  -- ---- Rotating through staff IDs: 20 failures on one store login in 15 minutes stop all unlocking there ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  for i in 1..25 loop r := staff_unlock(S2, lpad(i::text, 4, '0'), '000001'); end loop;
  perform pg_temp.expect('too many failures across IDs pause unlocking', r ->> 'error' = 'too_many_attempts');
  r := staff_unlock(S2, '2001', '583920');                               perform pg_temp.expect('even the right passcode waits', r ->> 'error' = 'too_many_attempts');
  perform pg_temp.back();

  -- ---- A store login must have the Store permission (role 'staff') in the store, never manager ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_unlock(S1, '1001', '271828'); sess := r ->> 'session_id';
  perform pg_temp.expect('a store login with the Store permission unlocks', (r ->> 'ok')::boolean);
  perform pg_temp.back();
  update store_members set role = 'manager' where user_id = sa and store_id = S1;
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.header(sess);
  perform pg_temp.expect('a session stops when the store login is made a manager', current_staff_id() is null);
  perform pg_temp.fails('a store login with the manager permission cannot unlock', format('select staff_unlock(%L, %L, %L)', S1, '1001', '271828'), 'HSW07');
  perform pg_temp.back();
  update store_members set role = 'staff' where user_id = sa and store_id = S1;

  -- ---- Two-step sign-in is required for store logins, as for admins ----
  update auth_settings set value = 'on' where key = 'mfa_mode';
  perform pg_temp.as_user(sa, 'store1@staff.test');                     -- password only (aal1)
  perform pg_temp.expect('two-step on: a store login is asked to set it up', mfa_needed() = 'enrol');
  perform pg_temp.path('/rpc/mfa_needed');            perform staff_request_gate(); perform pg_temp.expect('the sign-in check needs no two-step', true);
  perform pg_temp.path('/rpc/unregister_push_device'); perform staff_request_gate(); perform pg_temp.expect('removing a phone needs no two-step', true);
  perform pg_temp.path('/documents');            perform pg_temp.fails('no four areas before two-step', 'select staff_request_gate()', 'HSW06');
  perform pg_temp.path('/rpc/register_push_device'); perform pg_temp.fails('no push registration before two-step', 'select staff_request_gate()', 'HSW06');
  perform pg_temp.path('/rpc/staff_unlock');     perform pg_temp.fails('the gate refuses unlocking before two-step', 'select staff_request_gate()', 'HSW06');
  perform pg_temp.fails('unlocking itself refuses before two-step', format('select staff_unlock(%L, %L, %L)', S1, '1001', '271828'), 'HSW06');
  perform pg_temp.back();
  perform pg_temp.as_user_aal(sa, 'store1@staff.test', 'aal2');
  perform pg_temp.expect('after two-step nothing more is asked', mfa_needed() = 'none');
  perform pg_temp.path('/documents');            perform staff_request_gate(); perform pg_temp.expect('after two-step the four areas open', true);
  r := staff_unlock(S1, '1001', '271828');                               perform pg_temp.expect('after two-step staff can unlock', (r ->> 'ok')::boolean);
  perform pg_temp.back();
  perform pg_temp.as_user(per, 'person1@staff.test');
  perform pg_temp.expect('two-step stays optional for a personal store user', mfa_needed() = 'none');
  perform pg_temp.path('/rpc/open_order');       perform staff_request_gate(); perform pg_temp.expect('the gate still passes a personal login on a password-only token', true);
  perform pg_temp.back();
  perform pg_temp.as_user_aal(adm, 'admin@staff.test', 'aal2');
  select count(*) into n from mfa_overview() where email = 'store1@staff.test' and role = 'Store login';
  perform pg_temp.expect('the admin sees store logins in the two-step list', n = 1);
  perform pg_temp.back();
  update auth_settings set value = 'off' where key = 'mfa_mode';

  -- ---- Push (099): a store login registers its own phone, with no staff session; the push log and switch stay closed ----
  perform pg_temp.as_user(sa, 'store1@staff.test');
  perform pg_temp.path('/rpc/register_push_device');   perform staff_request_gate(); perform pg_temp.expect('a store login may register its phone without a staff session', true);
  perform pg_temp.path('/rpc/unregister_push_device'); perform staff_request_gate(); perform pg_temp.expect('a store login may remove its phone', true);
  perform pg_temp.path('/push_devices');               perform staff_request_gate(); perform pg_temp.expect('a store login may reach its own phones', true);
  perform pg_temp.path('/push_log');      perform pg_temp.fails('the push log is closed to a store login', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/push_settings'); perform pg_temp.fails('the push switch is closed to a store login', 'select staff_request_gate()', 'HSW03');
  perform pg_temp.path('/rpc/push_daily'); perform pg_temp.fails('push sending is closed to a store login', 'select staff_request_gate()', 'HSW03');
  if to_regclass('public.push_devices') is not null then
    perform register_push_device('staff-test-token-1');
    select count(*) into n from push_devices where user_id = sa;          perform pg_temp.expect('099: a store login registers its phone', n = 1);
    perform pg_temp.fails('099: a store login cannot register a phone for someone else',
      format($q$insert into push_devices (token, user_id) values ('staff-test-token-2', %L)$q$, per), '42501');
    select count(*) into n from push_settings;                           perform pg_temp.expect('099: a store login cannot read the push switch', n = 0);
    select count(*) into n from push_log;                                perform pg_temp.expect('099: a store login cannot read the push log', n = 0);
    perform unregister_push_device('staff-test-token-1');
    select count(*) into n from push_devices where user_id = sa;          perform pg_temp.expect('099: a store login removes its phone', n = 0);
    perform pg_temp.back();
    select count(*) into n from pg_policy p join pg_class c on c.oid = p.polrelid where c.relname = 'push_devices' and p.polname = 'staff_device_deny';
    perform pg_temp.expect('099: push_devices is not blocked for store logins', n = 0);
    perform pg_temp.expect('099: a store login is among the store''s push recipients', sa = any(push_store_people(S1)));
  else
    perform pg_temp.back();
    raise notice 'ok  (099 is not installed: the push table checks were skipped)';
  end if;

  -- ---- Quote drafts: each staff member on a store login has their own; a personal login keeps one ----
  -- The upsert is the one PostgREST makes for the app's plain .upsert() (conflict on the primary key).
  perform pg_temp.as_user(sa, 'store1@staff.test');
  r := staff_unlock(S1, '1002', '739104'); h := r ->> 'session_id';      -- Bob
  perform pg_temp.header(h);
  insert into quote_drafts (user_id, payload, source) values (sa, '{"who":"bob"}', 'tab')
    on conflict (user_id, staff_key) do update set payload = excluded.payload, source = excluded.source;
  insert into quote_drafts (user_id, payload, source) values (sa, '{"who":"bob2"}', 'tab')
    on conflict (user_id, staff_key) do update set payload = excluded.payload, source = excluded.source;
  select count(*) into n from quote_drafts;                              perform pg_temp.expect('drafts: staff B sees only their own draft', n = 1);
  select count(*) into n from quote_drafts where payload ->> 'who' = 'bob2';
  perform pg_temp.expect('drafts: the upsert updates staff B''s own draft in place', n = 1);
  update quote_drafts set payload = '{"who":"hijack"}' where user_id = sa;
  delete from quote_drafts where user_id = sa and staff_id = ann;
  insert into quote_drafts (user_id, payload, source, staff_id) values (sa, '{"who":"forged"}', 'tab', ann)
    on conflict (user_id, staff_key) do update set payload = excluded.payload;
  perform pg_temp.back();
  select count(*) into n from quote_drafts where user_id = sa;          perform pg_temp.expect('drafts: two staff on one store login have two drafts', n = 2);
  select count(*) into n from quote_drafts where user_id = sa and staff_id = ann and payload::text = '{}';
  perform pg_temp.expect('drafts: staff B cannot change, delete or overwrite staff A''s draft', n = 1);
  select count(*) into n from quote_drafts where user_id = sa and staff_id = bob and payload ->> 'who' = 'forged';
  perform pg_temp.expect('drafts: a staff_id in the request is ignored (it went to B''s own draft)', n = 1);

  perform pg_temp.as_user(sa, 'store1@staff.test');
  select count(*) into n from quote_drafts;                              perform pg_temp.expect('drafts: no draft is readable while locked', n = 0);
  perform pg_temp.fails('drafts: no draft can be written while locked',
    format($q$insert into quote_drafts (user_id, payload) values (%L, '{}')$q$, sa), 'HSW01');
  perform staff_lock(h::uuid);
  r := staff_unlock(S1, '1001', '271828');                               perform pg_temp.header(r ->> 'session_id'); -- Ann again, a new session
  select count(*) into n from quote_drafts where staff_id = ann and payload::text = '{}';
  perform pg_temp.expect('drafts: after lock and unlock staff A gets their own draft back', n = 1 and (select count(*) from quote_drafts) = 1);
  perform pg_temp.back();

  perform pg_temp.as_user(per, 'person1@staff.test');
  insert into quote_drafts (user_id, payload, source) values (per, '{"v":1}', 'pc')
    on conflict (user_id, staff_key) do update set payload = excluded.payload, source = excluded.source;
  insert into quote_drafts (user_id, payload, source, staff_id) values (per, '{"v":2}', 'phone', ann)
    on conflict (user_id, staff_key) do update set payload = excluded.payload, source = excluded.source;
  select count(*) into n from quote_drafts where user_id = per and payload ->> 'v' = '2' and staff_id is null;
  perform pg_temp.expect('drafts: a personal login still has one draft, shared by its devices', n = 1 and (select count(*) from quote_drafts) = 1);
  delete from quote_drafts where user_id = per;
  select count(*) into n from quote_drafts;                              perform pg_temp.expect('drafts: a personal login clears its draft as before', n = 0);
  perform pg_temp.back();

  raise notice 'ALL STAFF CHECKS PASSED';
end $$;

rollback;
