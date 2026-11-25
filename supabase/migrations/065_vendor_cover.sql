-- Weeks of cover to aim for, per vendor. Set by head office to match a vendor's lead time. When a vendor has a value it is the target for that vendor's
-- items on the Order screen and in the assistant's item outlook; a vendor with no row falls back to the store's own target (store_prefs, default 4).
-- Everyone signed in can read it (the Order screen needs it); only an admin or an operations person can change it.
create table if not exists public.vendor_cover (
  vendor_no   text primary key check (length(vendor_no) between 1 and 40),
  cover_weeks integer not null check (cover_weeks between 1 and 26),
  updated_by  text not null default '',
  updated_at  timestamptz not null default now()
);
alter table public.vendor_cover enable row level security;
revoke all on public.vendor_cover from anon;
grant select on public.vendor_cover to authenticated;
grant insert, update, delete on public.vendor_cover to authenticated;
drop policy if exists vendor_cover_select on public.vendor_cover;
create policy vendor_cover_select on public.vendor_cover for select to authenticated using (true);
drop policy if exists vendor_cover_write on public.vendor_cover;
create policy vendor_cover_write on public.vendor_cover for all to authenticated
  using (public.is_admin() or public.is_operations()) with check (public.is_admin() or public.is_operations());
