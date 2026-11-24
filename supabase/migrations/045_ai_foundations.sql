-- AI assistant, foundations (read-only v1). Nothing here changes how any existing screen works.
--
-- app_users.ai_enabled: the pilot switch. Only an admin sets it (people never write app_users themselves), so the assistant can be turned on
-- for a small group first.
-- ai_models / ai_agents: the control plane. Config only, no keys. Agents point at a model alias (never a raw model id), so changing a
-- model is a row change. No client write rules: rows are changed by migrations or the service role.
-- ai_sessions: one conversation, bound to one person and one store. Nobody can read anyone else's.
-- ai_audit: who asked what, which agent and tool, how many rows, what it cost. Append-only (no update or delete rule), admin reads.

alter table public.app_users add column if not exists ai_enabled boolean not null default false;

-- An admin, or an active person the admin has switched the assistant on for.
create or replace function public.ai_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.app_users u where u.user_id = auth.uid() and u.active and u.ai_enabled)
$$;
revoke execute on function public.ai_ok() from public, anon;
grant execute on function public.ai_ok() to authenticated, service_role;

-- Models: provider and model id live here, not in code. alias is what agents use.
create table if not exists public.ai_models (
  id            bigint generated always as identity primary key,
  alias         text not null check (alias in ('chat-primary', 'router-small', 'judge', 'embed')),
  fallback_rank int  not null default 1 check (fallback_rank between 1 and 5),
  provider      text not null check (char_length(provider) between 1 and 40),
  model_id      text not null check (char_length(model_id) between 1 and 120),
  region        text not null default '',
  data_class    text not null default 'synthetic' check (data_class in ('synthetic', 'real')),
  supports_tools boolean not null default false,
  cost_in_per_m  numeric not null default 0,
  cost_out_per_m numeric not null default 0,
  status        text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  -- A fallback (rank 2 and up) is only used once it has passed the golden set. Set by whoever runs the eval gate, never by the app.
  approved      boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (alias, fallback_rank)
);

-- Agents: one row per version, immutable once active (changes are new rows). Roles: store, manager, area, ops, admin.
create table if not exists public.ai_agents (
  id             bigint generated always as identity primary key,
  agent          text not null check (agent in ('sales', 'orders', 'ops', 'quotes', 'analytics')),
  version        int  not null check (version >= 1),
  status         text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  allowed_roles  text[] not null default '{}',
  allowed_tools  text[] not null default '{}',
  model_alias    text not null default 'chat-primary' check (model_alias in ('chat-primary', 'router-small', 'judge', 'embed')),
  prompt_version text not null default '',
  limits         jsonb not null default '{"max_tool_calls": 6, "deadline_s": 30, "tool_timeout_s": 10}'::jsonb,
  created_at     timestamptz not null default now(),
  unique (agent, version)
);
-- At most one active version per agent: rolling back means retiring one row and activating the previous.
create unique index if not exists ai_agents_one_active on public.ai_agents (agent) where status = 'active';

alter table public.ai_models enable row level security;
alter table public.ai_agents enable row level security;

drop policy if exists ai_models_select on public.ai_models;
create policy ai_models_select on public.ai_models for select to authenticated using (public.ai_ok());
drop policy if exists ai_agents_select on public.ai_agents;
create policy ai_agents_select on public.ai_agents for select to authenticated using (public.ai_ok());
grant select on public.ai_models, public.ai_agents to authenticated;

-- Sessions: the last few turns and a running summary. Bound to one person and one store.
create table if not exists public.ai_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid(),
  store_id   uuid references public.stores (id) on delete cascade,
  turns      jsonb not null default '[]'::jsonb check (pg_column_size(turns) <= 20000),
  summary    text not null default '' check (char_length(summary) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_sessions_user_idx on public.ai_sessions (user_id, updated_at desc);
alter table public.ai_sessions enable row level security;

drop policy if exists ai_sessions_own on public.ai_sessions;
create policy ai_sessions_own on public.ai_sessions for all to authenticated
  using (user_id = auth.uid() and public.ai_ok())
  with check (user_id = auth.uid() and public.ai_ok() and (store_id is null or public.can_use_store(store_id)));
grant select, insert, update, delete on public.ai_sessions to authenticated;

-- Audit: append-only. user_id and email are filled in by the database so they cannot be faked.
create table if not exists public.ai_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid not null default auth.uid(),
  email      text not null default public.jwt_email(),
  store_id   uuid references public.stores (id) on delete set null,
  trace_id   text not null default '',
  session_id uuid,
  agent      text not null default '',
  tool       text not null default '',
  outcome    text not null check (outcome in ('ok', 'denied', 'blocked', 'error')),
  row_count  int,
  tokens_in  int,
  tokens_out int,
  cost_usd   numeric,
  detail     jsonb not null default '{}'::jsonb check (pg_column_size(detail) <= 8000)
);
create index if not exists ai_audit_at_idx on public.ai_audit (at desc);
create index if not exists ai_audit_user_idx on public.ai_audit (user_id, at desc);
alter table public.ai_audit enable row level security;

drop policy if exists ai_audit_insert on public.ai_audit;
create policy ai_audit_insert on public.ai_audit for insert to authenticated
  with check (user_id = auth.uid() and email = public.jwt_email() and (store_id is null or public.can_use_store(store_id)));
drop policy if exists ai_audit_select on public.ai_audit;
create policy ai_audit_select on public.ai_audit for select to authenticated using (public.is_admin());
grant select, insert on public.ai_audit to authenticated;
-- No update or delete rule and no grant: the log cannot be edited or removed from the app.

-- What the caps need, without letting anyone read other people's audit rows: only sums come back. Tokens used by this person today, by this
-- store this month, and by everyone this month.
create or replace function public.ai_usage(p_store uuid)
returns table (user_day bigint, store_month bigint, global_month bigint)
language sql stable security definer set search_path = public as $$
  select
    coalesce(sum(coalesce(a.tokens_in, 0) + coalesce(a.tokens_out, 0)) filter (where a.user_id = auth.uid() and a.at >= date_trunc('day', now())), 0)::bigint,
    coalesce(sum(coalesce(a.tokens_in, 0) + coalesce(a.tokens_out, 0)) filter (where a.store_id = p_store and a.at >= date_trunc('month', now())), 0)::bigint,
    coalesce(sum(coalesce(a.tokens_in, 0) + coalesce(a.tokens_out, 0)) filter (where a.at >= date_trunc('month', now())), 0)::bigint
  from public.ai_audit a
  where public.ai_ok()
$$;

-- The names of the stores this person may NOT see, so the output check can refuse an answer that mentions one. Names only.
create or replace function public.ai_other_store_names()
returns setof text
language sql stable security definer set search_path = public as $$
  select st.name from public.stores st
   where public.ai_ok() and not public.is_admin() and st.id not in (select public.my_store_ids())
$$;

revoke execute on function public.ai_usage(uuid), public.ai_other_store_names() from public, anon;
grant execute on function public.ai_usage(uuid), public.ai_other_store_names() to authenticated, service_role;
