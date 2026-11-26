-- The hash of a temporary password is only for the database itself: it tells whether the person has really chosen a new password (migration 038).
-- It lived in app_users, which people who share a store may read, so a colleague could fetch it through the API while a reset was pending and try to guess it offline.
-- It moves to its own table that nobody who signs in can read or change, admin included: only the two functions below (and the server) touch it.
-- Nothing changes on screen; a reset that is pending while this runs carries over.

create table if not exists public.temp_passwords (
  user_id uuid primary key references public.app_users (user_id) on delete cascade,
  hash    text not null,
  set_at  timestamptz not null default now()
);
alter table public.temp_passwords enable row level security; -- and no policy: no row is visible to anyone through the API
revoke all on public.temp_passwords from public, anon, authenticated;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_users' and column_name = 'temp_password_hash') then
    insert into public.temp_passwords (user_id, hash)
      select user_id, temp_password_hash from public.app_users where temp_password_hash is not null
      on conflict (user_id) do nothing;
  end if;
end $$;

-- Server only: marks a login as holding a temporary password, remembering which one.
create or replace function public.set_temp_password(p_user uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare h text;
begin
  select encrypted_password into h from auth.users where id = p_user;
  if h is null then raise exception 'No such login'; end if;
  update public.app_users set must_change_password = true, password_set_at = now() where user_id = p_user;
  if not found then raise exception 'No such person'; end if;
  insert into public.temp_passwords (user_id, hash, set_at) values (p_user, h, now()) on conflict (user_id) do update set hash = excluded.hash, set_at = excluded.set_at;
end $$;
revoke execute on function public.set_temp_password(uuid) from public, anon, authenticated;
grant execute on function public.set_temp_password(uuid) to service_role;

-- The person, right after saving a new password. True only if the password is no longer the temporary one.
create or replace function public.password_changed()
returns boolean
language plpgsql security definer set search_path = public as $$
declare old_hash text;
begin
  select t.hash into old_hash from public.temp_passwords t join public.app_users u on u.user_id = t.user_id where t.user_id = auth.uid() and u.must_change_password;
  if old_hash is null then return false; end if;
  if (select a.encrypted_password from auth.users a where a.id = auth.uid()) is not distinct from old_hash then return false; end if;
  update public.app_users set must_change_password = false, password_set_at = now() where user_id = auth.uid();
  delete from public.temp_passwords where user_id = auth.uid();
  return true;
end $$;
revoke execute on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated, service_role;

alter table public.app_users drop column if exists temp_password_hash;
