-- Server-side cancellation of a George request (V10.1). Until now "stop" or a correction only made the screen stop waiting: the server went on, and could still save a draft proposal for
-- a request the person had already replaced. A request now has an identity and a state the server itself owns:
--   running -> done | cancelled | superseded     (only forward; nothing ever moves back to running)
-- * ai_request_begin   : the screen's first call for a request. A repeat of the same request id (a reconnect, a double send) is refused as a duplicate, never run twice. Starting request N of a
--                        chat marks that chat's earlier running requests of this person superseded.
-- * ai_request_state   : what the server knows now (the answer path asks before each expensive step, before it saves anything, and before speech is made or sent).
-- * ai_request_finish  : running -> done.
-- * ai_request_cancel  : the owner (or an administrator) cancels. A running request becomes cancelled and its still-proposed actions are declined in the same statement chain; a request that
--                        already finished is NOT pretended to be cancelled: its real state is returned with how many proposals were withdrawn and how many had already been acted on.
-- * ai_action_propose_for : the proposal write itself. It takes a SHARE lock on the request row while it proposes, and ai_request_cancel takes the exclusive lock, so a proposal and a cancel
--                        are strictly ordered: either the proposal is saved first (and the cancel then declines it) or the cancel wins and nothing is saved. No proposal can appear after a cancel.
-- Additive only: two nullable columns and new functions. Nothing here sends or orders anything.
create table if not exists public.ai_requests (
  request_id  uuid primary key,
  user_id     uuid not null default auth.uid(),
  chat_id     uuid,
  revision    int  not null default 0 check (revision between 0 and 100000),
  state       text not null default 'running' check (state in ('running', 'done', 'cancelled', 'superseded')),
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ai_requests_chat_idx on public.ai_requests (user_id, chat_id, revision desc);
alter table public.ai_requests enable row level security;
drop policy if exists ai_requests_own_select on public.ai_requests;
create policy ai_requests_own_select on public.ai_requests for select to authenticated using (user_id = auth.uid());
revoke all on public.ai_requests from anon, public;
revoke insert, update, delete on public.ai_requests from authenticated;
grant select on public.ai_requests to authenticated;

alter table public.ai_actions add column if not exists request_id uuid;
alter table public.ai_drafts  add column if not exists request_id uuid;
create index if not exists ai_actions_request_idx on public.ai_actions (request_id) where request_id is not null;

create or replace function public.ai_request_begin(p_request uuid, p_chat uuid, p_revision int)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null or not public.ai_ok() then raise exception 'George is not available to you'; end if;
  insert into public.ai_requests (request_id, chat_id, revision) values (p_request, p_chat, coalesce(p_revision, 0)) on conflict (request_id) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return 'duplicate'; end if; -- the same request id again: refused, never run twice
  if p_chat is not null then
    update public.ai_requests r set state = 'superseded', finished_at = now()
      where r.user_id = auth.uid() and r.chat_id = p_chat and r.state = 'running' and r.request_id <> p_request and r.revision < coalesce(p_revision, 0);
  end if;
  return 'running';
end $$;

create or replace function public.ai_request_state(p_request uuid) returns text
language sql stable security definer set search_path = public as $$
  select r.state from public.ai_requests r where r.request_id = p_request and (r.user_id = auth.uid() or public.is_admin())
$$;

create or replace function public.ai_request_finish(p_request uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  update public.ai_requests r set state = 'done', finished_at = now() where r.request_id = p_request and r.user_id = auth.uid() and r.state = 'running';
  select r.state into s from public.ai_requests r where r.request_id = p_request and r.user_id = auth.uid();
  return s;
end $$;

create or replace function public.ai_request_cancel(p_request uuid)
returns table (state text, withdrawn int, acted int)
language plpgsql security definer set search_path = public as $$
declare r public.ai_requests; w int := 0; a int := 0; admin boolean;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  admin := public.is_admin();
  select * into r from public.ai_requests x where x.request_id = p_request and (x.user_id = auth.uid() or admin) for update; -- the exclusive lock: waits for a proposal being written
  if not found then return query select 'unknown'::text, 0, 0; return; end if;
  if r.state = 'running' then update public.ai_requests x set state = 'cancelled', finished_at = now() where x.request_id = p_request; r.state := 'cancelled'; end if;
  -- whatever this request proposed and nobody has acted on is withdrawn; whatever was already confirmed or applied is reported as it really is
  update public.ai_actions x set state = 'declined', decided_at = now() where x.request_id = p_request and x.state = 'proposed';
  get diagnostics w = row_count;
  select count(*) into a from public.ai_actions x where x.request_id = p_request and x.state in ('saved', 'confirmed', 'applied');
  update public.ai_drafts d set status = 'discarded', decided_at = now() where d.request_id = p_request and d.status = 'draft';
  return query select r.state, w, a;
end $$;

create or replace function public.ai_action_propose_for(p_request uuid, p_kind text, p_store uuid, p_payload jsonb, p_key text)
returns table (id uuid, state text, payload_hash text, version int, expires_at timestamptz, duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare st text; got record;
begin
  select r.state into st from public.ai_requests r where r.request_id = p_request and r.user_id = auth.uid() for share; -- ordered against ai_request_cancel's exclusive lock
  if st is distinct from 'running' then raise exception 'request_not_live'; end if;
  select * into got from public.ai_action_propose(p_kind, p_store, p_payload, p_key);
  update public.ai_actions a set request_id = p_request where a.id = got.id and a.request_id is null;
  return query select got.id, got.state, got.payload_hash, got.version, got.expires_at, got.duplicate;
end $$;

revoke execute on function public.ai_request_begin(uuid, uuid, int) from public, anon;
revoke execute on function public.ai_request_state(uuid) from public, anon;
revoke execute on function public.ai_request_finish(uuid) from public, anon;
revoke execute on function public.ai_request_cancel(uuid) from public, anon;
revoke execute on function public.ai_action_propose_for(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function public.ai_request_begin(uuid, uuid, int) to authenticated, service_role;
grant execute on function public.ai_request_state(uuid) to authenticated, service_role;
grant execute on function public.ai_request_finish(uuid) to authenticated, service_role;
grant execute on function public.ai_request_cancel(uuid) to authenticated, service_role;
grant execute on function public.ai_action_propose_for(uuid, text, uuid, jsonb, text) to authenticated, service_role;

-- The order draft row itself, written for a request: refused once the request is not running (share lock, ordered against ai_request_cancel's exclusive lock).
create or replace function public.ai_draft_save_for(p_request uuid, p_store uuid, p_payload jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare st text; rid uuid;
begin
  if not public.ai_ok() then raise exception 'George is not available to you'; end if;
  if p_store is null or not public.can_use_store(p_store) then raise exception 'that store is not yours'; end if;
  select r.state into st from public.ai_requests r where r.request_id = p_request and r.user_id = auth.uid() for share;
  if st is distinct from 'running' then raise exception 'request_not_live'; end if;
  insert into public.ai_drafts (store_id, kind, payload, request_id) values (p_store, 'order', p_payload, p_request) returning id into rid;
  return rid;
end $$;
revoke execute on function public.ai_draft_save_for(uuid, uuid, jsonb) from public, anon;
grant execute on function public.ai_draft_save_for(uuid, uuid, jsonb) to authenticated, service_role;
