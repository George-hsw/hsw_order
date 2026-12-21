-- A request key now protects only a proposal that is still LIVE (proposed, or confirmed and waiting for the screen's receipt). Once a proposal has been carried out (saved, applied)
-- or closed, asking for the same thing again is a NEW request and makes a NEW proposal. Before this, the key outlived the action: the same draft asked for later found the old,
-- already-applied proposal, and the screen could add its lines to the order a second time.
-- Confirming is still idempotent by proposal id (a retry of a confirmation returns the original receipt), so a lost response never repeats an effect.
-- Undo: restore the index and the lookup of 128 (states 'proposed', 'saved', 'confirmed', 'applied').
drop index if exists public.ai_actions_live_key;
create unique index if not exists ai_actions_live_key on public.ai_actions (created_by, idempotency_key) where state in ('proposed', 'confirmed');

create or replace function public.ai_action_propose(p_kind text, p_store uuid, p_payload jsonb, p_key text)
returns table (id uuid, state text, payload_hash text, version int, expires_at timestamptz, duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare h text := public.ai_action_hash(p_payload); live public.ai_actions; made public.ai_actions;
begin
  if not public.ai_ok() then raise exception 'George is not available to you'; end if;
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_kind = 'order_draft' and (p_store is null or not public.can_use_store(p_store)) then raise exception 'that store is not yours'; end if;
  if p_kind = 'reminder' and p_store is not null and not public.can_use_store(p_store) then raise exception 'that store is not yours'; end if;
  select * into live from public.ai_actions a where a.created_by = auth.uid() and a.idempotency_key = p_key and a.state in ('proposed', 'confirmed') for update;
  if found then
    if live.state = 'proposed' and live.expires_at < now() then
      update public.ai_actions a set state = 'expired', decided_at = now() where a.id = live.id; -- lapsed: a new proposal may take its place
    elsif live.payload_hash <> h or live.kind <> p_kind then raise exception 'that request key was already used for something different';
    else return query select live.id, live.state, live.payload_hash, live.version, live.expires_at, true; return; end if;
  end if;
  begin
    insert into public.ai_actions (kind, store_id, payload, payload_hash, idempotency_key) values (p_kind, p_store, p_payload, h, p_key) returning * into made;
  exception when unique_violation then -- two simultaneous requests for the same thing: the second finds the first's proposal
    select * into live from public.ai_actions a where a.created_by = auth.uid() and a.idempotency_key = p_key and a.state in ('proposed', 'confirmed');
    return query select live.id, live.state, live.payload_hash, live.version, live.expires_at, true; return;
  end;
  return query select made.id, made.state, made.payload_hash, made.version, made.expires_at, false;
end $$;
revoke execute on function public.ai_action_propose(text, uuid, jsonb, text) from public, anon;
grant execute on function public.ai_action_propose(text, uuid, jsonb, text) to authenticated, service_role;
