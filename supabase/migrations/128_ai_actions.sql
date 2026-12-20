-- George's action layer: every change George proposes (a reminder to save, an order draft to add to the order) is recorded here first, and only an on-screen confirmation that names
-- the exact proposal can carry it out. A proposal is tied to who asked, which store, the exact payload (by hash), its version and an expiry; a confirmation for anything else
-- (another person, another payload, an older version, a lapsed proposal) is refused; asking again for the same thing finds the first proposal instead of making a second; and
-- every proposal keeps the state it really reached: proposed, saved, confirmed (waiting for the screen to add it), applied, declined, expired, failed.
-- The functions run with the table owner's rights (the table accepts no direct writes) and check the caller themselves: auth.uid(), ai_ok() and can_use_store(). Nothing here sends anything outside the app, submits an order, or changes stock. Undo: drop table public.ai_actions cascade (the reminders and drafts it created stay).
create table if not exists public.ai_actions (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('reminder', 'order_draft')),
  store_id        uuid references public.stores (id) on delete cascade,
  created_by      uuid not null default auth.uid(),
  payload         jsonb not null check (pg_column_size(payload) <= 100000),
  payload_hash    text not null,
  version         int  not null default 1,
  state           text not null default 'proposed' check (state in ('proposed', 'saved', 'confirmed', 'applied', 'declined', 'expired', 'failed')),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 120),
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '15 minutes',
  decided_at      timestamptz,
  receipt         jsonb
);
-- One live proposal per person and key: a retry or a reconnect finds it. A declined, expired or failed one frees the key.
create unique index if not exists ai_actions_live_key on public.ai_actions (created_by, idempotency_key) where state in ('proposed', 'saved', 'confirmed', 'applied');
create index if not exists ai_actions_person_idx on public.ai_actions (created_by, created_at desc);
alter table public.ai_actions enable row level security;
drop policy if exists ai_actions_own_select on public.ai_actions;
create policy ai_actions_own_select on public.ai_actions for select to authenticated using (created_by = auth.uid() and public.ai_ok());
revoke all on public.ai_actions from anon, public;
revoke insert, update, delete on public.ai_actions from authenticated; -- only the functions below write
grant select on public.ai_actions to authenticated;

create or replace function public.ai_action_hash(p jsonb) returns text language sql immutable as $$ select encode(sha256(convert_to(p::text, 'utf8')), 'hex') $$;

-- Propose: records what is about to be done and returns what the screen needs to confirm it. Asking again with the same key and payload returns the same proposal.
create or replace function public.ai_action_propose(p_kind text, p_store uuid, p_payload jsonb, p_key text)
returns table (id uuid, state text, payload_hash text, version int, expires_at timestamptz, duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare h text := public.ai_action_hash(p_payload); live public.ai_actions; made public.ai_actions;
begin
  if not public.ai_ok() then raise exception 'George is not available to you'; end if;
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_kind = 'order_draft' and (p_store is null or not public.can_use_store(p_store)) then raise exception 'that store is not yours'; end if;
  if p_kind = 'reminder' and p_store is not null and not public.can_use_store(p_store) then raise exception 'that store is not yours'; end if;
  select * into live from public.ai_actions a where a.created_by = auth.uid() and a.idempotency_key = p_key and a.state in ('proposed', 'saved', 'confirmed', 'applied');
  if found then
    if live.state = 'proposed' and live.expires_at < now() then
      update public.ai_actions a set state = 'expired', decided_at = now() where a.id = live.id; -- lapsed: a new proposal may take its place
    elsif live.payload_hash <> h or live.kind <> p_kind then raise exception 'that request key was already used for something different';
    else return query select live.id, live.state, live.payload_hash, live.version, live.expires_at, true; return; end if;
  end if;
  insert into public.ai_actions (kind, store_id, payload, payload_hash, idempotency_key) values (p_kind, p_store, p_payload, h, p_key) returning * into made;
  return query select made.id, made.state, made.payload_hash, made.version, made.expires_at, false;
end $$;

-- Confirm: the person's own tap on the proposal they were shown (its hash and version), optionally with their edit of it. Re-checks who they are and the store, refuses a stale or lapsed
-- proposal, and carries it out once. A repeat of a confirmation that already went through returns the same result.
create or replace function public.ai_action_confirm(p_id uuid, p_hash text, p_version int, p_edit jsonb default null)
returns table (id uuid, state text, receipt jsonb, duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare a public.ai_actions; fin jsonb; rid uuid;
begin
  if not public.ai_ok() then raise exception 'George is not available to you'; end if;
  select * into a from public.ai_actions x where x.id = p_id and x.created_by = auth.uid() for update;
  if not found then raise exception 'no such proposal'; end if;
  if a.state in ('saved', 'confirmed', 'applied') and a.payload_hash = p_hash then return query select a.id, a.state, a.receipt, true; return; end if;
  if a.state <> 'proposed' then raise exception 'this proposal is % and cannot be confirmed', a.state; end if;
  if a.expires_at < now() then update public.ai_actions x set state = 'expired', decided_at = now() where x.id = a.id; return query select a.id, 'expired'::text, null::jsonb, false; return; end if;
  if a.payload_hash <> p_hash or a.version <> p_version then raise exception 'stale confirmation: the proposal has changed since it was shown'; end if;
  if a.store_id is not null and not public.can_use_store(a.store_id) then raise exception 'that store is not yours'; end if;
  if p_edit is not null and p_edit <> a.payload then -- the person changed it on screen before confirming: what is carried out is what they saw last, as a new version
    update public.ai_actions x set payload = p_edit, payload_hash = public.ai_action_hash(p_edit), version = a.version + 1 where x.id = a.id returning * into a;
  end if;
  if a.kind = 'reminder' then
    insert into public.ai_reminders (user_id, store_id, text, due_at) values (auth.uid(), a.store_id, left(a.payload->>'text', 200), (a.payload->>'due_at')::timestamptz) returning ai_reminders.id into rid;
    fin := jsonb_build_object('reminder_id', rid, 'saved_at', now());
    update public.ai_actions x set state = 'saved', decided_at = now(), receipt = fin where x.id = a.id;
    return query select a.id, 'saved'::text, fin, false;
  else
    fin := jsonb_build_object('confirmed_at', now()); -- the screen adds the lines to the order and then reports back with ai_action_receipt
    update public.ai_actions x set state = 'confirmed', decided_at = now(), receipt = fin where x.id = a.id;
    return query select a.id, 'confirmed'::text, fin, false;
  end if;
end $$;

-- The screen reports what happened after a confirmed order draft was added to the order (or could not be).
create or replace function public.ai_action_receipt(p_id uuid, p_ok boolean, p_detail jsonb default '{}')
returns table (id uuid, state text) language plpgsql security definer set search_path = public as $$
declare a public.ai_actions;
begin
  select * into a from public.ai_actions x where x.id = p_id and x.created_by = auth.uid() for update;
  if not found then raise exception 'no such proposal'; end if;
  if a.state in ('applied', 'failed') then return query select a.id, a.state; return; end if; -- already reported
  if a.state <> 'confirmed' then raise exception 'this proposal was not confirmed'; end if;
  update public.ai_actions x set state = case when p_ok then 'applied' else 'failed' end, receipt = coalesce(a.receipt, '{}') || jsonb_build_object('detail', p_detail, 'reported_at', now()) where x.id = a.id;
  return query select a.id, case when p_ok then 'applied' else 'failed' end;
end $$;

create or replace function public.ai_action_decline(p_id uuid)
returns table (id uuid, state text) language plpgsql security definer set search_path = public as $$
declare a public.ai_actions;
begin
  select * into a from public.ai_actions x where x.id = p_id and x.created_by = auth.uid() for update;
  if not found then raise exception 'no such proposal'; end if;
  if a.state <> 'proposed' then return query select a.id, a.state; return; end if; -- already carried out or closed: its real state is reported, never "declined"
  update public.ai_actions x set state = 'declined', decided_at = now() where x.id = a.id;
  return query select a.id, 'declined'::text;
end $$;

revoke execute on function public.ai_action_hash(jsonb) from public, anon;
revoke execute on function public.ai_action_propose(text, uuid, jsonb, text) from public, anon;
revoke execute on function public.ai_action_confirm(uuid, text, int, jsonb) from public, anon;
revoke execute on function public.ai_action_receipt(uuid, boolean, jsonb) from public, anon;
revoke execute on function public.ai_action_decline(uuid) from public, anon;
grant execute on function public.ai_action_hash(jsonb) to authenticated, service_role;
grant execute on function public.ai_action_propose(text, uuid, jsonb, text) to authenticated, service_role;
grant execute on function public.ai_action_confirm(uuid, text, int, jsonb) to authenticated, service_role;
grant execute on function public.ai_action_receipt(uuid, boolean, jsonb) to authenticated, service_role;
grant execute on function public.ai_action_decline(uuid) to authenticated, service_role;
