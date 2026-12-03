-- Push notifications to the Android app (Firebase Cloud Messaging). Additive and safe to re-run. OFF until an admin turns it on (push_settings),
-- and it sends nothing until the two Vault secrets below exist, so applying this changes nothing anyone sees. docs/push.md has the steps.
--
--   push_devices   one row per phone: the FCM token, whose it is. A person registers, refreshes and removes only their own; nobody reads another's.
--   push_log       one row per person per push (kind + ref): how a push is sent once only, and what happened. Admins read it; nobody writes it but the server.
--   push_settings  the switch: on or off, one test person only, and kinds held back. Admins read and change it.
--
-- How a push goes out: a trigger (or the scheduled job, for things that fall due with time) works out who should hear, by the same rules the
-- bell uses, and calls push_notify. That leaves out the person who caused it, anyone without a phone registered, anyone who hid that notice in
-- the bell, and anyone who already had this push (push_log), then asks the send-push edge function, through pg_net, to send it. The function
-- reads the tokens, sends with FCM HTTP v1, turns off tokens FCM no longer knows, and records the outcome in push_log.
--
-- What a push says shows on the lock screen, so it carries no prices, amounts or customer names: only what the bell would say without them.
-- The fields are the ones the Android app reads (domain/Push.kt): title, body, group (picks the phone's channel), view, storeId, vendor, show.
--
-- Vault secrets (created by hand, never in a migration): push_url = https://<project>.supabase.co/functions/v1/send-push, and push_secret = the
-- same value as the send-push function's PUSH_SECRET. Without both, push_notify does nothing.

-- ---------- Phones ----------
create table if not exists public.push_devices (
  token        text primary key check (char_length(token) between 1 and 4096),
  user_id      uuid not null references auth.users (id) on delete cascade,
  platform     text not null default 'android' check (platform in ('android')),
  app_version  text not null default '' check (char_length(app_version) <= 40),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  enabled      boolean not null default true
);
create index if not exists push_devices_user_idx on public.push_devices (user_id) where enabled;
alter table public.push_devices enable row level security;

-- A person's own phones only. Moving a token that another person registered on the same phone goes through register_push_device.
drop policy if exists push_devices_own on public.push_devices;
create policy push_devices_own on public.push_devices for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.push_devices from public, anon;
grant select, insert, update, delete on public.push_devices to authenticated;
grant all on public.push_devices to service_role;

-- ---------- What was sent ----------
create table if not exists public.push_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (char_length(kind) between 1 and 40),
  ref        text not null check (char_length(ref) between 1 and 200),  -- what it was about: the same ref is never sent to the same person twice
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  ok         boolean,                                                    -- null while it is on its way
  devices    integer not null default 0,
  error      text check (char_length(error) <= 500),
  unique (user_id, kind, ref)
);
create index if not exists push_log_created_idx on public.push_log (created_at);
alter table public.push_log enable row level security;
drop policy if exists push_log_admin_read on public.push_log;
create policy push_log_admin_read on public.push_log for select to authenticated using ((select public.is_admin()));
revoke all on public.push_log from public, anon, authenticated;
grant select on public.push_log to authenticated;
grant all on public.push_log to service_role;

-- ---------- The switch ----------
-- enabled: everything off until an admin turns it on. only_user: while set, only that person is sent anything (testing with one phone).
-- off_kinds: kinds held back. Reminders start held back: the Android app does not have a Reminders channel yet, and already shows George's
-- reminders on the phone that saved them, so a push would show twice there.
create table if not exists public.push_settings (
  id         int primary key default 1 check (id = 1),
  enabled    boolean not null default false,
  only_user  uuid references auth.users (id) on delete set null,
  off_kinds  text[] not null default '{reminder}',
  updated_at timestamptz not null default now()
);
insert into public.push_settings (id) values (1) on conflict (id) do nothing;
alter table public.push_settings enable row level security;
drop policy if exists push_settings_admin_read on public.push_settings;
create policy push_settings_admin_read on public.push_settings for select to authenticated using ((select public.is_admin()));
drop policy if exists push_settings_admin_update on public.push_settings;
create policy push_settings_admin_update on public.push_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.push_settings from public, anon, authenticated;
grant select, update on public.push_settings to authenticated;
grant all on public.push_settings to service_role;

-- ---------- Registering a phone (the Android app, as the signed-in person) ----------
-- Saves this phone's token for the caller. A token another person registered (the same phone, a different login) moves to the caller, so a
-- shared phone only hears for whoever signed in last. At most 10 phones a person: the longest unseen go first.
create or replace function public.register_push_device(p_token text, p_platform text default 'android', p_app_version text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); tok text := btrim(coalesce(p_token, ''));
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if char_length(tok) not between 1 and 4096 then raise exception 'That is not a push token'; end if;
  if coalesce(p_platform, '') not in ('android') then raise exception 'Unknown platform'; end if;
  insert into public.push_devices (token, user_id, platform, app_version)
  values (tok, me, p_platform, left(coalesce(p_app_version, ''), 40))
  on conflict (token) do update
    set user_id = me, platform = excluded.platform, app_version = excluded.app_version, last_seen_at = now(), enabled = true;
  delete from public.push_devices d
   where d.user_id = me and d.token not in (select x.token from public.push_devices x where x.user_id = me order by x.last_seen_at desc limit 10);
end $$;

-- Removes this phone's token, if it is the caller's (sign-out).
create or replace function public.unregister_push_device(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  delete from public.push_devices where token = btrim(coalesce(p_token, '')) and user_id = auth.uid();
end $$;

revoke execute on function public.register_push_device(text, text, text), public.unregister_push_device(text) from public, anon;
grant execute on function public.register_push_device(text, text, text), public.unregister_push_device(text) to authenticated, service_role;

-- ---------- Who hears: the same rules as the bell (role_in, my_store_ids, ops_ok, is_admin) ----------
-- The people who work in a store: active, signed in with their own password, the store open. Admins see every store's bell too, but read it
-- as a summary, so they are not sent each store's pushes (only the ones the bell gives admins: sync failures and stores' answers).
create or replace function public.push_store_people(p_store uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(m.user_id), '{}')
    from public.store_members m
    join public.app_users u on u.user_id = m.user_id
    join public.stores st on st.id = m.store_id
   where m.store_id = p_store and u.active and not u.must_change_password and st.active
$$;

-- Admins: the main admin (by address, as is_admin) and anyone made an admin.
create or replace function public.push_admin_people() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select u.user_id as id from public.app_users u where u.is_admin and u.active and not u.must_change_password
    union
    select au.id from auth.users au where lower(au.email) = 'george.mridun@hsw.com.au'
  ) x
$$;

-- Operations, as the bell's isOps: an admin, or an operations person.
create or replace function public.push_ops_people() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select u.user_id as id from public.app_users u where u.is_operations and u.active and not u.must_change_password
    union
    select unnest(public.push_admin_people())
  ) x
$$;

-- ---------- What a push says ----------
create or replace function public.push_plural(n bigint, one text) returns text
language sql immutable set search_path = public as $$ select n || ' ' || one || case when n = 1 then '' else 's' end $$;

create or replace function public.push_payload(p_title text, p_body text, p_group text, p_view text default null, p_store uuid default null, p_vendor text default null)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('title', left(p_title, 200), 'body', left(coalesce(p_body, ''), 500), 'group', p_group,
                                              'view', p_view, 'storeId', p_store::text, 'vendor', p_vendor))
$$;

-- ---------- Store logins (staff-logins branch, migration 100) ----------
-- Which of these people are a store's shared login (app_users.is_store_account). That column comes with migration 100, which may run before or
-- after this one, so it is looked up when a push is sent: with no such column, nobody is a store login and every push works as for personal logins.
-- A store device can open only Customer order, Labels, Stock take and Price check, so each event decides what store logins get (push_notify).
create or replace function public.push_store_logins(p_users uuid[]) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare got uuid[];
begin
  if not exists (select 1 from pg_attribute where attrelid = 'public.app_users'::regclass and attname = 'is_store_account' and not attisdropped) then
    return '{}';
  end if;
  execute 'select coalesce(array_agg(u.user_id), ''{}'') from public.app_users u where u.is_store_account and u.user_id = any($1)' into got using p_users;
  return got;
end $$;

-- ---------- Sending ----------
-- Who of these people should get this push now: the switch is on and the kind not held back, not the person who caused it, a phone registered,
-- the bell notice (p_bell_key) not hidden, and not already sent. Claims them in push_log in the same step, so two runs never both send.
-- The person who caused it is left out, except a store login: its other devices (other tills signed in as the same store) still need to hear,
-- and the acting device cannot be told apart from them, so the device that made the change hears too.
create or replace function public.push_claim(p_users uuid[], p_kind text, p_ref text, p_bell_key text default null) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare s public.push_settings; got uuid[]; actor uuid := auth.uid();
begin
  select * into s from public.push_settings where id = 1;
  if not found or not s.enabled or p_kind = any (s.off_kinds) then return '{}'; end if;
  if actor is not null and actor = any (public.push_store_logins(array[actor])) then actor := null; end if;
  with who as (
    select distinct u.id
      from unnest(coalesce(p_users, '{}')) as u(id)
     where u.id is not null
       and u.id is distinct from actor
       and (s.only_user is null or u.id = s.only_user)
       and exists (select 1 from public.push_devices d where d.user_id = u.id and d.enabled)
       and (p_bell_key is null or not exists (select 1 from public.notice_dismissals n where n.user_id = u.id and n.key = p_bell_key and n.until > now()))
  ), ins as (
    insert into public.push_log (user_id, kind, ref)
    select who.id, p_kind, left(p_ref, 200) from who
    on conflict (user_id, kind, ref) do nothing
    returning user_id
  )
  select coalesce(array_agg(user_id), '{}') into got from ins;
  return got;
end $$;

-- Claims the people (push_claim) and asks send-push to send to them. p_store_payload is what store logins get instead (a view a store device can
-- open); null leaves store logins out of this push altogether. Never fails the change that called it: any problem is a warning in the database
-- log, and nothing is claimed. Returns how many people it asked for.
create or replace function public.push_notify(p_users uuid[], p_kind text, p_ref text, p_bell_key text, p_payload jsonb, p_store_payload jsonb default null) returns integer
language plpgsql security definer set search_path = public as $$
declare url text; secret text; got uuid[]; stores uuid[]; mine uuid[]; theirs uuid[]; call record;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return 0; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into url using 'push_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into secret using 'push_secret';
  if coalesce(url, '') = '' or coalesce(secret, '') = '' then return 0; end if;
  stores := public.push_store_logins(p_users);
  got := public.push_claim(case when p_store_payload is null then array(select x from unnest(p_users) x where not x = any (stores)) else p_users end,
                           p_kind, p_ref, p_bell_key);
  if cardinality(got) = 0 then return 0; end if;
  mine := array(select x from unnest(got) x where not x = any (stores));
  theirs := array(select x from unnest(got) x where x = any (stores));
  for call in select * from (values (mine, p_payload), (theirs, p_store_payload)) v(who, payload) where cardinality(v.who) > 0 loop
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      using url,
            jsonb_build_object('users', to_jsonb(call.who), 'kind', p_kind, 'ref', left(p_ref, 200), 'payload', call.payload),
            jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret);
  end loop;
  return cardinality(got);
exception when others then
  raise warning 'push % %: %', p_kind, p_ref, sqlerrm;
  return 0;
end $$;

-- ---------- Events ----------
-- A stock transfer (or a request to order items) sent to a store: the store's people (the bell's Transfers notice). It waits until the end of
-- the change, so the request's lines are there to count. The phone has no Transfers channel: its Stock channel covers stock transfers.
-- Store logins are left out (no store payload): a store device cannot open Transfers, and the store's own people hear of it. The same goes for
-- copied orders (Order), and stores' answers and failed syncs, which never reach a store login (it is never operations or an admin).
create or replace function public.push_on_transfer_sent() returns trigger
language plpgsql security definer set search_path = public as $$
declare n_lines bigint; n_units bigint; to_name text; from_name text := coalesce(new.from_store_name, '');
begin
  begin
    if new.status <> 'sent' then return null; end if;
    select count(*), coalesce(sum(l.qty_requested), 0) into n_lines, n_units from public.transfer_request_lines l where l.request_id = new.id;
    select st.name into to_name from public.stores st where st.id = new.to_store_id;
    perform public.push_notify(public.push_store_people(new.to_store_id), 'transfer_sent', 'transfer:' || new.id, 'transfer:' || new.id,
      public.push_payload(
        case when from_name <> '' then 'Stock transfer from ' || from_name || ' to copy' else 'Management asks you to order items' end,
        public.push_plural(n_lines, 'item') || ', ' || public.push_plural(n_units, 'unit') || case when from_name <> '' then ' to receive' else ' to order' end
          || coalesce(' at ' || to_name, '') || '. Copy it into NAV, then mark it done.',
        'Stock', 'transfers', new.to_store_id));
  exception when others then raise warning 'push transfer_sent: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists push_transfer_sent on public.transfer_requests;
create constraint trigger push_transfer_sent after insert on public.transfer_requests
  deferrable initially deferred for each row execute function public.push_on_transfer_sent();

-- A store's answer, and the stock arriving: operations (the bell's operations notice). No decline reason: it is free text.
create or replace function public.push_on_transfer_answer() returns trigger
language plpgsql security definer set search_path = public as $$
declare to_name text; closure_name text; from_name text := coalesce(new.from_store_name, ''); thing text;
begin
  begin
    if new.status not in ('accepted', 'declined', 'received') or new.status is not distinct from old.status then return null; end if;
    select st.name into to_name from public.stores st where st.id = new.to_store_id;
    select nullif(c.name, '') into closure_name from public.closures c where c.id = new.closure_id;
    thing := case when from_name <> '' then 'received' else 'done' end;
    perform public.push_notify(public.push_ops_people(), 'transfer_answer', 'closure:' || new.id || ':' || new.status, 'closure:' || new.id || ':' || new.status,
      public.push_payload(
        coalesce(to_name, 'A store') || ' ' || new.status || case when from_name <> '' then ' stock from ' || from_name else ' your request to order items' end,
        coalesce(closure_name, 'A transfer') || '. ' || case new.status
          when 'declined' then 'Offer it to another store.'
          when 'accepted' then 'They will copy it into NAV and tell you when it is ' || thing || '.'
          else 'It is ' || thing || '.' end,
        'Stock', 'closures'));
  exception when others then raise warning 'push transfer_answer: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists push_transfer_answer on public.transfer_requests;
create trigger push_transfer_answer after update of status on public.transfer_requests
  for each row execute function public.push_on_transfer_answer();

-- A customer order waiting to be ordered: the store's people (the bell's Customers notice). Like the bell, only one with at least one item code,
-- and the tap opens Order on the first item's vendor. No customer name: the document number says which.
create or replace function public.push_on_customer_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare store_name text; first_vendor text; has_code boolean;
begin
  begin
    if new.doc_type <> 'Customer Order' or new.fulfilment is distinct from 'to_order' then return null; end if;
    if tg_op = 'UPDATE' and old.fulfilment is not distinct from new.fulfilment then return null; end if;
    with l as (
      select btrim(coalesce(x.v ->> 'code', '')) as code, x.n
        from jsonb_array_elements(case when jsonb_typeof(new.payload -> 'lines') = 'array' then new.payload -> 'lines' else '[]'::jsonb end) with ordinality as x(v, n)
    )
    select bool_or(l.code <> ''),
           (select coalesce(ss.vendor_no, i.vendor_no)
              from l l2 left join public.store_stock ss on ss.store_id = new.store_id and ss.item_code = l2.code
                        left join public.items i on i.code = l2.code
             where l2.code <> '' and coalesce(ss.vendor_no, i.vendor_no) is not null order by l2.n limit 1)
      into has_code, first_vendor from l;
    if not coalesce(has_code, false) then return null; end if;
    select st.name into store_name from public.stores st where st.id = new.store_id;
    perform public.push_notify(public.push_store_people(new.store_id), 'customer_order', 'co:' || new.id, 'co:' || new.id,
      public.push_payload('A customer is waiting on an order' || coalesce(' at ' || store_name, ''),
        new.doc_number || ': order it, then mark it ordered.',
        'Customers', case when first_vendor is null then 'docs' else 'order' end, new.store_id, first_vendor),
      -- a store device cannot open Order: it opens Documents, where the customer order is
      public.push_payload('A customer is waiting on an order' || coalesce(' at ' || store_name, ''),
        new.doc_number || ': order it, then mark it ordered.', 'Customers', 'docs', new.store_id));
  exception when others then raise warning 'push customer_order: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists push_customer_order on public.documents;
create trigger push_customer_order after insert or update of fulfilment on public.documents
  for each row execute function public.push_on_customer_order();

-- The NAV sync failing for a store: admins (the bell's Admin notice). At most once a day for each store.
create or replace function public.push_on_sync_failed() returns trigger
language plpgsql security definer set search_path = public as $$
declare store_name text;
begin
  begin
    if new.ok is distinct from false or new.store_id is null then return null; end if;
    if tg_op = 'UPDATE' and old.ok is not distinct from new.ok then return null; end if;
    select st.name into store_name from public.stores st where st.id = new.store_id;
    perform public.push_notify(public.push_admin_people(), 'sync_failed', 'syncfail:' || new.store_id || ':' || (now() at time zone 'Australia/Sydney')::date, 'syncfail',
      public.push_payload('The NAV sync failed for ' || coalesce(store_name, 'a store'), 'Stores shows the reason.', 'Admin', 'stores'));
  exception when others then raise warning 'push sync_failed: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists push_sync_failed on public.sync_runs;
create trigger push_sync_failed after insert or update of ok on public.sync_runs
  for each row execute function public.push_on_sync_failed();

-- ---------- Things that fall due with time (pg_cron) ----------
-- Every 5 minutes: George's reminders that have just fallen due, to their owner. A reminder moved to a new time is a new push. The words are the
-- person's own and could name a customer, so the push only says one is due.
create or replace function public.push_due_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select x.id, x.user_id, x.due_at from public.ai_reminders x
     where x.done_at is null and x.due_at <= now() and x.due_at > now() - interval '1 day'
  loop
    n := n + public.push_notify(array[r.user_id], 'reminder', 'reminder:' || r.id || ':' || extract(epoch from r.due_at)::bigint, 'reminder:' || r.id,
      public.push_payload('A reminder is due', 'Open HSW Orders to see it.', 'Reminders'),
      public.push_payload('A reminder is due', 'Open HSW Orders to see it.', 'Reminders')); -- no screen to open, so the same for a store login
  end loop;
  return n;
end $$;

-- Once a day: invoices that have gone overdue, and orders copied for NAV two or more days ago and not marked ordered, to the store's people.
-- Overdue is one push per store when a newer invoice goes past its due date (no amounts, no customer names). Also clears push_log after 90 days.
create or replace function public.push_daily() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0; c jsonb; today date := (now() at time zone 'Australia/Sydney')::date;
begin
  for r in
    with due as (
      select d.store_id, d.due_date from public.documents d
       where d.doc_type = 'Tax Invoice' and d.status in ('open', 'part_paid') and d.due_date < today
         and d.total_cents > coalesce((select sum(p.amount_cents) from public.payments p where p.document_id = d.id), 0)
    )
    select due.store_id, count(*) as n, max(due.due_date) as newest, st.name from due join public.stores st on st.id = due.store_id and st.active
     group by due.store_id, st.name having max(due.due_date) >= today - 7
  loop
    c := public.push_payload(public.push_plural(r.n, 'invoice') || ' overdue at ' || r.name, 'Open Documents to see which are past their due date.', 'Money', 'docs', r.store_id);
    n := n + public.push_notify(public.push_store_people(r.store_id), 'overdue', 'overdue:' || r.store_id || ':' || r.newest, 'overdue:' || r.store_id, c, c);
  end loop;
  for r in
    select o.id, o.store_id, o.vendor_no, o.copied_at, st.name from public.orders o join public.stores st on st.id = o.store_id and st.active
     where o.status = 'copied' and o.copied_at <= now() - interval '2 days' and o.copied_at > now() - interval '30 days'
  loop
    n := n + public.push_notify(public.push_store_people(r.store_id), 'copied_order', 'copied:' || r.id || ':' || extract(epoch from r.copied_at)::bigint,
      'copied:' || r.store_id || ':' || r.vendor_no,
      public.push_payload(r.vendor_no || ' order at ' || r.name || ' was copied ' || floor(extract(epoch from now() - r.copied_at) / 86400)::int || ' days ago',
        'Enter the NAV order number and mark it ordered, or delete it if it was not used.', 'Orders', 'order', r.store_id, r.vendor_no));
  end loop;
  delete from public.push_log where created_at < now() - interval '90 days';
  return n;
end $$;

-- Only the server runs these: triggers do not need the right, and the scheduled jobs run as the database owner.
revoke execute on function public.push_store_people(uuid), public.push_admin_people(), public.push_ops_people(), public.push_plural(bigint, text),
  public.push_payload(text, text, text, text, uuid, text), public.push_store_logins(uuid[]), public.push_claim(uuid[], text, text, text),
  public.push_notify(uuid[], text, text, text, jsonb, jsonb),
  public.push_on_transfer_sent(), public.push_on_transfer_answer(), public.push_on_customer_order(), public.push_on_sync_failed(),
  public.push_due_reminders(), public.push_daily() from public, anon, authenticated;
grant execute on function public.push_claim(uuid[], text, text, text), public.push_notify(uuid[], text, text, text, jsonb, jsonb),
  public.push_due_reminders(), public.push_daily() to service_role;

-- The schedule. Only where pg_cron is installed (the live project; not the local test database). 23:00 UTC is 9 or 10 in the morning in Sydney.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.schedule('push-reminders', '*/5 * * * *', 'select public.push_due_reminders()')$q$;
    execute $q$select cron.schedule('push-daily', '0 23 * * *', 'select public.push_daily()')$q$;
  end if;
end $$;
