-- Staff logins on a shared store device (the Android app), the way shared retail tills work (Square, Lightspeed, Shopify POS staff PINs).
--
--   1. The store's own login (an app_users row with is_store_account = true, e.g. "Brookvale Store") signs in once on the device with email,
--      password and two-step, as today.
--   2. A staff member then unlocks the app with their 4-digit staff ID and 6-digit passcode (staff_unlock). That returns a staff session id.
--   3. The app sends that id on every request in the header x-staff-session. The database checks it (current_staff_id) and stamps the staff
--      member on every row they write (staff_id), so each quote, payment, count and label is traced to a person.
--
-- While the caller is a store login the database itself limits it to four areas: Customer order, Labels, Stock take and Price check.
-- Everything else (Order, Orders, Stock transfers, Sales, Analytics, Stores, Admin, the assistant) is refused, and every write in the four
-- areas needs a live staff session. Three layers, so no single one is the only check:
--   a. a request gate PostgREST runs before every API call (pgrst.db_pre_request): RPCs and tables outside the four areas are refused, and
--      the four areas' RPCs need a live staff session;
--   b. a restrictive Row Level Security policy on every other table: a store login sees and changes nothing there, whatever the path;
--   c. a trigger on every table the four areas write: a store login's insert, update or delete needs a live staff session for the row's store,
--      and the trigger sets staff_id from that session (never from the request body). It fires inside SECURITY DEFINER functions too.
--
-- Personal logins (is_store_account = false, every login today) are unaffected: the gate returns at once, the restrictive policies pass, and
-- the trigger only stops a personal login from writing staff_id itself. Works with or without 099 (push), in either order; a table that is missing is skipped.
-- Passcodes are kept only as bcrypt hashes (pgcrypto, cost 10), never returned and never written to staff_events.

-- ---------- Which logins are store logins ----------
alter table public.app_users add column if not exists is_store_account boolean not null default false;
-- A store login is a plain store user: never an admin, area manager or operations person (those would widen what a device can reach).
alter table public.app_users drop constraint if exists app_users_store_account_plain;
alter table public.app_users add constraint app_users_store_account_plain
  check (not is_store_account or (not is_admin and not sees_all_sales and not is_operations));

create or replace function public.is_store_account() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_store_account)
$$;

-- ---------- Staff, their sessions, and the log ----------
create table if not exists public.store_staff (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null references public.stores(id),
  code            text not null check (code ~ '^[0-9]{4}$'),           -- the 4-digit staff ID, unique within the store (kept after deactivation)
  name            text not null check (char_length(trim(name)) between 1 and 80),
  passcode_hash   text not null,                                         -- bcrypt; never leaves the database
  active          boolean not null default true,
  failed_count    integer not null default 0,
  locked_until    timestamptz,
  passcode_set_at timestamptz not null default now(),
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (store_id, code)
);

create table if not exists public.staff_sessions (
  id           uuid primary key default gen_random_uuid(),               -- the value of the x-staff-session header
  staff_id     uuid not null references public.store_staff(id),
  store_id     uuid not null references public.stores(id),
  user_id      uuid not null references auth.users(id) on delete cascade, -- the store login it was opened under
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),                       -- idle limit: 5 minutes after this
  ends_at      timestamptz not null default now() + interval '12 hours', -- hard limit
  ended_at     timestamptz,
  end_reason   text check (end_reason in ('lock', 'expired', 'passcode_reset', 'deactivated'))
);
create index if not exists staff_sessions_staff_open on public.staff_sessions (staff_id) where ended_at is null;

create table if not exists public.staff_events (
  id       bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id),
  staff_id uuid references public.store_staff(id),                       -- null for an unlock with an unknown staff ID
  kind     text not null check (kind in ('unlock_ok', 'unlock_failed', 'locked_out', 'lock', 'passcode_reset', 'added', 'renamed',
                                         'deactivated', 'reactivated', 'row_deleted')),
  by_user  uuid default auth.uid(),
  detail   jsonb not null default '{}'::jsonb,                            -- never a passcode
  at       timestamptz not null default now()
);
create index if not exists staff_events_store_idx on public.staff_events (store_id, at desc);

alter table public.store_staff    enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.staff_events   enable row level security;
-- Staff and sessions are reached only through the functions below. The log is read directly by admins and the store's managers.
revoke all on public.store_staff, public.staff_sessions, public.staff_events from anon, authenticated;
grant select on public.staff_events to authenticated;
grant all on public.store_staff, public.staff_sessions, public.staff_events to service_role;

-- The stores whose staff the caller manages: every store for an admin, else the stores where they are a manager. Never a store login.
create or replace function public.staff_managed_store_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select st.id from public.stores st where public.is_admin()
  union
  select m.store_id from public.store_members m
    join public.app_users u on u.user_id = m.user_id
    join public.stores st on st.id = m.store_id
   where m.user_id = auth.uid() and m.role = 'manager' and u.active and not u.must_change_password and not u.is_store_account and st.active
$$;

drop policy if exists staff_events_select on public.staff_events;
create policy staff_events_select on public.staff_events for select to authenticated
  using ((select public.is_admin()) or store_id in (select public.staff_managed_store_ids()));

-- ---------- Passcode rules (the app mirrors them in src/lib/staff.ts) ----------
-- Too easy: one digit six times, or a straight run up or down (012345 ... 456789, 987654 ... 543210).
create or replace function public.staff_passcode_weak(p text) returns boolean
language sql immutable set search_path = public as $$
  select p ~ '^([0-9])\1{5}$' or strpos('0123456789', p) > 0 or strpos('9876543210', p) > 0
$$;

create or replace function public.staff_check_input(p_code text, p_name text, p_passcode text) returns void
language plpgsql immutable set search_path = public as $$
begin
  if p_code is not null and p_code !~ '^[0-9]{4}$' then
    raise exception using errcode = 'HSW04', message = 'The staff ID must be 4 digits';
  end if;
  if p_name is not null and char_length(trim(p_name)) not between 1 and 80 then
    raise exception using errcode = 'HSW04', message = 'Enter the staff member''s name (up to 80 characters)';
  end if;
  if p_passcode is not null then
    if p_passcode !~ '^[0-9]{6}$' then
      raise exception using errcode = 'HSW04', message = 'The passcode must be 6 digits';
    end if;
    if public.staff_passcode_weak(p_passcode) then
      raise exception using errcode = 'HSW04', message = 'That passcode is too easy to guess. Avoid one repeated digit and runs like 123456';
    end if;
  end if;
end $$;

-- ---------- Is a staff session live? ----------
-- Live: not ended, used within the last 5 minutes, inside its 12 hours, the staff member active, and the store login it belongs to still
-- active and still in that store with the Store permission (role 'staff'). Membership is checked for p_user directly, so the server
-- (service role, no auth.uid) can ask too.
create or replace function public.staff_live_session(p_session uuid, p_user uuid)
returns table (session_id uuid, staff_id uuid, store_id uuid, staff_name text, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.staff_id, s.store_id, st.name, s.ends_at
    from public.staff_sessions s
    join public.store_staff st on st.id = s.staff_id and st.active
   where s.id = p_session and s.user_id = p_user and s.ended_at is null
     and s.last_seen_at > now() - interval '5 minutes' and s.ends_at > now()
     and exists (select 1 from public.store_members m
                   join public.app_users u on u.user_id = m.user_id and u.active and not u.must_change_password and u.is_store_account
                   join public.stores so on so.id = m.store_id and so.active
                  where m.user_id = p_user and m.store_id = s.store_id and m.role = 'staff')
$$;

-- The caller's live staff session, from the x-staff-session request header. Reads only (API reads run in read-only transactions).
create or replace function public.staff_current()
returns table (session_id uuid, staff_id uuid, store_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare h text;
begin
  if auth.uid() is null then return; end if;
  begin
    h := nullif(current_setting('request.headers', true), '')::json ->> 'x-staff-session';
  exception when others then
    return; -- unreadable headers: no session
  end;
  if h is null or h !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return; end if;
  return query select l.session_id, l.staff_id, l.store_id from public.staff_live_session(h::uuid, auth.uid()) l;
end $$;

create or replace function public.current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select c.staff_id from public.staff_current() c
$$;

-- ---------- Unlock, lock, keep alive (the store device) ----------
-- Never raises for a wrong passcode: the failed try has to be saved, and an error would roll it back. Returns jsonb:
--   {ok:true, session_id, staff_id, name, store_id, idle_expires_at, expires_at}
--   {ok:false, error:'invalid'}            unknown staff ID or wrong passcode (the same answer, so IDs cannot be fished for)
--   {ok:false, error:'locked', locked_until}  5 wrong tries on this ID: locked for 15 minutes
--   {ok:false, error:'inactive'}           right passcode, but the staff member has been turned off
--   {ok:false, error:'too_many_attempts', retry_after}  20 failed tries on this store login in 15 minutes, across all IDs
-- Raises (nothing to save) when the caller is not a store login (HSW03), has not passed two-step while it is on (HSW06), has the manager
-- permission in this store instead of Store (HSW07), or is not in the store (42501).
create or replace function public.staff_unlock(p_store uuid, p_code text, p_passcode text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare s public.store_staff; recent int; sess public.staff_sessions;
begin
  if auth.uid() is null or not public.is_store_account() then
    raise exception using errcode = 'HSW03', message = 'Only a store login can unlock with a staff ID';
  end if;
  if not public.mfa_pass() then
    raise exception using errcode = 'HSW06', message = 'Two-step sign-in needed: enter the code from the authenticator app first';
  end if;
  if not public.can_use_store(p_store) then
    raise exception using errcode = '42501', message = 'No access to this store';
  end if;
  if exists (select 1 from public.store_members m where m.user_id = auth.uid() and m.store_id = p_store and m.role <> 'staff') then
    raise exception using errcode = 'HSW07', message = 'This store login has the manager permission here. An admin must change it to Store (staff) first';
  end if;
  if coalesce(p_code, '') !~ '^[0-9]{4}$' or coalesce(p_passcode, '') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- Rotating through IDs: cap the failures one store login can make, whatever the ID.
  select count(*) into recent from public.staff_events e
   where e.store_id = p_store and e.by_user = auth.uid() and e.kind in ('unlock_failed', 'locked_out') and e.at > now() - interval '15 minutes';
  if recent >= 20 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts', 'retry_after', now() + interval '15 minutes');
  end if;

  select * into s from public.store_staff where store_id = p_store and code = p_code for update;
  if not found then
    perform crypt(p_passcode, gen_salt('bf', 10)); -- the same work as a real check, so timing does not tell which IDs exist
    insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, null, 'unlock_failed', jsonb_build_object('code', p_code, 'reason', 'unknown_id'));
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if s.locked_until is not null and s.locked_until > now() then
    insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, s.id, 'unlock_failed', jsonb_build_object('reason', 'locked'));
    return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', s.locked_until);
  end if;

  if crypt(p_passcode, s.passcode_hash) <> s.passcode_hash then
    if s.failed_count + 1 >= 5 then
      update public.store_staff set failed_count = 0, locked_until = now() + interval '15 minutes' where id = s.id returning * into s;
      insert into public.staff_events (store_id, staff_id, kind) values (p_store, s.id, 'locked_out');
      return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', s.locked_until);
    end if;
    update public.store_staff set failed_count = failed_count + 1 where id = s.id;
    insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, s.id, 'unlock_failed', jsonb_build_object('reason', 'wrong_passcode'));
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if not s.active then
    insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, s.id, 'unlock_failed', jsonb_build_object('reason', 'inactive'));
    return jsonb_build_object('ok', false, 'error', 'inactive');
  end if;

  update public.store_staff set failed_count = 0, locked_until = null where id = s.id;
  insert into public.staff_sessions (staff_id, store_id, user_id) values (s.id, p_store, auth.uid()) returning * into sess;
  insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, s.id, 'unlock_ok', jsonb_build_object('session', sess.id));
  return jsonb_build_object('ok', true, 'session_id', sess.id, 'staff_id', s.id, 'name', s.name, 'store_id', p_store,
                            'idle_expires_at', least(sess.last_seen_at + interval '5 minutes', sess.ends_at), 'expires_at', sess.ends_at);
end $$;

-- Ends a session (the Lock button, or switching staff). True when a live session of this store login was ended.
create or replace function public.staff_lock(p_session uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare s public.staff_sessions;
begin
  update public.staff_sessions set ended_at = now(), end_reason = 'lock'
   where id = p_session and user_id = auth.uid() and ended_at is null
  returning * into s;
  if s.id is null then return false; end if;
  insert into public.staff_events (store_id, staff_id, kind, detail) values (s.store_id, s.staff_id, 'lock', jsonb_build_object('session', s.id));
  return true;
end $$;

-- Keeps a session alive while the staff member is using the app without saving anything (writes keep it alive by themselves).
--   {ok:true, staff_id, name, store_id, idle_expires_at, expires_at}  or  {ok:false, error:'expired'}
create or replace function public.staff_session_touch(p_session uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare l record;
begin
  select * into l from public.staff_live_session(p_session, auth.uid());
  if l.session_id is null then
    update public.staff_sessions set ended_at = now(), end_reason = 'expired' where id = p_session and user_id = auth.uid() and ended_at is null;
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  update public.staff_sessions set last_seen_at = now() where id = l.session_id;
  return jsonb_build_object('ok', true, 'staff_id', l.staff_id, 'name', l.staff_name, 'store_id', l.store_id,
                            'idle_expires_at', least(now() + interval '5 minutes', l.ends_at), 'expires_at', l.ends_at);
end $$;

-- Server only (record-payment, send-document use the service role, which bypasses the triggers' session check): is this session live for
-- this login? Keeps it alive. No row = not live.
create or replace function public.staff_session_for(p_user uuid, p_session uuid)
returns table (staff_id uuid, store_id uuid, staff_name text)
language plpgsql volatile security definer set search_path = public as $$
declare l record;
begin
  select * into l from public.staff_live_session(p_session, p_user);
  if l.session_id is null then return; end if;
  update public.staff_sessions set last_seen_at = now() where id = l.session_id;
  return query select l.staff_id, l.store_id, l.staff_name;
end $$;

-- ---------- Managing staff (an admin, or a manager of the store; never a store login) ----------
create or replace function public.staff_require_manager(p_store uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_store is null or not exists (select 1 from public.staff_managed_store_ids() m where m = p_store) then
    raise exception using errcode = '42501', message = 'Only an admin or this store''s manager can manage its staff';
  end if;
end $$;

create or replace function public.staff_list(p_store uuid)
returns table (id uuid, code text, name text, active boolean, locked_until timestamptz, passcode_set_at timestamptz, created_at timestamptz, last_unlock_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.staff_require_manager(p_store);
  return query
    select s.id, s.code, s.name, s.active, case when s.locked_until > now() then s.locked_until end, s.passcode_set_at, s.created_at,
           (select max(e.at) from public.staff_events e where e.staff_id = s.id and e.kind = 'unlock_ok')
      from public.store_staff s where s.store_id = p_store
     order by s.active desc, s.name, s.code;
end $$;

create or replace function public.staff_add(p_store uuid, p_name text, p_code text, p_passcode text) returns uuid
language plpgsql volatile security definer set search_path = public, extensions as $$
declare new_id uuid;
begin
  perform public.staff_require_manager(p_store);
  perform public.staff_check_input(coalesce(p_code, ''), coalesce(p_name, ''), coalesce(p_passcode, ''));
  begin
    insert into public.store_staff (store_id, code, name, passcode_hash, created_by)
      values (p_store, p_code, trim(p_name), crypt(p_passcode, gen_salt('bf', 10)), auth.uid()) returning id into new_id;
  exception when unique_violation then
    raise exception using errcode = 'HSW05', message = 'That staff ID is already used in this store';
  end;
  insert into public.staff_events (store_id, staff_id, kind, detail) values (p_store, new_id, 'added', jsonb_build_object('code', p_code, 'name', trim(p_name)));
  return new_id;
end $$;

create or replace function public.staff_reset_passcode(p_staff uuid, p_passcode text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare s public.store_staff;
begin
  select * into s from public.store_staff where id = p_staff for update;
  perform public.staff_require_manager(s.store_id);
  perform public.staff_check_input(null, null, coalesce(p_passcode, ''));
  update public.store_staff set passcode_hash = crypt(p_passcode, gen_salt('bf', 10)), passcode_set_at = now(), failed_count = 0, locked_until = null, updated_at = now()
   where id = s.id;
  update public.staff_sessions set ended_at = now(), end_reason = 'passcode_reset' where staff_id = s.id and ended_at is null;
  insert into public.staff_events (store_id, staff_id, kind) values (s.store_id, s.id, 'passcode_reset');
end $$;

create or replace function public.staff_rename(p_staff uuid, p_name text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare s public.store_staff;
begin
  select * into s from public.store_staff where id = p_staff for update;
  perform public.staff_require_manager(s.store_id);
  perform public.staff_check_input(null, coalesce(p_name, ''), null);
  update public.store_staff set name = trim(p_name), updated_at = now() where id = s.id;
  insert into public.staff_events (store_id, staff_id, kind, detail) values (s.store_id, s.id, 'renamed', jsonb_build_object('from', s.name, 'to', trim(p_name)));
end $$;

-- Turn a staff member off or back on. Never deleted: their quotes, payments and counts keep the link.
create or replace function public.staff_set_active(p_staff uuid, p_active boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
declare s public.store_staff;
begin
  select * into s from public.store_staff where id = p_staff for update;
  perform public.staff_require_manager(s.store_id);
  if p_active is null or s.active = p_active then return; end if;
  update public.store_staff set active = p_active, updated_at = now(), failed_count = 0, locked_until = case when p_active then null else locked_until end where id = s.id;
  if not p_active then
    update public.staff_sessions set ended_at = now(), end_reason = 'deactivated' where staff_id = s.id and ended_at is null;
  end if;
  insert into public.staff_events (store_id, staff_id, kind) values (s.store_id, s.id, case when p_active then 'reactivated' else 'deactivated' end);
end $$;

-- ---------- Who did it: staff_id on every table the four areas write ----------
-- On a store login: needs a live staff session for the row's store, stamps staff_id from it, keeps the session alive, and logs deletes of
-- whole records. On a personal login: staff_id cannot be set by the request (null on insert, unchanged on update). With no signed-in user
-- (the service role in record-payment / send-document, migrations, the sync): whatever the server set is kept.
-- Argument 'insert_only': staff_id records who created the row and later updates keep it (payments: moving a deposit onto an invoice is
-- not taking the payment). Argument 'log_delete': a delete is written to staff_events.
create or replace function public.staff_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur record; r jsonb; row_store uuid;
begin
  if auth.uid() is not null and public.is_store_account() then
    select * into cur from public.staff_current();
    if cur.staff_id is null then
      raise exception using errcode = 'HSW01', message = 'Staff session needed: unlock with your staff ID and passcode';
    end if;
    if tg_op = 'DELETE' then r := to_jsonb(old); else r := to_jsonb(new); end if;
    row_store := nullif(r ->> 'store_id', '')::uuid;
    if row_store is not null and row_store <> cur.store_id then
      raise exception using errcode = 'HSW02', message = 'This staff session belongs to another store';
    end if;
    update public.staff_sessions set last_seen_at = now() where id = cur.session_id and last_seen_at < now();
    if tg_op = 'DELETE' then
      if tg_nargs > 0 and tg_argv[0] = 'log_delete' then
        insert into public.staff_events (store_id, staff_id, kind, detail)
          values (cur.store_id, cur.staff_id, 'row_deleted', jsonb_build_object('table', tg_table_name, 'id', r ->> 'id', 'number', r ->> 'doc_number'));
      end if;
      return old;
    end if;
    if tg_op = 'UPDATE' and tg_nargs > 0 and tg_argv[0] = 'insert_only' then new.staff_id := old.staff_id;
    else new.staff_id := cur.staff_id; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if auth.uid() is not null then
    new.staff_id := case when tg_op = 'INSERT' then null else old.staff_id end;
  end if;
  return new;
end $$;

do $$
declare t text; arg text;
begin
  foreach t in array array['documents', 'payments', 'document_emails', 'quote_drafts', 'stock_counts', 'stock_count_lines',
                           'label_queue', 'label_jobs', 'label_prefs'] loop
    if to_regclass('public.' || t) is null then continue; end if; -- e.g. label_prefs before 093
    execute format('alter table public.%I add column if not exists staff_id uuid references public.store_staff(id)', t);
    arg := case when t = 'payments' then 'insert_only' when t in ('documents', 'stock_counts', 'label_jobs') then 'log_delete' else '' end;
    execute format('drop trigger if exists zz_staff_stamp on public.%I', t);
    -- "zz": fires after this table's other BEFORE triggers, so nothing after it can change staff_id.
    execute format('create trigger zz_staff_stamp before insert or update or delete on public.%I for each row execute function public.staff_stamp(%L)', t, arg);
  end loop;
end $$;
create index if not exists documents_staff_idx on public.documents (staff_id) where staff_id is not null;
create index if not exists payments_staff_idx on public.payments (staff_id) where staff_id is not null;

-- ---------- Quote drafts: one per staff member on a store login ----------
-- Personal logins keep one draft each, synced across their devices, exactly as before. On a store login each staff member has their own
-- draft, kept across locks, never seen by the others. The key becomes (user_id, staff_key): staff_key is the staff member, or all zeros for
-- a personal login's draft. It is the primary key (not two partial indexes) so the app's plain upsert, which PostgREST aims at the primary
-- key, still finds the one row: a personal login's row always has staff_id null (the trigger), so it still has exactly one.
alter table public.quote_drafts add column if not exists staff_key uuid
  generated always as (coalesce(staff_id, '00000000-0000-0000-0000-000000000000'::uuid)) stored;
do $$
begin
  if not exists (select 1 from information_schema.key_column_usage
                  where table_schema = 'public' and table_name = 'quote_drafts' and constraint_name = 'quote_drafts_pkey' and column_name = 'staff_key') then
    alter table public.quote_drafts drop constraint quote_drafts_pkey, add constraint quote_drafts_pkey primary key (user_id, staff_key);
  end if;
end $$;
-- A store login reads, changes and deletes only the draft of the staff member unlocked in this request (none while locked). Realtime sends
-- no headers, so a store login gets no draft events at all: nothing of one staff member's draft reaches another's screen.
drop policy if exists quote_drafts_this_staff on public.quote_drafts;
create policy quote_drafts_this_staff on public.quote_drafts as restrictive for all to authenticated
  using (not (select public.is_store_account()) or staff_id = (select public.current_staff_id()))
  with check (not (select public.is_store_account()) or staff_id = (select public.current_staff_id()));

-- ---------- What a store login may reach ----------
-- The tables (and views) of the four areas, plus what the app reads to start (its login, stores, people, the item list, stock, sync time).
-- Everything else is refused by the gate and by the restrictive policy below.
create or replace function public.staff_device_tables() returns text[]
language sql immutable set search_path = public as $$
  select array['documents', 'payments', 'document_emails', 'quote_drafts',              -- Customer order (quotes, orders, invoices, payments)
               'stock_counts', 'stock_count_lines', 'stock_count_summaries',            -- Stock take
               'label_queue', 'label_jobs', 'label_prefs',                              -- Labels
               'items', 'store_stock', 'sync_runs',                                     -- Price check, and stock for the other three
               'stores', 'stores_basic', 'app_users', 'store_members', 'app_events',   -- starting the app, usage events
               'push_devices']                                                          -- its own phones for push (099; own rows only, by 099's policy)
$$;

-- RPCs a store login may call before two-step and with no staff session: what the sign-in screens need, locking, and removing its phone.
create or replace function public.staff_signin_rpcs() returns text[]
language sql immutable set search_path = public as $$
  select array['mfa_needed', 'mfa_policy', 'password_changed', 'ai_ok', 'staff_lock', 'staff_session_touch', 'unregister_push_device']
$$;

-- RPCs a store login may call after two-step with no staff session: unlocking, and registering the device for push (099). Named here
-- whether or not 099 has run, so the allowance holds once it does.
create or replace function public.staff_free_rpcs() returns text[]
language sql immutable set search_path = public as $$
  select array['staff_unlock', 'register_push_device']
$$;

-- RPCs of the four areas: a live staff session is needed.
create or replace function public.staff_area_rpcs() returns text[]
language sql immutable set search_path = public as $$
  select array['next_doc_number',                                                                     -- Customer order
               'queue_label', 'take_labels', 'move_labels',                                          -- Labels (queue_label also from Price check)
               'open_count', 'save_count_line', 'count_uncounted', 'count_zero_uncounted', 'set_count_status',
               'post_count_side', 'delete_count', 'store_categories', 'store_divisions', 'store_vendors'] -- Stock take
$$;

-- a. The request gate. PostgREST runs it before every API request (set below). Cheap for everyone else: one indexed lookup.
create or replace function public.staff_request_gate() returns void
language plpgsql stable security definer set search_path = public as $$
declare p text; target text;
begin
  if auth.uid() is null or not public.is_store_account() then return; end if;
  p := coalesce(current_setting('request.path', true), '');
  if p ~ '/rpc/' and lower(substring(p from '/rpc/([^/?]+)')) = any(public.staff_signin_rpcs()) then return; end if;
  -- Two-step is required for store logins (as for admins, operations and area managers): nothing else until it is passed.
  if not public.mfa_pass() then
    raise exception using errcode = 'HSW06', message = 'Two-step sign-in needed: enter the code from the authenticator app first';
  end if;
  if p ~ '/rpc/' then
    target := lower(substring(p from '/rpc/([^/?]+)'));
    if target = any(public.staff_free_rpcs()) then return; end if;
    if target = any(public.staff_area_rpcs()) then
      if public.current_staff_id() is null then
        raise exception using errcode = 'HSW01', message = 'Staff session needed: unlock with your staff ID and passcode';
      end if;
      return;
    end if;
  else
    target := lower(substring(p from '([^/?]+)/?$'));
    if target = any(public.staff_device_tables()) then return; end if; -- reads open; writes go through the staff_stamp triggers
  end if;
  raise exception using errcode = 'HSW03', message = 'Not available on a store device', detail = coalesce(target, '');
end $$;

-- b. Every other table: nothing for a store login, by any path (API, Realtime, embedded selects, invoker functions).
--    push_devices (099) is left out on purpose: a store login manages its own phones there. push_log and push_settings get the policy when
--    099 ran first; when 099 runs later they are still closed to store logins by their own admin-only rules (a store login is never an admin).
do $$
declare t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
       and c.relname <> all (public.staff_device_tables())
  loop
    execute format('drop policy if exists staff_device_deny on public.%I', t);
    execute format('create policy staff_device_deny on public.%I as restrictive for all to authenticated '
                   'using (not (select public.is_store_account())) with check (not (select public.is_store_account()))', t);
  end loop;
end $$;

-- The assistant is not one of the four areas: off for store logins (the same as before for everyone else).
create or replace function public.ai_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select (public.is_admin() or exists (
    select 1 from public.app_users u where u.user_id = auth.uid() and u.active and u.ai_enabled)) and not public.is_store_account()
$$;

-- ---------- Two-step sign-in is required for store logins, exactly as for admins, operations and area managers ----------
-- Only the 'enrol' rule and the overview list change (073); 'off' still means off for everyone.
create or replace function public.mfa_needed() returns text language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null or public.mfa_mode() = 'off' or public.mfa_aal2() then 'none'
    when public.mfa_enrolled(auth.uid()) then 'challenge'
    when exists (select 1 from public.app_users u where u.user_id = auth.uid() and (u.is_admin or u.is_operations or u.sees_all_sales or u.is_store_account) and u.active and not u.must_change_password)
      or (public.jwt_email() = 'george.mridun@hsw.com.au' and public.mfa_mode() = 'strict') then 'enrol'
    else 'none' end
$$;

create or replace function public.mfa_overview() returns table (email text, role text, enrolled boolean) language sql stable security definer set search_path = public as $$
  select u.email, case when u.is_admin then 'Admin' when u.is_operations then 'Operations' when u.is_store_account then 'Store login' else 'Area manager' end, public.mfa_enrolled(u.user_id)
    from public.app_users u
   where (u.is_admin or u.is_operations or u.sees_all_sales or u.is_store_account) and u.active and (public.is_admin() or public.jwt_email() = 'george.mridun@hsw.com.au')
   order by 2, 1
$$;

-- ---------- Permissions ----------
revoke execute on function public.is_store_account(), public.staff_managed_store_ids(), public.staff_passcode_weak(text), public.staff_check_input(text, text, text),
  public.staff_live_session(uuid, uuid), public.staff_current(), public.current_staff_id(), public.staff_unlock(uuid, text, text), public.staff_lock(uuid),
  public.staff_session_touch(uuid), public.staff_session_for(uuid, uuid), public.staff_require_manager(uuid), public.staff_list(uuid),
  public.staff_add(uuid, text, text, text), public.staff_reset_passcode(uuid, text), public.staff_rename(uuid, text), public.staff_set_active(uuid, boolean),
  public.staff_stamp(), public.staff_device_tables(), public.staff_signin_rpcs(), public.staff_free_rpcs(), public.staff_area_rpcs(), public.staff_request_gate() from public, anon, authenticated;
grant execute on function public.is_store_account(), public.staff_managed_store_ids(), public.current_staff_id(), public.staff_passcode_weak(text),
  public.staff_unlock(uuid, text, text), public.staff_lock(uuid), public.staff_session_touch(uuid),
  public.staff_list(uuid), public.staff_add(uuid, text, text, text), public.staff_reset_passcode(uuid, text), public.staff_rename(uuid, text),
  public.staff_set_active(uuid, boolean) to authenticated;
grant execute on function public.is_store_account(), public.staff_managed_store_ids(), public.staff_passcode_weak(text), public.staff_check_input(text, text, text),
  public.staff_live_session(uuid, uuid), public.staff_current(), public.current_staff_id(), public.staff_session_for(uuid, uuid), public.staff_require_manager(uuid),
  public.staff_stamp(), public.staff_device_tables(), public.staff_signin_rpcs(), public.staff_free_rpcs(), public.staff_area_rpcs(), public.staff_request_gate() to service_role;
-- PostgREST runs the gate as the request's own role, signed in or not.
grant execute on function public.staff_request_gate() to anon, authenticated;

-- ---------- Switch the gate on ----------
-- Supabase's API (PostgREST) connects as "authenticator". Refuses to replace a different pre-request function rather than silently drop it.
-- Skipped where there is no such role (the local test database).
do $$
declare cur text;
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then return; end if;
  select substr(c, length('pgrst.db_pre_request=') + 1) into cur
    from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
   where r.rolname = 'authenticator' and c like 'pgrst.db_pre_request=%'
   limit 1;
  if cur is not null and cur <> 'public.staff_request_gate' then
    raise exception 'authenticator already has pgrst.db_pre_request = %. Combine it with public.staff_request_gate by hand first.', cur;
  end if;
  alter role authenticator set pgrst.db_pre_request = 'public.staff_request_gate';
  notify pgrst, 'reload config';
end $$;
