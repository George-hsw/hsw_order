-- AI quality loop: judge results, thumbs feedback, a small job queue, and a health summary for alerts. Additive only.
--
-- ai_judgments: the judge model's verdict on a sampled answer (grounded or not, and why). Admin reads.
-- ai_feedback: thumbs up or down from the person who asked. A thumbs-down carries the question and answer the person chose to send for
--   review; those become new golden questions. The person reads their own rows, an admin reads all.
-- ai_jobs: background work (judging, embedding a large document) so the answer never waits for it. Callers may only queue their own judge
--   job; only an admin (or the service role) claims and finishes jobs.
-- ai_health(): counts only, for the alert rules. Admin or the scheduled worker (service role) only.

create table if not exists public.ai_judgments (
  id           bigint generated always as identity primary key,
  trace_id     text not null,
  agent        text not null default '',
  grounded     boolean not null,
  reason       text not null default '' check (char_length(reason) <= 500),
  judge_model  text not null default '',
  judged_model text not null default '',
  created_at   timestamptz not null default now()
);
create table if not exists public.ai_feedback (
  id         bigint generated always as identity primary key,
  trace_id   text not null,
  user_id    uuid not null default auth.uid(),
  rating     smallint not null check (rating in (-1, 1)),
  question   text check (char_length(question) <= 500),
  answer     text check (char_length(answer) <= 2000),
  note       text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (trace_id, user_id)
);
create table if not exists public.ai_jobs (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('judge', 'embed_doc', 'eval_run')),
  payload     jsonb not null default '{}' check (pg_column_size(payload) <= 20000),
  user_id     uuid default auth.uid(),
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts    int not null default 0,
  run_after   timestamptz not null default now(),
  locked_at   timestamptz,
  last_error  text,
  created_at  timestamptz not null default now()
);
create index if not exists ai_jobs_ready on public.ai_jobs (kind, run_after) where status = 'queued';

alter table public.ai_judgments enable row level security;
alter table public.ai_feedback enable row level security;
alter table public.ai_jobs enable row level security;

grant select, insert on public.ai_judgments to authenticated;
grant select, insert on public.ai_feedback to authenticated;
grant select, insert on public.ai_jobs to authenticated;

create policy ai_judgments_admin_read on public.ai_judgments for select to authenticated using (public.is_admin());
create policy ai_judgments_insert on public.ai_judgments for insert to authenticated with check (public.ai_ok());
create policy ai_feedback_own_read on public.ai_feedback for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy ai_feedback_insert on public.ai_feedback for insert to authenticated with check (public.ai_ok() and user_id = auth.uid());
create policy ai_jobs_admin_read on public.ai_jobs for select to authenticated using (public.is_admin());
create policy ai_jobs_insert_own_judge on public.ai_jobs for insert to authenticated
  with check (public.ai_ok() and kind = 'judge' and user_id = auth.uid() and status = 'queued');

-- Take the next ready job of the given kinds. skip locked lets several workers run without fighting. Admin or service role only.
create or replace function public.ai_claim_job(p_kinds text[]) returns setof public.ai_jobs
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  return query update public.ai_jobs j set status = 'running', locked_at = now(), attempts = j.attempts + 1
    where j.id = (select id from public.ai_jobs where status = 'queued' and kind = any(p_kinds) and run_after <= now() order by id for update skip locked limit 1)
    returning j.*;
end $$;

-- Finish a job. A failure retries up to 3 times with a growing delay, then stays failed. The payload is cleared when done (it can hold answer text).
create or replace function public.ai_finish_job(p_id bigint, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  select attempts into a from public.ai_jobs where id = p_id;
  if p_ok then update public.ai_jobs set status = 'done', payload = '{}', locked_at = null, last_error = null where id = p_id;
  elsif a >= 3 then update public.ai_jobs set status = 'failed', locked_at = null, last_error = left(p_error, 300) where id = p_id;
  else update public.ai_jobs set status = 'queued', locked_at = null, last_error = left(p_error, 300), run_after = now() + (a * interval '2 minutes') where id = p_id;
  end if;
end $$;
revoke execute on function public.ai_claim_job(text[]), public.ai_finish_job(bigint, boolean, text) from public, anon;
grant execute on function public.ai_claim_job(text[]), public.ai_finish_job(bigint, boolean, text) to authenticated, service_role;

-- A running job that was never finished (a crashed worker) goes back in the queue after 10 minutes.
create or replace function public.ai_requeue_stuck() returns int
language sql security definer set search_path = public as $$
  with r as (update public.ai_jobs set status = 'queued', locked_at = null where status = 'running' and locked_at < now() - interval '10 minutes'
             and (public.is_admin() or auth.role() = 'service_role') returning 1)
  select count(*)::int from r
$$;
revoke execute on function public.ai_requeue_stuck() from public, anon;
grant execute on function public.ai_requeue_stuck() to authenticated, service_role;

-- Counts for the alert rules. No text, no people.
create or replace function public.ai_health(p_hours int default 24) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(hours => greatest(p_hours, 1)); out jsonb;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  select jsonb_build_object(
    'hours', p_hours,
    'requests',  (select count(*) from ai_audit where at >= since and tool = ''),
    'blocked',   (select count(*) from ai_audit where at >= since and outcome = 'blocked'),
    'denied',    (select count(*) from ai_audit where at >= since and outcome = 'denied'),
    'errors',    (select count(*) from ai_audit where at >= since and outcome = 'error'),
    'models',    coalesce((select jsonb_object_agg(m, c) from (select coalesce(detail->>'model', '') m, count(*) c from ai_audit where at >= since and tool = '' group by 1) t), '{}'),
    'judged',    (select count(*) from ai_judgments where created_at >= since),
    'ungrounded',(select count(*) from ai_judgments where created_at >= since and not grounded),
    'thumbs_down',(select count(*) from ai_feedback where created_at >= since and rating = -1),
    'jobs_failed',(select count(*) from ai_jobs where status = 'failed'),
    'jobs_waiting',(select count(*) from ai_jobs where status = 'queued'),
    'oldest_ok_sync', (select max(finished_at) from sync_runs where ok),
    'tokens_month', coalesce((select sum(coalesce(tokens_in,0) + coalesce(tokens_out,0)) from ai_audit where at >= date_trunc('month', now())), 0)
  ) into out;
  return out;
end $$;
revoke execute on function public.ai_health(int) from public, anon;
grant execute on function public.ai_health(int) to authenticated, service_role;
