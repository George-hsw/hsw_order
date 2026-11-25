-- Two-step sign-in (an authenticator app code) for the people who see everything: admins, operations and area managers.
-- Nothing changes until the owner turns it on: the setting starts at 'off', and every check below then behaves exactly as before.
--
--   off     no change
--   on      admins, operations and area managers need a second step; anyone (including the owner) who has set one up must use it. The owner is exempt only while they have not set one up.
--   strict  the owner needs it too
--
-- How it bites: Supabase marks every sign-in token aal1 (password only) or aal2 (password plus the app code). The rights that make someone an admin, operations or an area
-- manager are only granted on an aal2 token while the setting is on. A person who has not yet set it up keeps their ordinary store rights, so nobody is locked out of the
-- app: they are asked to set it up, and the powerful rights return as soon as they have.

create table if not exists public.auth_settings (
  key        text primary key check (key in ('mfa_mode')),
  value      text not null check (value in ('off', 'on', 'strict')),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.auth_settings enable row level security;
revoke all on public.auth_settings from anon, authenticated; -- read and changed only through the functions below
insert into public.auth_settings (key, value) values ('mfa_mode', 'off') on conflict (key) do nothing;

create or replace function public.mfa_mode() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.auth_settings where key = 'mfa_mode'), 'off')
$$;

create or replace function public.mfa_aal2() returns boolean language sql stable set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

create or replace function public.mfa_enrolled(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified')
$$;
revoke all on function public.mfa_enrolled(uuid) from public, anon, authenticated; -- internal: used inside the other checks only

-- May the powerful rights be used on this token? (For everyone except the owner.)
create or replace function public.mfa_pass() returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_mode() = 'off' or public.mfa_aal2()
$$;

-- The owner: exempt in 'on' only while no second step is set up; in 'strict' always needs it.
create or replace function public.mfa_pass_owner() returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_mode() = 'off' or public.mfa_aal2() or (public.mfa_mode() = 'on' and not public.mfa_enrolled(auth.uid()))
$$;

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select (public.jwt_email() = 'george.mridun@hsw.com.au' and public.mfa_pass_owner())
      or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_admin and u.active and not u.must_change_password and public.mfa_pass())
$$;

create or replace function public.is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select public.jwt_email() = 'george.mridun@hsw.com.au' and public.mfa_pass_owner()
$$;

create or replace function public.is_operations() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_operations and u.active and not u.must_change_password and public.mfa_pass())
$$;

create or replace function public.is_area_manager() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.sees_all_sales and u.active and not u.must_change_password and public.mfa_pass())
$$;

-- What the app should ask this person for right now: 'none', 'enrol' (set up the app code) or 'challenge' (type the code).
create or replace function public.mfa_needed() returns text language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null or public.mfa_mode() = 'off' or public.mfa_aal2() then 'none'
    when public.mfa_enrolled(auth.uid()) then 'challenge'
    when exists (select 1 from public.app_users u where u.user_id = auth.uid() and (u.is_admin or u.is_operations or u.sees_all_sales) and u.active and not u.must_change_password)
      or (public.jwt_email() = 'george.mridun@hsw.com.au' and public.mfa_mode() = 'strict') then 'enrol'
    else 'none' end
$$;

create or replace function public.mfa_policy() returns text language sql stable security definer set search_path = public as $$ select public.mfa_mode() $$;

-- The owner changes the setting. Turning it on needs the owner to have passed the second step themselves in this very session, so they cannot lock themselves out.
create or replace function public.set_mfa_mode(p_mode text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_mode not in ('off', 'on', 'strict') then raise exception 'Mode must be off, on or strict'; end if;
  if public.jwt_email() <> 'george.mridun@hsw.com.au' then return false; end if;
  if p_mode <> 'off' and not (public.mfa_aal2() and public.mfa_enrolled(auth.uid())) then return false; end if;
  update public.auth_settings set value = p_mode, updated_by = auth.uid(), updated_at = now() where key = 'mfa_mode';
  return true;
end $$;

-- Who has set it up: the owner and the admins see this before turning it on.
create or replace function public.mfa_overview() returns table (email text, role text, enrolled boolean) language sql stable security definer set search_path = public as $$
  select u.email, case when u.is_admin then 'Admin' when u.is_operations then 'Operations' else 'Area manager' end, public.mfa_enrolled(u.user_id)
    from public.app_users u
   where (u.is_admin or u.is_operations or u.sees_all_sales) and u.active and (public.is_admin() or public.jwt_email() = 'george.mridun@hsw.com.au')
   order by 2, 1
$$;

revoke all on function public.mfa_mode(), public.mfa_pass(), public.mfa_pass_owner(), public.mfa_needed(), public.mfa_policy(), public.set_mfa_mode(text), public.mfa_overview() from public, anon;
grant execute on function public.mfa_mode(), public.mfa_aal2(), public.mfa_pass(), public.mfa_pass_owner(), public.mfa_needed(), public.mfa_policy(), public.set_mfa_mode(text), public.mfa_overview() to authenticated;
