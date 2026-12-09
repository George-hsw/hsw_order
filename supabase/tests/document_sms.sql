-- Text messages to customers (110): the log is read only inside the store, written only by the server, and the reserve step stops
-- repeats and bulk sending. Uses ai/tests/seed.sql. Rolls back.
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
  mgrA uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; stfA uuid := 'a2a2a2a2-0000-0000-0000-000000000003';
  mgrB uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
  doc uuid; r jsonb; n int;
begin
  insert into documents (store_id, doc_type, doc_number, customer_name, total_cents, payload, fulfilment)
    values (A, 'Customer Order', 'CO-SMS-1', 'Sarah Jones', 10000, '{}', 'arrived') returning id into doc;

  -- The server reserves a text, then the same message again straight away, then another past the hourly limit.
  r := reserve_document_sms(doc, A, 'order_ready', 'A1@test.local', '+61411111111', 'Hi Sarah', false, 30);
  perform pg_temp.expect('a text is reserved and logged', r ? 'id' and exists (select 1 from document_sms where id = (r ->> 'id')::uuid and sent_by = 'a1@test.local' and status = 'sending'));
  r := reserve_document_sms(doc, A, 'order_ready', 'a2@test.local', '+61411111111', 'Hi Sarah', false, 30);
  perform pg_temp.expect('the same text for the same document is refused for 10 minutes, whoever sends it', r ->> 'error' = 'repeat');
  r := reserve_document_sms(doc, A, 'order_ready', 'a1@test.local', '+61411111111', 'Hi Sarah, corrected', true, 30);
  perform pg_temp.expect('a corrected text goes straight away, marked as edited', r ? 'id' and (select edited from document_sms where id = (r ->> 'id')::uuid));
  delete from document_sms where id = (r ->> 'id')::uuid;
  update document_sms set status = 'failed' where document_id = doc;
  r := reserve_document_sms(doc, A, 'order_ready', 'a1@test.local', '+61411111111', 'Hi Sarah', false, 30);
  perform pg_temp.expect('a failed text can be tried again', r ? 'id');
  r := reserve_document_sms(doc, A, 'order_reminder', 'a1@test.local', '+61411111111', 'Hi Sarah, a reminder', false, 2);
  perform pg_temp.expect('a person over the hourly limit is refused', r ->> 'error' = 'limit');

  perform pg_temp.as_user(mgrA, 'a1@test.local');
  select count(*) into n from document_sms where document_id = doc;   perform pg_temp.expect('the store reads its texts', n = 2);
  perform pg_temp.denied('nobody signed in can reserve a text', format($q$select reserve_document_sms(%L, %L, 'order_ready', 'a1@test.local', '+61411111111', 'x', false, 30)$q$, doc, A));
  perform pg_temp.denied('nor write the log', format($q$insert into document_sms (document_id, store_id, template, sent_to, body, sent_by) values (%L, %L, 'order_ready', '+61411111111', 'x', 'a1@test.local')$q$, doc, A));
  perform pg_temp.denied('nor change it', format($q$update document_sms set status = 'sent' where document_id = %L$q$, doc));
  perform pg_temp.back();

  perform pg_temp.as_user(stfA, 'a2@test.local');
  select count(*) into n from document_sms where document_id = doc;   perform pg_temp.expect('store staff read them too', n = 2);
  perform pg_temp.back();

  perform pg_temp.as_user(mgrB, 'b1@test.local');
  select count(*) into n from document_sms;                           perform pg_temp.expect('another store sees none', n = 0);
  perform pg_temp.back();

  perform pg_temp.expect('a store login may read the text log', 'document_sms' = any(staff_device_tables()));
  raise notice 'ALL SMS CHECKS PASSED';
end $$;
rollback;
