-- Server-side cancellation (migration 132): request identity, duplicates, supersession, owner-only cancel, withdrawal of proposals, no proposal after a cancel, honest state after completion. LOCAL scratch database only.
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
declare A uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
        a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; b1 uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
        r1 uuid := '00000000-0000-4000-8000-0000000000c1'; r2 uuid := '00000000-0000-4000-8000-0000000000c2'; r3 uuid := '00000000-0000-4000-8000-0000000000c3';
        r4 uuid := '00000000-0000-4000-8000-0000000000c4'; chat uuid := '00000000-0000-4000-8000-0000000000aa';
        p jsonb := '{"vendor_no":"V1","lines":[{"item_code":"ELF001","qty":3}]}'; x record; s text; n int;
begin
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform pg_temp.expect('a new request id starts running', public.ai_request_begin(r1, chat, 1) = 'running');
  perform pg_temp.expect('the same request id again is a duplicate, not run twice', public.ai_request_begin(r1, chat, 1) = 'duplicate');
  perform pg_temp.expect('the server reports it running', public.ai_request_state(r1) = 'running');
  -- a later request in the same chat supersedes the earlier running one
  perform pg_temp.expect('request 2 starts', public.ai_request_begin(r2, chat, 2) = 'running');
  perform pg_temp.expect('request 1 is superseded by it', public.ai_request_state(r1) = 'superseded');
  perform pg_temp.fails('a superseded request cannot save a proposal', format($q$select * from public.ai_action_propose_for(%L, 'order_draft', %L, %L::jsonb, 'c-k0')$q$, r1, A, p), 'request_not_live');
  -- a live request proposes; the proposal belongs to it
  select * into x from public.ai_action_propose_for(r2, 'order_draft', A, p, 'c-k1');
  perform pg_temp.expect('a live request saves its proposal', x.state = 'proposed');
  perform pg_temp.expect('the proposal is tied to its request', (select request_id from public.ai_actions where id = x.id) = r2);
  -- another person cannot cancel it or see its state
  perform pg_temp.as_user(b1, 'b1@test.local');
  perform pg_temp.expect('another person cannot read its state', public.ai_request_state(r2) is null);
  perform pg_temp.expect('another person cannot cancel it', (select state from public.ai_request_cancel(r2)) = 'unknown');
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform pg_temp.expect('and it is still running', public.ai_request_state(r2) = 'running');
  -- the owner cancels: the proposal nobody acted on is withdrawn
  select * into x from public.ai_request_cancel(r2);
  perform pg_temp.expect('cancel marks it cancelled and withdraws the one proposal', x.state = 'cancelled' and x.withdrawn = 1 and x.acted = 0);
  perform pg_temp.expect('the proposal is declined, so it can never be confirmed', (select state from public.ai_actions where request_id = r2) = 'declined');
  perform pg_temp.fails('a cancelled request cannot save a new proposal', format($q$select * from public.ai_action_propose_for(%L, 'order_draft', %L, %L::jsonb, 'c-k2')$q$, r2, A, p), 'request_not_live');
  perform pg_temp.expect('a second cancel is harmless and says the same', (select state from public.ai_request_cancel(r2)) = 'cancelled' and (select withdrawn from public.ai_request_cancel(r2)) = 0);
  perform pg_temp.expect('finishing a cancelled request does not revive it', public.ai_request_finish(r2) = 'cancelled');
  -- a request that finished and whose proposal was confirmed is NOT pretended to be cancelled
  perform public.ai_request_begin(r3, chat, 3);
  select * into x from public.ai_action_propose_for(r3, 'order_draft', A, '{"vendor_no":"V1","lines":[{"item_code":"ELF002","qty":2}]}', 'c-k3');
  perform pg_temp.expect('request 3 finishes', public.ai_request_finish(r3) = 'done');
  select * into x from public.ai_action_confirm(x.id, x.payload_hash, 1);
  select * into x from public.ai_request_cancel(r3);
  perform pg_temp.expect('cancel after completion reports done, with the confirmed proposal counted as acted on', x.state = 'done' and x.withdrawn = 0 and x.acted = 1);
  perform pg_temp.expect('the confirmed proposal stays confirmed', (select state from public.ai_actions where request_id = r3) = 'confirmed');
  -- done but unconfirmed: a late cancel still withdraws the unacted proposal, and says the request itself was done
  perform public.ai_request_begin(r4, chat, 4);
  perform * from public.ai_action_propose_for(r4, 'order_draft', A, '{"vendor_no":"V1","lines":[{"item_code":"ELF003","qty":1}]}', 'c-k4');
  perform public.ai_request_finish(r4);
  select * into x from public.ai_request_cancel(r4);
  perform pg_temp.expect('a late cancel withdraws the proposal still waiting and reports the request as done', x.state = 'done' and x.withdrawn = 1);
  perform pg_temp.fails('direct insert into ai_requests is refused', $q$insert into public.ai_requests (request_id) values (gen_random_uuid())$q$, 'permission denied');
  perform pg_temp.fails('direct update of ai_requests is refused', format($q$update public.ai_requests set state = 'running' where request_id = %L$q$, r2), 'permission denied');
  -- the order draft row itself is written through the same guard
  perform public.ai_request_begin('00000000-0000-4000-8000-0000000000d1', chat, 5);
  perform public.ai_draft_save_for('00000000-0000-4000-8000-0000000000d1', A, '{"vendor_no":"V9","lines":[]}');
  perform pg_temp.expect('a live request saves its draft row, tied to it', (select count(*) from public.ai_drafts where request_id = '00000000-0000-4000-8000-0000000000d1') = 1);
  select * into x from public.ai_request_cancel('00000000-0000-4000-8000-0000000000d1');
  perform pg_temp.expect('cancelling discards the draft row', (select status from public.ai_drafts where request_id = '00000000-0000-4000-8000-0000000000d1') = 'discarded');
  perform pg_temp.fails('a cancelled request cannot save a draft row', format($q$select public.ai_draft_save_for(%L, %L, '{}'::jsonb)$q$, '00000000-0000-4000-8000-0000000000d1', A), 'request_not_live');
  perform pg_temp.fails('a draft row for a store that is not yours is refused', format($q$select public.ai_draft_save_for(%L, %L, '{}'::jsonb)$q$, '00000000-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-0000-0000-000000000002'::uuid), 'not yours');
  raise notice 'ALL CANCELLATION CHECKS PASSED';
end $$;
rollback;
