-- Three gaps from the review, closed in the database. Additive and safe to re-run.
--
-- 1. Release gate holes. ai_publish_agent checks for a passing evaluation run, but plain SQL (a migration, the SQL editor) could still change a
--    live agent's prompt, model or tools in place, or switch a draft on directly. Now a trigger refuses both: a version that has been live is
--    frozen (changes are a new version), and a version can only go live with a passing run, unless it has been live before (a rollback).
-- 2. The per-minute request limit lived in each function instance's memory, so several instances let a person exceed it. Now one shared
--    count in the database (ai_rate_take); the in-memory limit stays as a backstop.
-- 3. Cached answers had to wait for their time limit after a NAV sync or sales upload. ai_data_version gives the newest sync or upload time
--    for a store; it is part of every cache key, so new data makes old entries unreadable at once, with no change to the sync or upload code.

-- ---- 1. Release gate ----
alter table public.ai_agents add column if not exists went_live_at timestamptz;
update public.ai_agents set went_live_at = created_at where went_live_at is null and status in ('active', 'retired');

create or replace function public.ai_agents_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  -- Only going live sets went_live_at: it cannot be written by hand to pass as a rollback.
  new.went_live_at := case when tg_op = 'UPDATE' then old.went_live_at end;
  if tg_op = 'UPDATE' and old.went_live_at is not null
     and (new.agent, new.version, new.allowed_roles, new.allowed_tools, new.model_alias, new.prompt_version, new.limits)
         is distinct from (old.agent, old.version, old.allowed_roles, old.allowed_tools, old.model_alias, old.prompt_version, old.limits) then
    raise exception 'agent %@% has been live and cannot be changed: add a new version and publish it', old.agent, old.version;
  end if;
  if new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active') then
    if new.went_live_at is null
       and not exists (select 1 from public.ai_eval_runs where subject = 'agent:' || new.agent || '@' || new.version and pass) then
      raise exception 'agent:%@% has no passing evaluation run', new.agent, new.version;
    end if;
    new.went_live_at := coalesce(new.went_live_at, now());
  end if;
  return new;
end $$;

drop trigger if exists ai_agents_guard on public.ai_agents;
create trigger ai_agents_guard before insert or update on public.ai_agents for each row execute function public.ai_agents_guard();

-- Roll back only to a version that has been live.
create or replace function public.ai_rollback_agent(p_agent text) returns int
language plpgsql security definer set search_path = public as $$
declare cur int; prev int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  select version into cur from public.ai_agents where agent = p_agent and status = 'active';
  select max(version) into prev from public.ai_agents
   where agent = p_agent and status = 'retired' and went_live_at is not null and version < coalesce(cur, 2147483647);
  if prev is null then raise exception 'nothing to roll back to'; end if;
  update public.ai_agents set status = 'retired' where agent = p_agent and status = 'active';
  update public.ai_agents set status = 'active' where agent = p_agent and version = prev;
  return prev;
end $$;
revoke execute on function public.ai_rollback_agent(text) from public, anon;
grant execute on function public.ai_rollback_agent(text) to authenticated, service_role;

-- ---- 2. Shared per-minute limit ----
create table if not exists public.ai_rate_hits (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index if not exists ai_rate_hits_user_at on public.ai_rate_hits (user_id, at);
alter table public.ai_rate_hits enable row level security; -- no policies: only the function below touches it
revoke all on public.ai_rate_hits from public, anon, authenticated;

-- Takes one request from the caller's allowance. True when allowed. The lock makes concurrent requests from one person count one at a time.
create or replace function public.ai_rate_take(p_max int default 20) returns boolean
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null then return false; end if;
  perform pg_advisory_xact_lock(hashtext('ai_rate:' || uid::text));
  delete from public.ai_rate_hits where user_id = uid and at < now() - interval '1 minute';
  select count(*) into n from public.ai_rate_hits where user_id = uid;
  if n >= greatest(p_max, 1) then return false; end if;
  insert into public.ai_rate_hits (user_id) values (uid);
  return true;
end $$;
revoke execute on function public.ai_rate_take(int) from public, anon;
grant execute on function public.ai_rate_take(int) to authenticated;

-- ---- 3. Data version for the cache ----
-- Newest finished NAV sync for the store (or of the item list) and newest sales upload, as epoch milliseconds. Only times, no data.
create or replace function public.ai_data_version(p_store uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(floor(extract(epoch from greatest(
    (select max(finished_at) from public.sync_runs where store_id = p_store or store_id is null),
    (select max(uploaded_at) from public.report_uploads)
  )) * 1000)::bigint::text, '0')
$$;
revoke execute on function public.ai_data_version(uuid) from public, anon;
grant execute on function public.ai_data_version(uuid) to authenticated;
