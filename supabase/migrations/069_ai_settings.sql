-- Settings an admin can change without a release. For now one: the short style note for how Alex sounds (key 'tone', at most 300 characters).
-- It only shapes the wording of model-written answers; it sits below the fixed rules and cannot change them (see _shared/ai/tone.ts, which also checks it on every read).
-- Anyone the assistant is switched on for may read it (the assistant reads it as that person); only an admin may change it.
create table if not exists public.ai_settings (
  key        text primary key check (key in ('tone')),
  value      text not null default '' check (char_length(value) <= 300),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.ai_settings enable row level security;
revoke all on public.ai_settings from anon;
grant select, insert, update on public.ai_settings to authenticated;
drop policy if exists ai_settings_read on public.ai_settings;
create policy ai_settings_read on public.ai_settings for select to authenticated using (public.ai_ok() or public.is_admin());
drop policy if exists ai_settings_write on public.ai_settings;
create policy ai_settings_write on public.ai_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
insert into public.ai_settings (key, value) values ('tone', '') on conflict (key) do nothing;
