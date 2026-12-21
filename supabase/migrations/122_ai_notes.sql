-- What a person asks George to keep in mind across chats, in their own words ("remember that my main supplier is ANAS001"). Beside ai_memory
-- (087), which holds two fixed choices. A note helps George understand what is meant; it is never a source of a figure, and every answer is
-- still checked against the data. Each person reads, adds and removes only their own notes; nobody else can, admins included. At most 20
-- notes of 200 characters each: the app checks a note before saving it (no contact details, links or another store), the database the size.
-- Safe to re-run.
create table if not exists public.ai_notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text       text not null check (char_length(text) between 3 and 200 and text !~ '[<>]'),
  created_at timestamptz not null default now(),
  unique (user_id, text)
);
create index if not exists ai_notes_user_idx on public.ai_notes (user_id, created_at);
alter table public.ai_notes enable row level security;
revoke all on public.ai_notes from public, anon;
grant select, insert, delete on public.ai_notes to authenticated;
drop policy if exists ai_notes_own on public.ai_notes;
create policy ai_notes_own on public.ai_notes for all to authenticated
  using (user_id = auth.uid() and public.ai_ok())
  with check (user_id = auth.uid() and public.ai_ok());

create or replace function public.ai_notes_cap() returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.ai_notes where user_id = new.user_id) >= 20 then raise exception 'At most 20 notes'; end if;
  return new;
end $$;
drop trigger if exists ai_notes_cap on public.ai_notes;
create trigger ai_notes_cap before insert on public.ai_notes for each row execute function public.ai_notes_cap();
