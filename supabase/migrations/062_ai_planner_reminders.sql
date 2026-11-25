-- The Planner agent: "what should I do today" and reminders. Additive and safe to re-run.
--
-- Reminders are IN THE APP ONLY (no email, no text message): they appear in Alex and in the notification bell once they are due. Alex never saves
-- one on its own: it prepares a draft (words and a date it worked out in code), the person checks it and taps Save, and the browser saves it as them.
-- Each reminder belongs to one person; nobody else can read, change or delete it, admins included.

-- The agent names the database accepts: planner (this) and labels (migration 063) join the others.
alter table public.ai_agents drop constraint if exists ai_agents_agent_check;
alter table public.ai_agents add constraint ai_agents_agent_check check (agent in ('sales', 'orders', 'ops', 'quotes', 'analytics', 'space', 'planner', 'labels'));

create table if not exists public.ai_reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid(),
  store_id   uuid references public.stores (id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 200),
  due_at     timestamptz not null,
  done_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ai_reminders_open_idx on public.ai_reminders (user_id, due_at) where done_at is null;
alter table public.ai_reminders enable row level security;

drop policy if exists ai_reminders_own on public.ai_reminders;
create policy ai_reminders_own on public.ai_reminders for all to authenticated
  using (user_id = auth.uid() and public.ai_ok())
  with check (user_id = auth.uid() and public.ai_ok() and (store_id is null or public.can_use_store(store_id)));
revoke all on public.ai_reminders from anon, public;
grant select, insert, update, delete on public.ai_reminders to authenticated;
grant all on public.ai_reminders to service_role;

-- Limits: at most 100 open reminders per person, due within a year, words on one line. Only "done" and "due" (to snooze) may change afterwards.
create or replace function public.ai_reminders_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.done_at is null and (select count(*) from public.ai_reminders where user_id = new.user_id and done_at is null) >= 100 then
      raise exception 'You already have 100 open reminders. Mark some as done first.';
    end if;
    if new.due_at > now() + interval '367 days' then raise exception 'A reminder can be at most a year ahead.'; end if;
    new.text := btrim(regexp_replace(new.text, '[[:space:]]+', ' ', 'g'));
    if new.text = '' then raise exception 'A reminder needs some words.'; end if;
  else
    if new.user_id <> old.user_id or new.store_id is distinct from old.store_id or new.text <> old.text or new.created_at <> old.created_at then
      raise exception 'Only the due time and done can be changed on a reminder.';
    end if;
    if new.due_at > now() + interval '367 days' then raise exception 'A reminder can be at most a year ahead.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists ai_reminders_guard on public.ai_reminders;
create trigger ai_reminders_guard before insert or update on public.ai_reminders for each row execute function public.ai_reminders_guard();

-- Retention: done reminders are removed after 30 days, and open ones that are long past due after the usual 90 (ai_prune also removes chats, traces and the rest).
create or replace function public.ai_prune(p_days int default 90) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t int; j int; f int; c int; r int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  with d as (delete from public.ai_traces where at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into t from d;
  with d as (delete from public.ai_judgments where created_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into j from d;
  with d as (delete from public.ai_audit where at < now() - make_interval(days => greatest(p_days, 7) * 2) returning 1) select count(*) into f from d;
  with d as (delete from public.ai_sessions where updated_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into c from d;
  with d as (delete from public.ai_reminders where done_at < now() - interval '30 days' or due_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into r from d;
  return jsonb_build_object('traces', t, 'judgments', j, 'audit', f, 'chats', c, 'reminders', r);
end $$;
revoke execute on function public.ai_prune(int) from public, anon;
grant execute on function public.ai_prune(int) to authenticated, service_role;

-- The Planner arrives as a DRAFT, like every new agent (see migration 061): an admin publishes it after a passing evaluation run.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('planner', 1, 'draft', '{store,manager,admin}', '{daily_brief,my_reminders,draft_reminder}', 'chat-primary', '1.0.0')
on conflict (agent, version) do nothing;
