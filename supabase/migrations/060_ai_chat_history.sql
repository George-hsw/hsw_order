-- Stored chats and the short follow-up memory. Additive and safe to re-run.
--
-- A chat is one row of ai_sessions (migration 045): one person, one store, a list of turns. Only the owner can read, change or delete it (the
-- existing policy), and nobody else can, admins included. The server reads a chat's earlier questions itself to understand a follow-up; the
-- browser never sends history, so a person cannot plant fake earlier turns.
--
-- A turn: { q, a, agent, level, held, photo, sources[], at }. Questions are the ones that passed the input check (a refused question, which may
-- hold personal details, is never stored). Answers are the checked text. Data rows are not stored.

alter table public.ai_sessions add column if not exists title text not null default '' check (char_length(title) <= 80);

-- Adds one turn to a chat, or starts a new chat when there is none (or it is not theirs, or it belongs to another store). Row Level Security applies:
-- this runs as the caller. The oldest turns are dropped to stay under the size limit; only the most recent 50 chats per person are kept.
create or replace function public.ai_session_append(p_id uuid, p_store uuid, p_title text, p_turn jsonb) returns uuid
language plpgsql set search_path = public as $$
declare sid uuid; t jsonb;
begin
  if not public.ai_ok() then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_turn) <> 'object' or octet_length(p_turn::text) > 9000 then raise exception 'bad turn'; end if;
  select id, turns into sid, t from public.ai_sessions
   where id = p_id and user_id = auth.uid() and store_id is not distinct from p_store for update;
  if sid is null then
    insert into public.ai_sessions (store_id, title, turns) values (p_store, left(coalesce(p_title, ''), 80), jsonb_build_array(p_turn)) returning id into sid;
    delete from public.ai_sessions where user_id = auth.uid() and id not in
      (select id from public.ai_sessions where user_id = auth.uid() order by updated_at desc limit 50);
    return sid;
  end if;
  t := t || jsonb_build_array(p_turn);
  while octet_length(t::text) > 16000 and jsonb_array_length(t) > 1 loop t := t - 0; end loop;
  update public.ai_sessions set turns = t, updated_at = now() where id = sid;
  return sid;
end $$;
revoke execute on function public.ai_session_append(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.ai_session_append(uuid, uuid, text, jsonb) to authenticated;

-- Retention: chats are removed after the same number of days as traces (90 by default).
create or replace function public.ai_prune(p_days int default 90) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t int; j int; f int; c int;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'not allowed'; end if;
  with d as (delete from public.ai_traces where at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into t from d;
  with d as (delete from public.ai_judgments where created_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into j from d;
  with d as (delete from public.ai_audit where at < now() - make_interval(days => greatest(p_days, 7) * 2) returning 1) select count(*) into f from d;
  with d as (delete from public.ai_sessions where updated_at < now() - make_interval(days => greatest(p_days, 7)) returning 1) select count(*) into c from d;
  return jsonb_build_object('traces', t, 'judgments', j, 'audit', f, 'chats', c);
end $$;
revoke execute on function public.ai_prune(int) from public, anon;
grant execute on function public.ai_prune(int) to authenticated, service_role;
