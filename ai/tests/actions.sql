-- George's action layer (migration 128): proposals, exact-payload confirmation, stale and lapsed proposals, retries, edits, receipts, and who may do what. LOCAL scratch database only.
begin;
create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
create or replace function pg_temp.fails(name text, q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ~* pat then raise notice 'ok  % (%)', name, sqlerrm; return; end if;
    raise exception 'FAILED: % raised the wrong error: %', name, sqlerrm;
  end;
  raise exception 'FAILED: % was allowed', name;
end $$;

do $$
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
        a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; b1 uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
        p jsonb := jsonb_build_object('text', 'call Pat', 'due_at', '2026-12-30T05:00:00Z');
        r record; r2 record; hh text; n int; txt text;
begin
  perform pg_temp.as_user(a1, 'a1@test.local');
  select * into r from public.ai_action_propose('reminder', A, p, 'k1');
  perform pg_temp.expect('a proposal is made, not yet carried out', r.state = 'proposed' and r.duplicate = false and r.version = 1 and r.expires_at > now());
  perform pg_temp.expect('the hash is of the exact payload', r.payload_hash = encode(sha256(convert_to(p::text, 'utf8')), 'hex'));
  perform pg_temp.expect('nothing is saved by proposing', (select count(*) from public.ai_reminders where text = 'call Pat') = 0);
  select * into r2 from public.ai_action_propose('reminder', A, p, 'k1');
  perform pg_temp.expect('asking again finds the same proposal', r2.id = r.id and r2.duplicate = true);
  perform pg_temp.fails('the same key for different content is refused', format($q$select * from public.ai_action_propose('reminder', %L, '{"text":"other","due_at":"2026-12-30T05:00:00Z"}', 'k1')$q$, A), 'already used');
  perform pg_temp.fails('a proposal for a store that is not yours is refused', format($q$select * from public.ai_action_propose('order_draft', %L, '{"lines":[]}', 'k2')$q$, B), 'not yours');
  perform pg_temp.fails('direct writes to the table are not allowed', $q$insert into public.ai_actions (kind, payload, payload_hash, idempotency_key) values ('reminder', '{}', 'x', 'zz')$q$, 'permission denied');
  perform pg_temp.fails('direct updates are not allowed', format($q$update public.ai_actions set state = 'applied' where id = %L$q$, r.id), 'permission denied');
  -- another person cannot confirm it; a wrong hash or version is stale
  perform pg_temp.as_user(b1, 'b1@test.local');
  perform pg_temp.fails('another person cannot confirm it', format($q$select * from public.ai_action_confirm(%L, %L, 1)$q$, r.id, r.payload_hash), 'no such proposal');
  perform pg_temp.expect('another person cannot even see it', (select count(*) from public.ai_actions) = 0);
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform pg_temp.fails('a confirmation of a different payload is stale', format($q$select * from public.ai_action_confirm(%L, 'deadbeef', 1)$q$, r.id), 'stale');
  perform pg_temp.fails('a confirmation of an older version is stale', format($q$select * from public.ai_action_confirm(%L, %L, 7)$q$, r.id, r.payload_hash), 'stale');
  perform pg_temp.expect('a refused confirmation saved nothing', (select count(*) from public.ai_reminders where text = 'call Pat') = 0 and (select state from public.ai_actions where id = r.id) = 'proposed');
  select * into r2 from public.ai_action_confirm(r.id, r.payload_hash, 1);
  perform pg_temp.expect('the right confirmation saves the reminder once, with a receipt', r2.state = 'saved' and r2.duplicate = false and r2.receipt ? 'reminder_id');
  perform pg_temp.expect('exactly one reminder exists, for this person and store', (select count(*) from public.ai_reminders where text = 'call Pat' and user_id = a1 and store_id = A) = 1);
  select * into r2 from public.ai_action_confirm(r.id, r.payload_hash, 1);
  perform pg_temp.expect('a retry of the same confirmation is recognised, and does not save again', r2.duplicate = true and r2.state = 'saved' and (select count(*) from public.ai_reminders where text = 'call Pat') = 1);
  select * into r2 from public.ai_action_decline(r.id);
  perform pg_temp.expect('declining something already saved reports what really happened', r2.state = 'saved');
  -- expiry
  select * into r from public.ai_action_propose('reminder', A, jsonb_build_object('text', 'late one', 'due_at', '2026-12-30T05:00:00Z'), 'k3');
  perform pg_temp.back(); update public.ai_actions set expires_at = now() - interval '1 minute' where id = r.id; perform pg_temp.as_user(a1, 'a1@test.local');
  select * into r2 from public.ai_action_confirm(r.id, r.payload_hash, 1);
  perform pg_temp.expect('a lapsed proposal is expired, not carried out', r2.state = 'expired' and (select count(*) from public.ai_reminders where text = 'late one') = 0);
  select * into r2 from public.ai_action_propose('reminder', A, jsonb_build_object('text', 'late one', 'due_at', '2026-12-30T05:00:00Z'), 'k3');
  perform pg_temp.expect('after expiry the same request makes a fresh proposal', r2.duplicate = false and r2.id <> r.id and r2.state = 'proposed');
  -- decline
  select * into r from public.ai_action_decline(r2.id);
  perform pg_temp.expect('declining a proposal closes it', r.state = 'declined');
  perform pg_temp.fails('a declined proposal cannot be confirmed', format($q$select * from public.ai_action_confirm(%L, %L, 1)$q$, r2.id, r2.payload_hash), 'declined');
  -- an edit made on screen before confirming becomes version 2 and is what is saved
  select * into r from public.ai_action_propose('reminder', A, jsonb_build_object('text', 'ring Sam', 'due_at', '2026-12-30T05:00:00Z'), 'k4');
  select * into r2 from public.ai_action_confirm(r.id, r.payload_hash, 1, jsonb_build_object('text', 'ring Sam at 3', 'due_at', '2026-12-30T06:00:00Z'));
  perform pg_temp.expect('the edit is what is saved, as version 2', r2.state = 'saved' and (select version from public.ai_actions where id = r.id) = 2 and (select count(*) from public.ai_reminders where text = 'ring Sam at 3') = 1 and (select count(*) from public.ai_reminders where text = 'ring Sam') = 0);
  -- an order draft: confirmation only authorises the screen to add it; the screen reports back
  select * into r from public.ai_action_propose('order_draft', A, '{"vendor_no":"V1","lines":[{"item_code":"ELF001","qty":14}]}', 'k5');
  select * into r2 from public.ai_action_confirm(r.id, r.payload_hash, 1);
  perform pg_temp.expect('a confirmed order draft is confirmed, not yet applied', r2.state = 'confirmed');
  select * into r2 from public.ai_action_receipt(r.id, true, '{"added": 1}');
  perform pg_temp.expect('the screen reports it applied', r2.state = 'applied');
  select * into r2 from public.ai_action_receipt(r.id, false, '{}');
  perform pg_temp.expect('a second report cannot change the outcome', r2.state = 'applied');
  select * into r from public.ai_action_propose('order_draft', A, '{"vendor_no":"V1","lines":[{"item_code":"ELF002","qty":3}]}', 'k6');
  perform pg_temp.fails('a receipt for something not confirmed is refused', format($q$select * from public.ai_action_receipt(%L, true)$q$, r.id), 'not confirmed');
  perform pg_temp.expect('the person sees only their own actions', (select count(*) from public.ai_actions where created_by <> a1) = 0);
  -- anon
  perform pg_temp.back(); execute 'set local role anon';
  perform pg_temp.fails('anon cannot propose', format($q$select * from public.ai_action_propose('reminder', %L, '{}', 'zz')$q$, A), 'permission denied');
  perform pg_temp.back();
  raise notice 'ALL ACTION CHECKS PASSED';
end $$;
rollback;
