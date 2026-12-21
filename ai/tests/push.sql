-- Push notifications (migration 099). Run after seed.sql and rls.sql on the LOCAL scratch database. Everything here is rolled back at the end.
-- The local database has no Vault and no pg_net, so this makes stand-ins: a Vault table with the two secrets, and a net.http_post that records
-- each call instead of sending it. Each check names what it proves; a failed one raises and stops.

begin;

create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
create or replace function pg_temp.denied(name text, stmt text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok  % (%)', name, sqlerrm; return; end;
  raise exception 'FAILED (was allowed): %', name;
end $$;

create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema net;
create table net.calls (id serial, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.calls (url, body, headers) values (url, body, headers) returning id::bigint
$$;

do $$
declare
  A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; b1 uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
  a2 uuid := 'a2a2a2a2-0000-0000-0000-000000000003'; adm uuid := '99999999-0000-0000-0000-000000000009'; noai uuid := 'eeeeeeee-0000-0000-0000-000000000005';
  n int; c jsonb; cl uuid := gen_random_uuid(); rq uuid := gen_random_uuid(); co1 uuid := gen_random_uuid(); co2 uuid := gen_random_uuid(); calls0 int;
  st uuid := '57057057-0000-0000-0000-000000000057'; co3 uuid := gen_random_uuid(); rq2 uuid := gen_random_uuid();
begin
  -- Without migration 100 (this repo's run), nobody is a store login. With it (a database that has 100), the same holds for these people.
  if not exists (select 1 from pg_attribute where attrelid = 'public.app_users'::regclass and attname = 'is_store_account' and not attisdropped) then
    perform pg_temp.expect('without the is_store_account column, nobody is a store login', push_store_logins(array[a1, a2]) = '{}');
  else
    perform pg_temp.expect('with migration 100 present, personal logins are not store logins', push_store_logins(array[a1, a2]) = '{}');
  end if;
  -- ---- Phones: a person registers, sees and removes only their own ----
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform register_push_device('tok-a1', 'android', '1.0');
  select count(*) into n from push_devices;                               perform pg_temp.expect('a person sees their own phone', n = 1);
  perform pg_temp.denied('nobody registers an unknown platform', $q$select register_push_device('tok-x', 'ios', '')$q$);
  perform pg_temp.denied('nobody registers an empty token', $q$select register_push_device('  ', 'android', '')$q$);
  perform pg_temp.back();

  perform pg_temp.as_user(b1, 'b1@test.local');
  perform register_push_device('tok-b1', 'android', '1.0');
  select count(*) into n from push_devices;                               perform pg_temp.expect('b1 cannot read a1''s token', n = 1);
  perform pg_temp.denied('b1 cannot add a phone as a1', format($q$insert into push_devices (token, user_id) values ('tok-forged', %L)$q$, a1));
  update push_devices set enabled = false where token = 'tok-a1';
  delete from push_devices where token = 'tok-a1';
  perform unregister_push_device('tok-a1');
  perform pg_temp.back();
  select count(*) into n from push_devices where token = 'tok-a1' and user_id = a1 and enabled;
  perform pg_temp.expect('b1 could not change, delete or unregister a1''s phone', n = 1);

  -- the same phone signed in as someone else: the token moves to them
  perform pg_temp.as_user(b1, 'b1@test.local');
  perform register_push_device('tok-a1', 'android', '1.1');
  perform pg_temp.back();
  select count(*) into n from push_devices where token = 'tok-a1' and user_id = b1;
  perform pg_temp.expect('a token registered by another login moves to the one signed in now', n = 1);
  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into n from push_devices;                               perform pg_temp.expect('and the first person no longer has it', n = 0);
  perform register_push_device('tok-a1', 'android', '1.0');
  perform unregister_push_device('tok-a1');
  select count(*) into n from push_devices;                               perform pg_temp.expect('unregister removes the caller''s own phone', n = 0);
  perform register_push_device('tok-a1', 'android', '1.0');
  perform pg_temp.back();

  perform pg_temp.as_user(a2, 'a2@test.local');   perform register_push_device('tok-a2', 'android', '1.0');   perform pg_temp.back();
  perform pg_temp.as_user(noai, 'noai@test.local'); perform register_push_device('tok-noai', 'android', '1.0'); perform pg_temp.back();
  perform pg_temp.as_user(adm, 'admin@test.local'); perform register_push_device('tok-adm', 'android', '1.0'); perform pg_temp.back();

  -- ---- Who may read the log and the switch, and run the sender ----
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform pg_temp.denied('a store person cannot ask for a push', format($q$select push_notify(array[%L]::uuid[], 'test', 'x', null, '{}'::jsonb)$q$, b1));
  perform pg_temp.denied('nor claim one', format($q$select push_claim(array[%L]::uuid[], 'test', 'x', null)$q$, b1));
  perform pg_temp.denied('nor run the scheduled jobs', $q$select push_daily()$q$);
  perform pg_temp.denied('nor write the log', format($q$insert into push_log (user_id, kind, ref) values (%L, 'test', 'x')$q$, a1));
  select count(*) into n from push_settings;                              perform pg_temp.expect('a store person cannot read the switch', n = 0);
  update push_settings set enabled = true;
  perform pg_temp.back();
  select count(*) into n from push_settings where enabled;                perform pg_temp.expect('nor turn it on', n = 0);

  -- ---- Off by default, and nothing without the Vault secrets ----
  perform pg_temp.expect('push starts off', not (select enabled from push_settings));
  update push_settings set enabled = true, off_kinds = '{}';
  perform pg_temp.expect('without the Vault secrets nothing is sent', push_notify(array[a1], 'test', 'nosecret', null, '{}'::jsonb) = 0);
  perform pg_temp.expect('and nothing is claimed', not exists (select 1 from push_log where ref = 'nosecret'));
  insert into vault.decrypted_secrets values ('push_url', 'http://send-push.local'), ('push_secret', 'shh');

  -- ---- A transfer sent to Alpha: Alpha's people with a phone ----
  insert into closures (id, closing_store_id, name, status) values (cl, B, 'Bravo closing', 'sent');
  insert into transfer_requests (id, closure_id, from_store_id, from_store_name, to_store_id) values (rq, cl, B, 'Bravo Store', A);
  insert into transfer_request_lines (request_id, item_code, qty_requested) values (rq, 'X1', 3), (rq, 'X2', 2);
  set constraints all immediate; -- runs the end-of-change trigger now
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a sent transfer asks for one push', (select count(*) from net.calls) = 1);
  perform pg_temp.expect('to Alpha''s manager only, not its staff', c -> 'users' = jsonb_build_array(a1::text));
  perform pg_temp.expect('not Bravo, and not the admin', not (c -> 'users') ? b1::text and not (c -> 'users') ? adm::text);
  perform pg_temp.expect('it counts the lines and units, on the Stock channel, and opens Transfers at Alpha',
    c -> 'payload' ->> 'body' like '2 items, 5 units to receive at Alpha Store.%' and c -> 'payload' ->> 'group' = 'Stock'
    and c -> 'payload' ->> 'view' = 'transfers' and c -> 'payload' ->> 'storeId' = A::text);
  perform pg_temp.expect('the call carries the shared secret', (select headers ->> 'x-push-secret' from net.calls order by id desc limit 1) = 'shh');
  perform pg_temp.expect('the same push is never sent twice', push_notify(array[a1], 'transfer_sent', 'transfer:' || rq, null, '{}'::jsonb) = 0);
  perform pg_temp.expect('each person is in the log once, waiting for the outcome',
    (select count(*) from push_log where kind = 'transfer_sent' and ref = 'transfer:' || rq and ok is null) = 1);

  -- ---- Who may read and answer it (101): the receiving store's manager, not its staff, not another store ----
  update transfer_requests set status = 'sent' where id = rq;
  perform pg_temp.as_user(a2, 'a2@test.local');
  select count(*) into n from transfer_requests;                          perform pg_temp.expect('store staff do not see the transfer', n = 0);
  select count(*) into n from transfer_request_lines;                     perform pg_temp.expect('nor its lines', n = 0);
  perform pg_temp.denied('store staff cannot accept it', format($q$select respond_request(%L, true)$q$, rq));
  perform pg_temp.denied('nor decline it', format($q$select respond_request(%L, false, null, 'no')$q$, rq));
  perform pg_temp.back();
  perform pg_temp.as_user(b1, 'b1@test.local');
  select count(*) into n from transfer_requests;                          perform pg_temp.expect('another store''s manager does not see it', n = 0);
  perform pg_temp.denied('nor answer it', format($q$select respond_request(%L, true)$q$, rq));
  perform pg_temp.back();
  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into n from transfer_requests;                          perform pg_temp.expect('the store''s manager sees it', n = 1);
  select count(*) into n from transfer_request_lines;                     perform pg_temp.expect('with its lines', n = 2);
  perform respond_request(rq, true);
  perform mark_request_copied(rq);
  perform pg_temp.back();
  perform pg_temp.as_user(a2, 'a2@test.local');
  perform pg_temp.denied('store staff cannot mark it copied', format($q$select mark_request_copied(%L)$q$, rq));
  perform pg_temp.denied('nor received', format($q$select mark_request_received(%L)$q$, rq));
  perform pg_temp.back();
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform mark_request_received(rq);
  perform pg_temp.back();
  perform pg_temp.expect('the manager accepted, copied and received it', (select status = 'received' and copied_at is not null from transfer_requests where id = rq));
  update transfer_requests set status = 'sent', responded_at = null, received_at = null, copied_at = null where id = rq;

  -- ---- Alpha's answer: operations (admins here), not the person who answered ----
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'email', 'a1@test.local')::text, true);
  update transfer_requests set status = 'declined', decline_reason = 'Customer Smith wants none', responded_at = now() where id = rq;
  perform set_config('request.jwt.claims', '', true);
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a store''s answer goes to operations', (c -> 'users') = jsonb_build_array(adm::text));
  perform pg_temp.expect('it says who answered what, without the free-text reason',
    c -> 'payload' ->> 'title' = 'Alpha Store declined stock from Bravo Store' and c -> 'payload' ->> 'body' = 'Bravo closing. Offer it to another store.'
    and position('Smith' in c::text) = 0);

  -- ---- A customer order: Alpha's people, no customer name ----
  calls0 := (select count(*) from net.calls);
  insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
  values (co1, A, 'Customer Order', 'CO-1', 'Jane Citizen', 1000, '{"lines":[{"code":"X1","qty":"2"}]}', 'to_order');
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a customer order asks for a push', (select count(*) from net.calls) = calls0 + 1);
  perform pg_temp.expect('with no customer name and no amount', position('Jane' in c::text) = 0 and position('1000' in c::text) = 0 and position('$' in c::text) = 0);
  perform pg_temp.expect('it names the document and opens Customers', c -> 'payload' ->> 'body' = 'CO-1: order it, then mark it ordered.' and c -> 'payload' ->> 'group' = 'Customers');
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
  values (A, 'Customer Order', 'CO-2', 'Own words', 0, '{"lines":[{"description":"a shelf"}]}', 'to_order');
  perform pg_temp.expect('like the bell, an order with no item code is not pushed', (select count(*) from net.calls) = calls0 + 1);

  -- hidden in the bell: not pushed to that person
  insert into notice_dismissals (user_id, key, until) values (a2, 'co:' || co2, now() + interval '1 day');
  insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
  values (co2, A, 'Customer Order', 'CO-3', 'Someone', 0, '{"lines":[{"code":"X1"}]}', 'to_order');
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a notice hidden in the bell is not pushed to who hid it', not (c -> 'users') ? a2::text and (c -> 'users') ? a1::text);

  -- ---- The switch ----
  update push_settings set only_user = a1;
  perform pg_temp.expect('with one test person set, only they are sent anything', push_notify(array[a1, a2], 'test', 'only', null, '{}'::jsonb) = 1);
  update push_settings set only_user = null, off_kinds = '{test}';
  perform pg_temp.expect('a kind held back is not sent', push_notify(array[a1], 'test', 'held', null, '{}'::jsonb) = 0);
  update push_settings set enabled = false, off_kinds = '{}';
  perform pg_temp.expect('switched off, nothing is sent', push_notify(array[a1], 'test', 'off', null, '{}'::jsonb) = 0);
  update push_settings set enabled = true;
  perform set_config('request.jwt.claims', json_build_object('sub', a1)::text, true);
  perform pg_temp.expect('nobody is sent a push about what they did themselves', push_claim(array[a1, a2], 'test', 'self', null) = array[a2]);
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.expect('nor anyone without a phone', push_claim(array[b1, 'cccccccc-0000-0000-0000-000000000000'::uuid], 'test', 'nophone', null) = array[b1]);

  -- ---- Things that fall due ----
  perform set_config('request.jwt.claims', json_build_object('sub', a1)::text, true);
  insert into ai_reminders (user_id, text, due_at) values (a1, 'Call Mrs Jones about the drawers', now() - interval '1 minute');
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.expect('a reminder just due is pushed to its owner', push_due_reminders() = 1);
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('without its words', (c -> 'users') = jsonb_build_array(a1::text) and position('Jones' in c::text) = 0);
  perform pg_temp.expect('and only once', push_due_reminders() = 0);

  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, due_date)
  values (A, 'Tax Invoice', 'INV-1', 'Pat Payer', 5000, '{}', (now() at time zone 'Australia/Sydney')::date - 1);
  insert into orders (store_id, vendor_no, status, copied_at) values (A, 'V100', 'copied', now() - interval '3 days');
  n := push_daily();
  perform pg_temp.expect('the daily run pushes the new overdue invoice (3 people) and the copied order (the manager)', n = 4);
  select body into c from net.calls where body ->> 'kind' = 'overdue' order by id desc limit 1;
  perform pg_temp.expect('the overdue push has no amount or customer', c -> 'payload' ->> 'title' = '1 invoice overdue at Alpha Store' and position('Pat' in c::text) = 0 and position('5000' in c::text) = 0);
  select body into c from net.calls where body ->> 'kind' = 'copied_order' order by id desc limit 1;
  perform pg_temp.expect('the copied order opens Order on its vendor', c -> 'payload' ->> 'vendor' = 'V100' and c -> 'payload' ->> 'title' = 'V100 order at Alpha Store was copied 3 days ago');
  perform pg_temp.expect('and the next day''s run sends neither again', push_daily() = 0);

  -- ---- A failed NAV sync: admins ----
  insert into sync_runs (store_id, ok, finished_at, message) values (B, false, now(), 'timeout');
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a failed sync goes to the admins', c ->> 'kind' = 'sync_failed' and (c -> 'users') = jsonb_build_array(adm::text));

  -- ---- Store logins (migration 100 adds app_users.is_store_account; added here as it does, to check 099 with it) ----
  alter table public.app_users add column if not exists is_store_account boolean not null default false;
  insert into auth.users (id, email) values (st, 'alpha.store@test.local');
  insert into app_users (user_id, email, full_name, is_store_account, ai_enabled) values (st, 'alpha.store@test.local', 'Alpha Store login', true, false);
  insert into store_members (user_id, store_id, role) values (st, A, 'staff');
  perform pg_temp.as_user(st, 'alpha.store@test.local'); perform register_push_device('tok-store-1', 'android', '1.0'); perform pg_temp.back();
  perform pg_temp.expect('with the column, the store login is found, and only it', push_store_logins(array[a1, st]) = array[st]);
  update store_stock set vendor_no = 'V100' where store_id = A and item_code = 'X1';

  -- a store login that caused a push still gets it (its other tills need to hear); a personal login that caused one does not
  perform set_config('request.jwt.claims', json_build_object('sub', st)::text, true);
  perform push_claim(array[a1, st], 'test', 'store-actor', null);
  perform pg_temp.expect('a store login that caused a push is not left out', (select count(*) from push_log where ref = 'store-actor' and user_id in (a1, st)) = 2);
  perform set_config('request.jwt.claims', '', true);

  -- a customer order: store logins are sent to Documents, not Order (a separate call, so personal logins are unchanged).
  -- Saved with no signed-in actor: with 100 present, a store login cannot write without a staff session.
  calls0 := (select count(*) from net.calls);
  insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
  values (co3, A, 'Customer Order', 'CO-S', 'Someone', 0, '{"lines":[{"code":"X1"}]}', 'to_order');
  perform pg_temp.expect('one call for personal logins and one for store logins', (select count(*) from net.calls) = calls0 + 2);
  select body into c from net.calls where body -> 'users' ? st::text order by id desc limit 1;
  perform pg_temp.expect('only store logins are in the store call', (c -> 'users') = jsonb_build_array(st::text));
  perform pg_temp.expect('a store device is sent to Documents, with no vendor',
    c -> 'payload' ->> 'view' = 'docs' and c -> 'payload' ->> 'storeId' = A::text and not (c -> 'payload') ? 'vendor' and c -> 'payload' ->> 'body' = 'CO-S: order it, then mark it ordered.');
  select body into c from net.calls where not body -> 'users' ? st::text order by id desc limit 1;
  perform pg_temp.expect('personal logins still open Order on the vendor',
    c -> 'payload' ->> 'view' = 'order' and c -> 'payload' ->> 'vendor' = 'V100' and (c -> 'users') ? a1::text);
  perform set_config('request.jwt.claims', json_build_object('sub', a1)::text, true);
  perform pg_temp.expect('a personal login that caused a push is still left out', push_claim(array[a1, st], 'test', 'self-store', null) = array[st]);
  perform set_config('request.jwt.claims', '', true);

  -- a transfer: a store device cannot open Transfers, so the store login is left out
  insert into transfer_requests (id, closure_id, from_store_id, from_store_name, to_store_id, round) values (rq2, cl, B, 'Bravo Store', A, 2);
  insert into transfer_request_lines (request_id, item_code, qty_requested) values (rq2, 'X1', 1);
  set constraints all immediate;
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('a transfer is pushed to the store''s manager, not its staff or store login', c ->> 'ref' = 'transfer:' || rq2 and c -> 'users' = jsonb_build_array(a1::text) and not (c -> 'users') ? st::text);
  perform pg_temp.expect('and not claimed for it either', not exists (select 1 from push_log where user_id = st and kind = 'transfer_sent'));

  -- the daily run: the overdue invoice reaches the store login (Documents); the copied order (Order) does not
  perform pg_temp.expect('the daily run sends only the store login''s overdue push (everyone else had theirs)', push_daily() = 1);
  select body into c from net.calls order by id desc limit 1;
  perform pg_temp.expect('the overdue push to a store login opens Documents', c ->> 'kind' = 'overdue' and (c -> 'users') = jsonb_build_array(st::text) and c -> 'payload' ->> 'view' = 'docs');
  perform pg_temp.expect('a copied order is never claimed for a store login', not exists (select 1 from push_log where user_id = st and kind = 'copied_order'));

  -- ---- A push never breaks the change that caused it ----
  drop function net.http_post(text, jsonb, jsonb, int);
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
  values (A, 'Customer Order', 'CO-4', 'Someone', 0, '{"lines":[{"code":"X1"}]}', 'to_order');
  perform pg_temp.expect('with the sender broken, the customer order is still saved, and nobody is marked as sent',
    exists (select 1 from documents where doc_number = 'CO-4') and not exists (select 1 from push_log where ref like 'co:%' and ref not in ('co:' || co1, 'co:' || co2, 'co:' || co3)));

  raise notice 'PUSH CHECKS PASSED';
end $$;

rollback;
