-- The oldest Android app (its versionCode) that still works with this database. An older one shows "Update needed" and nothing else.
-- 0 lets every version in. A migration that breaks old versions of the app raises the number itself, in the same file:
--   create or replace function public.app_min_version() returns integer language sql immutable set search_path = public as $$ select 16 $$;
-- Never raise it above the version staff can already get from Google Play, or nobody can use the app. To undo, set it back.
create or replace function public.app_min_version() returns integer
language sql immutable set search_path = public as $$ select 0 $$;

-- It gives away nothing, and the app asks before anyone signs in.
revoke execute on function public.app_min_version() from public;
grant execute on function public.app_min_version() to anon, authenticated, service_role;

-- A store login may ask it before two-step and while the device is locked. The rest of the list is as in 100.
create or replace function public.staff_signin_rpcs() returns text[]
language sql immutable set search_path = public as $$
  select array['mfa_needed', 'mfa_policy', 'password_changed', 'ai_ok', 'staff_lock', 'staff_session_touch', 'unregister_push_device', 'app_min_version']
$$;
