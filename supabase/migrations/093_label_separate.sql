-- Labels: the store's "Separate by label type" switch, shared by every device and kept up to date live. When it is on, each label type
-- keeps its own list (label_queue.category, 091). A store with no row has it off. Anyone in the store (and the admin) can read and
-- change it, as with the labels waiting (078). Safe to re-run.

create table if not exists public.label_prefs (
  store_id   uuid primary key references public.stores(id) on delete cascade,
  separate   boolean not null default false,
  updated_by text not null default coalesce(public.jwt_email(), ''),
  updated_at timestamptz not null default now()
);
alter table public.label_prefs enable row level security;

drop policy if exists label_prefs_all on public.label_prefs;
create policy label_prefs_all on public.label_prefs for all
  using (store_id in (select public.my_store_ids()) or (select public.is_admin()))
  with check (store_id in (select public.my_store_ids()) or (select public.is_admin()));

alter table public.label_prefs replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.label_prefs; exception when duplicate_object then null; end;
  end if;
end $$;

grant select, insert, update on public.label_prefs to authenticated;
grant all on public.label_prefs to service_role;
