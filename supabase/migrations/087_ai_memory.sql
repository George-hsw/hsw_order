-- What a person has asked George to remember: how to group their sales reports and the period they cover. Choices only, from a fixed list,
-- never figures or free text. Each person reads, changes and removes only their own rows; nobody else can, admins included.
create table if not exists public.ai_memory (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key        text not null check (key in ('report_by', 'period')),
  value      text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key),
  check ((key = 'report_by' and value in ('store', 'vendor', 'category', 'division', 'status', 'item'))
      or (key = 'period' and value ~ '^(month|last_month|weeks:([2-9]|1[0-3]))$'))
);
alter table public.ai_memory enable row level security;
revoke all on public.ai_memory from public, anon;
grant select, insert, update, delete on public.ai_memory to authenticated;
drop policy if exists ai_memory_own on public.ai_memory;
create policy ai_memory_own on public.ai_memory for all to authenticated
  using (user_id = auth.uid() and public.ai_ok())
  with check (user_id = auth.uid() and public.ai_ok());
