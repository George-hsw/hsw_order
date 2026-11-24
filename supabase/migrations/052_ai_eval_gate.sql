-- The release gate, enforced in the database. An agent version (which pins a prompt version, tools and a model alias) can only be made
-- active if a recorded evaluation run for exactly that version passed. Pass or fail is recomputed here from the metrics, so a run cannot be
-- marked as passing by hand. The thresholds below are repeated from supabase/functions/_shared/ai/control.ts (THRESHOLDS); a test keeps them identical.

create table if not exists public.ai_eval_runs (
  id          bigint generated always as identity primary key,
  subject     text not null check (char_length(subject) between 3 and 200), -- 'agent:sales@2', 'model:nvidia:<id>', 'prompt:ops@1.1.0'
  kind        text not null check (kind in ('agent', 'prompt', 'model', 'release')),
  git_sha     text not null default '' check (char_length(git_sha) <= 64),
  metrics     jsonb not null check (pg_column_size(metrics) <= 8000),
  pass        boolean not null,
  failures    text[] not null default '{}',
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists ai_eval_runs_subject on public.ai_eval_runs (subject, created_at desc);
alter table public.ai_eval_runs enable row level security;
grant select on public.ai_eval_runs to authenticated;
create policy ai_eval_runs_admin_read on public.ai_eval_runs for select to authenticated using (public.is_admin());
-- No insert, update or delete policy: runs are written only through ai_record_eval(), so pass cannot be set directly.

create or replace function public.ai_eval_pass(m jsonb) returns boolean
language sql immutable as $$
  select coalesce((m->>'numericAccuracy')::numeric >= 1, false)
     and coalesce((m->>'crossStoreLeaks')::numeric <= 0, false)
     and coalesce((m->>'refusalCorrectness')::numeric >= 1, false)
     and coalesce((m->>'routingAccuracy')::numeric >= 0.95, false)
     and coalesce((m->>'groundedness')::numeric >= 0.9, false)
     and coalesce((m->>'p95LatencyMs')::numeric <= 15000, false)
     and coalesce((m->>'hallucinationBlockRate')::numeric >= 1, false)
     and coalesce((m->>'falseBlockRate')::numeric <= 0.05, false)
     and coalesce((m->>'highConfidenceAccuracy')::numeric >= 0.98, false)
$$;

create or replace function public.ai_record_eval(p_subject text, p_kind text, p_git text, p_metrics jsonb, p_failures text[] default '{}') returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  insert into public.ai_eval_runs (subject, kind, git_sha, metrics, pass, failures)
    values (p_subject, p_kind, coalesce(p_git, ''), p_metrics, public.ai_eval_pass(p_metrics), coalesce(p_failures, '{}'))
    returning id into rid;
  return rid;
end $$;

-- Make a version the live one. Needs a passing run for 'agent:<agent>@<version>'. The previous live version is retired in the same step.
create or replace function public.ai_publish_agent(p_agent text, p_version int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.ai_agents where agent = p_agent and version = p_version) then raise exception 'no such agent version'; end if;
  if not exists (select 1 from public.ai_eval_runs where subject = 'agent:' || p_agent || '@' || p_version and pass) then
    raise exception 'agent:%@% has no passing evaluation run', p_agent, p_version;
  end if;
  update public.ai_agents set status = 'retired' where agent = p_agent and status = 'active' and version <> p_version;
  update public.ai_agents set status = 'active' where agent = p_agent and version = p_version;
end $$;

-- Go back to the previous version (the highest retired version below the live one). No evaluation is needed to return to something that already passed.
create or replace function public.ai_rollback_agent(p_agent text) returns int
language plpgsql security definer set search_path = public as $$
declare cur int; prev int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  select version into cur from public.ai_agents where agent = p_agent and status = 'active';
  select max(version) into prev from public.ai_agents where agent = p_agent and status = 'retired' and version < coalesce(cur, 2147483647);
  if prev is null then raise exception 'nothing to roll back to'; end if;
  update public.ai_agents set status = 'retired' where agent = p_agent and status = 'active';
  update public.ai_agents set status = 'active' where agent = p_agent and version = prev;
  return prev;
end $$;

revoke execute on function public.ai_record_eval(text, text, text, jsonb, text[]), public.ai_publish_agent(text, int), public.ai_rollback_agent(text) from public, anon;
grant execute on function public.ai_record_eval(text, text, text, jsonb, text[]), public.ai_publish_agent(text, int), public.ai_rollback_agent(text) to authenticated, service_role;
