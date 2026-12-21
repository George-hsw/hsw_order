-- The oldest Android app the database works with (138): anyone may ask, signed in or not, and a store login before two-step. Rolls back.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values ('5b000000-0000-0000-0000-000000000009', 'store9@staff.test');
insert into public.app_users (user_id, email, full_name, is_store_account) values ('5b000000-0000-0000-0000-000000000009', 'store9@staff.test', 'Store Nine', true);
update public.auth_settings set value = 'on' where key = 'mfa_mode';
do $$
declare n int;
begin
  execute 'set local role anon';
  select public.app_min_version() into n;
  execute 'reset role';
  if n <> 0 then raise exception 'FAILED: every version is let in to start with'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', '5b000000-0000-0000-0000-000000000009', 'email', 'store9@staff.test', 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.path', '/rpc/app_min_version', true);
  perform public.staff_request_gate(); -- refuses by raising
  perform set_config('request.path', '/rpc/staff_unlock', true);
  begin
    perform public.staff_request_gate();
    raise exception 'FAILED: the gate no longer holds a store login before two-step';
  exception when sqlstate 'HSW06' then null;
  end;
  execute 'set local role authenticated';
  perform public.app_min_version();
  execute 'reset role';
  raise notice 'APP VERSION CHECKS PASSED';
end $$;
rollback;
