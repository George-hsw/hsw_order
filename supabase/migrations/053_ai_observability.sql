-- Observability: one trace per request and its timed steps, and a dashboard query. Admin reads; each person writes only their own.
-- A trace keeps the question text (already screened for personal details by the input guard) and counts and timings. It never keeps tool rows
-- or answers. ai_prune() removes traces older than a set number of days (default 90).

create table if not exists public.ai_traces (
  trace_id    text primary key,
  at          timestamptz not null default now(),
  user_id     uuid not null default auth.uid(),
  store_id    uuid references public.stores (id) on delete set null,
  agent       text not null default '',
  route_by    text not null default '',
  plan_by     text not null default '',
  path        text not null default '',
  outcome     text not null check (outcome in ('ok', 'blocked', 'denied', 'error', 'degraded')),
  latency_ms  int not null default 0,
  tokens_in   int not null default 0,
  tokens_out  int not null default 0,
  cost_usd    numeric not null default 0,
  model       text not null default '',
  fell_back   boolean not null default false,
  degraded    boolean not null default false,
  cached      boolean not null default false,
  confidence  numeric check (confidence is null or confidence between 0 and 1),
  level       text not null default '',
  guard_layer text not null default '',
  question    text not null default '' check (char_length(question) <= 500)
);
create index if not exists ai_traces_at on public.ai_traces (at desc);
create index if not exists ai_traces_agent_at on public.ai_traces (agent, at desc);

create table if not exists public.ai_spans (
  id          bigint generated always as identity primary key,
  trace_id    text not null references public.ai_traces (trace_id) on delete cascade,
  seq         int not null,
  name        text not null check (name in ('route', 'plan', 'tool', 'model', 'guard', 'cache')),
  started_ms  int not null default 0,
  duration_ms int not null default 0,
  status      text not null default 'ok' check (status in ('ok', 'error', 'blocked')),
  attrs       jsonb not null default '{}' check (pg_column_size(attrs) <= 2000),
  unique (trace_id, seq)
);

alter table public.ai_traces enable row level security;
alter table public.ai_spans enable row level security;
grant select, insert on public.ai_traces, public.ai_spans to authenticated;
grant usage on sequence public.ai_spans_id_seq to authenticated;

create policy ai_traces_insert on public.ai_traces for insert to authenticated
  with check (public.ai_ok() and user_id = auth.uid() and (store_id is null or public.can_use_store(store_id)));
create policy ai_traces_admin_read on public.ai_traces for select to authenticated using (public.is_admin());
-- Is this trace the caller's own? A person cannot read ai_traces, so the check runs as the function owner (it returns only yes or no).
create or replace function public.ai_own_trace(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ai_ok() and exists (select 1 from public.ai_traces t where t.trace_id = p_id and t.user_id = auth.uid())
$$;
revoke execute on function public.ai_own_trace(text) from public, anon;
grant execute on function public.ai_own_trace(text) to authenticated;
create policy ai_spans_insert on public.ai_spans for insert to authenticated with check (public.ai_own_trace(trace_id));
create policy ai_spans_admin_read on public.ai_spans for select to authenticated using (public.is_admin());

create or replace function public.ai_prune(p_days int default 90) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t int; j int; f int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  with d as (delete from public.ai_traces where at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into t from d;
  with d as (delete from public.ai_judgments where created_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into j from d;
  with d as (delete from public.ai_audit where at < now() - make_interval(days => greatest(p_days, 7) * 2) returning 1) select count(*) into f from d;
  return jsonb_build_object('traces', t, 'judgments', j, 'audit', f);
end $$;
-- ai_audit is append-only for everyone else; this delete runs as the function owner and only for rows past twice the trace retention.

-- Numbers for the AI quality screen. Counts and percentiles only.
create or replace function public.ai_dashboard(p_hours int default 24) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(hours => greatest(p_hours, 1)); out jsonb;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  select jsonb_build_object(
    'hours', p_hours,
    'requests', (select count(*) from ai_traces where at >= since),
    'outcomes', coalesce((select jsonb_object_agg(outcome, c) from (select outcome, count(*) c from ai_traces where at >= since group by 1) x), '{}'),
    'by_agent', coalesce((select jsonb_agg(row_to_json(x)) from (
        select agent, count(*) as requests,
               round(percentile_cont(0.5) within group (order by latency_ms)) as p50_ms,
               round(percentile_cont(0.95) within group (order by latency_ms)) as p95_ms,
               count(*) filter (where outcome in ('blocked', 'error', 'degraded')) as problems,
               round(avg(confidence)::numeric, 2) as avg_confidence
        from ai_traces where at >= since and agent <> '' group by agent order by count(*) desc) x), '[]'),
    'paths', coalesce((select jsonb_object_agg(path, c) from (select path, count(*) c from ai_traces where at >= since and path <> '' group by 1) x), '{}'),
    'confidence', coalesce((select jsonb_object_agg(level, c) from (select level, count(*) c from ai_traces where at >= since and level <> '' group by 1) x), '{}'),
    'guard_layers', coalesce((select jsonb_object_agg(guard_layer, c) from (select guard_layer, count(*) c from ai_traces where at >= since and guard_layer <> '' group by 1) x), '{}'),
    'latency', (select jsonb_build_object('p50', round(percentile_cont(0.5) within group (order by latency_ms)), 'p95', round(percentile_cont(0.95) within group (order by latency_ms)), 'p99', round(percentile_cont(0.99) within group (order by latency_ms))) from ai_traces where at >= since),
    'fallbacks', (select count(*) from ai_traces where at >= since and fell_back),
    'cache_hits', (select count(*) from ai_traces where at >= since and cached),
    'tokens', (select coalesce(sum(tokens_in + tokens_out), 0) from ai_traces where at >= since),
    'cost_usd', (select coalesce(round(sum(cost_usd), 4), 0) from ai_traces where at >= since),
    'judged', (select count(*) from ai_judgments where created_at >= since),
    'ungrounded', (select count(*) from ai_judgments where created_at >= since and not grounded),
    'thumbs_up', (select count(*) from ai_feedback where created_at >= since and rating = 1),
    'thumbs_down', (select count(*) from ai_feedback where created_at >= since and rating = -1),
    'hourly', coalesce((select jsonb_agg(row_to_json(x) order by x.hour) from (
        select date_trunc('hour', at) as hour, count(*) as requests, count(*) filter (where outcome <> 'ok') as problems,
               round(percentile_cont(0.95) within group (order by latency_ms)) as p95_ms
        from ai_traces where at >= since group by 1) x), '[]')
  ) into out;
  return out;
end $$;

revoke execute on function public.ai_prune(int), public.ai_dashboard(int) from public, anon;
grant execute on function public.ai_prune(int), public.ai_dashboard(int) to authenticated, service_role;
