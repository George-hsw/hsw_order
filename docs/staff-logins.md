# Staff logins on a shared store device

Server side of staff logins for the Android app. Migration `supabase/migrations/100_staff_logins.sql`, edge-function changes in
`record-payment` and `send-document`, checks in `supabase/tests/staff_logins.sql`.

This works the way shared retail tills do (Square, Lightspeed, Shopify POS staff PINs):

1. The store's own login (for example "Brookvale Store") signs in once on the device with email, password and two-step. Two-step is
   **required** for store logins whenever it is switched on (as for admins, operations and area managers).
2. A staff member unlocks the app with a **4-digit staff ID** and a **6-digit passcode**. The database returns a staff session id.
3. The app sends that id in the header **`x-staff-session`** on every request. The database records the staff member on every row
   they write, and lets the store login reach **only Customer order, Labels, Stock take and Price check**.

Personal logins (every login today) are not affected. Nothing changes for a login until an admin marks it as a store login.

---

## 1. Data model

| Object | What it holds |
|---|---|
| `app_users.is_store_account` (boolean, default false) | Marks a store's shared login. A store login can never also be an admin, area manager or operations login (check constraint `app_users_store_account_plain`). It must be in its store with the **Store** permission (`store_members.role = 'staff'`). If it has `manager`, unlocking is refused (`HSW07`) and live sessions stop. |
| `store_staff` | One row per staff member: `store_id`, `code` (4 digits, unique within the store, kept after deactivation), `name`, `passcode_hash` (bcrypt, cost 10), `active`, `failed_count`, `locked_until`, `passcode_set_at`. Never deleted. No client can read it directly. |
| `staff_sessions` | One row per unlock: `id` (the header value), `staff_id`, `store_id`, `user_id` (the store login), `started_at`, `last_seen_at`, `ends_at` (start + 12 h), `ended_at`, `end_reason`. No client can read it. |
| `staff_events` | The log: `unlock_ok`, `unlock_failed` (detail `reason`: `wrong_passcode`, `unknown_id`, `locked`, `inactive`), `locked_out`, `lock`, `passcode_reset`, `added`, `renamed`, `deactivated`, `reactivated`, `row_deleted`. Readable by admins and that store's managers. Never holds a passcode. |
| `staff_id` (nullable, references `store_staff`) | Added to `documents`, `payments`, `document_emails`, `quote_drafts`, `stock_counts`, `stock_count_lines`, `label_queue`, `label_jobs`, `label_prefs`. |
| `quote_drafts.staff_key` (generated: `staff_id`, or all zeros) | The draft's primary key is now (`user_id`, `staff_key`). A personal login has one draft, as before. On a store login, each staff member has their own draft (section 3.7). |

### How `staff_id` is set

A trigger (`zz_staff_stamp`, function `staff_stamp`) runs before every insert, update and delete on those nine tables, including writes made
inside SECURITY DEFINER functions such as `save_count_line`:

- **Store login:** needs a live staff session for the row's store (else error `HSW01`, or `HSW02` for another store). It sets
  `staff_id` from the session, ignoring any `staff_id` in the request, and keeps the session alive.
  For `payments`, `staff_id` is who took the payment and later updates keep it. Deleting a whole quote/order/invoice, a stock count or a
  label print writes a `row_deleted` event with the staff member.
- **Personal login:** cannot set `staff_id` (null on insert, unchanged on update).
- **No signed-in user** (the service role in `record-payment` / `send-document`, migrations, the sync): the value the server set is kept.

So `staff_id` means "the staff member who last wrote this row on a store device". For payments it means "who took it". `created_by`,
`recorded_by`, `sent_by`, `added_by` and `printed_by` still hold the login's email, as before.

### Sessions

- **Idle:** ends 5 minutes after the last use. Any write through the four areas counts as use, and so does `staff_session_touch`.
- **Hard limit:** 12 hours after unlocking, whatever the activity.
- **Ends straight away** on `staff_lock`, a passcode reset, deactivating the staff member, the login no longer being a store login, the
  login being turned off or given a temporary password, the login leaving that store, or the login being given the manager permission there.

### Lock-out

- 5 wrong passcodes on one staff ID lock that ID for 15 minutes. While locked, even the right passcode is refused.
- 20 failed tries by one store login at one store within 15 minutes (any IDs, including unknown ones) pause all unlocking there for 15 minutes.
  This stops anyone working through the 10,000 staff IDs.
- An unknown ID and a wrong passcode get the same answer (`invalid`) and take the same time, so staff IDs cannot be found by guessing.
- When a passcode is set, these are refused: one digit six times (`000000`, `777777`), or a straight run up or down (`123456`, `456789`, `654321`).

---

## 2. Security model, and its limits

There are three layers, so no single check is the only one:

| Layer | What it does | Covers |
|---|---|---|
| a. Request gate `staff_request_gate()` | PostgREST runs it before **every** API request (`pgrst.db_pre_request` on the `authenticator` role). For a store login it lets through only the tables of the four areas, a short list of RPCs that need no staff session (unlocking, sign-in checks), and the four areas' RPCs, and those only with a live staff session. Everything else gets `HSW03`. New RPCs are refused by default. | Every REST and RPC call, including SECURITY DEFINER RPCs, which bypass Row Level Security |
| b. Restrictive RLS policy `staff_device_deny` | Added to every RLS table outside the four areas that existed when 100 ran: a store login reads and writes nothing there. | Tables by any path: REST, Realtime, embedded selects, invoker functions |
| c. Trigger `zz_staff_stamp` | A store login's writes in the four areas need a live session for the row's store. Also sets `staff_id`. | Four-area writes by any path, including inside definer functions |

The edge functions `record-payment` and `send-document` use the service role, so they check the session themselves (`_shared/staff.ts`,
which calls `staff_session_for`) and write `staff_id`. `ai-chat` and `ai-ingest` run with the caller's own token, so layers a and b refuse a
store login, and `ai_ok()` now returns false for one. `manage-user` is admin-only, and a store login cannot be an admin.

**Limits. Please read these.**

- **The session id is a bearer token, held on the device.** It only works together with that store login's own sign-in token. Another login cannot use it. But anyone who has both (for example someone with root access to the unlocked device, or malware on it) can act as that staff member until the session ends. The 5-minute idle limit and the 12-hour hard limit cap the damage.
- **Attribution is only as good as the passcodes.** A staff member who knows a colleague's passcode can work as them. Passcodes are 6 digits, so if the database itself were stolen, an attacker could work out any one passcode from its bcrypt hash in hours. The online limits (5 per ID, 20 per store login, per 15 minutes) are the real protection.
- **Reads in the four areas do not need a staff session.** As specified, only writes need one. A store login whose device is locked can still read its store's quotes and customers (names, emails, addresses), counts and labels through the API. The app's lock screen hides them, but the server does not. (Quote drafts are the exception: a store login can read only the unlocked staff member's own draft, and none while locked.) To tighten this, add the same session test to the read policies of `documents`, `payments` and `document_emails`. The cost is that Realtime on those tables stops for store logins, because Realtime sends no headers.
- **Layer a is the only check on SECURITY DEFINER RPCs outside the four areas** (for example `order_needs`, `store_item_sales`, `respond_request` and the closure functions). They bypass RLS. If the pre-request setting were removed (by hand, by a Supabase platform change, or by PostgREST not setting `request.path`), a store login would get those RPCs back with its normal store rights. Layers b and c would still hold. If `request.path` is missing, the gate fails closed: store logins are refused everything, and personal logins are unaffected. **Check this on a branch (section 5).**
- **New tables are not covered automatically.** Layer b only covers tables that existed when 100 ran. A later migration that adds a table outside the four areas must add the same `staff_device_deny` policy. New RPCs are safe: the gate refuses them by default.
- **Quote drafts are per staff member** on a store login (section 3.7). The database enforces this: rule `quote_drafts_this_staff` lets a store login read, change or delete only the unlocked staff member's own draft. When the draft is saved, the document records whoever saved it. Store logins get no Realtime events for drafts (see 3.7).
- **Shared by all staff on a store login:** the hourly email limit in `send-document` (40) is per login.
- **Passcodes in logs:** `staff_unlock` never logs the passcode. But Postgres statement logging set to `all` (or pgaudit) would record RPC arguments. Leave `log_statement` at its default.
- **Two-step:** while two-step is on (`mfa_mode` `on` or `strict`), a store login must set it up (`mfa_needed` returns `enrol`, then `challenge`). Until its token is aal2, the gate allows only the sign-in RPCs (`HSW06` for everything else), and `staff_unlock` refuses it too. While two-step is `off`, store logins are not asked, the same as everyone. The check is in the gate (API) and in `staff_unlock`. Without an unlock no four-area write is possible. But Realtime reads are not checked for aal2, so on a password-only token Realtime could still stream the four areas' tables.
- `staff_sessions` and `staff_events` are never pruned. They grow by about one row per unlock.

### Push notifications (099)

Store devices receive push:

- A store login may call `register_push_device` once it has passed two-step, and `unregister_push_device` at any time. Neither needs a staff session. It may also read and change only its own `push_devices` rows (099's own policy).
- `push_log` and `push_settings` stay closed to store logins. If 099 ran first, 100 gives them `staff_device_deny`. If 099 runs after 100, they are still closed by their own admin-only rules, because a store login is never an admin.
- This holds whichever of 099 and 100 runs first. The RPC names are on the gate's list even before 099 exists, and `push_devices` never gets `staff_device_deny`.

**Who receives which push** (099, `push_notify`; docs/push.md on the push branch has the table):

1. A store login gets the customer-order push (it opens `docs`, never `order`) and the overdue-invoice push (`docs`).
2. It does not get stock-transfer or copied-order pushes: those open screens a store device cannot reach. The store's own people still get them.
3. **A store login can never hide a push.** `push_claim` leaves out people who hid the bell notice (`notice_dismissals`). Store logins cannot write `notice_dismissals` (refused by 100), so they get every push of the kinds above.
4. **The device that caused a push gets it too.** For a store login, `push_claim` does not leave out the login that made the change, because other tills signed in as the same store login need to hear, and the database cannot tell the phones apart.

---

## 3. Client contract (Android app)

### 3.1 Is this a store login?

After sign-in, read your own row: `from('app_users').select('is_store_account').eq('user_id', uid)`. If it is true, show the unlock screen
and only the four areas. Pick the store from `store_members` (a store login normally belongs to one store).

### 3.2 Send the header on every request

Use a custom `fetch` so supabase-js adds the current session id to every database and edge-function call:

```ts
let staffSession: string | null = null
const client = createClient(url, anonKey, {
  global: {
    fetch: (input, init = {}) => {
      const headers = new Headers(init.headers)
      if (staffSession) headers.set('x-staff-session', staffSession)
      return fetch(input, { ...init, headers })
    },
  },
})
```

Realtime needs no header. The edge functions allow the header in CORS (`_shared/cors.ts`). The helpers `STAFF_SESSION_HEADER`,
`isStaffCode`, `isPasscode`, `isWeakPasscode` and the result types are in `src/lib/staff.ts`.

### 3.3 RPCs

| RPC | Who | Returns |
|---|---|---|
| `staff_unlock(p_store uuid, p_code text, p_passcode text)` | store login | jsonb, see below. Never raises for a wrong passcode. |
| `staff_lock(p_session uuid)` | store login | boolean: a live session was ended |
| `staff_session_touch(p_session uuid)` | store login | `{ok:true, staff_id, name, store_id, idle_expires_at, expires_at}` or `{ok:false, error:'expired'}` |
| `register_push_device(p_token, p_platform, p_app_version)` / `unregister_push_device(p_token)` (099) | store login | Register once after sign-in and two-step. No staff session needed. |
| `staff_list(p_store uuid)` | admin, store manager | `id, code, name, active, locked_until, passcode_set_at, created_at, last_unlock_at`. Never the hash. |
| `staff_add(p_store uuid, p_name text, p_code text, p_passcode text)` | admin, store manager | the new staff id |
| `staff_reset_passcode(p_staff uuid, p_passcode text)` | admin, store manager | void. Also clears a lock-out and ends that staff member's sessions. |
| `staff_rename(p_staff uuid, p_name text)` | admin, store manager | void |
| `staff_set_active(p_staff uuid, p_active boolean)` | admin, store manager | void. Deactivating ends that staff member's sessions. |
| `from('staff_events')` (select) | admin, store manager | the log |

"Store manager" means a login with role `manager` in `store_members` for that store, and never a store login.

`staff_unlock` results:

| Result | Meaning | App |
|---|---|---|
| `{ok:true, session_id, staff_id, name, store_id, idle_expires_at, expires_at}` | Unlocked | Keep `session_id` in memory only, never on disk. Show the name. |
| `{ok:false, error:'invalid'}` | Unknown ID or wrong passcode | "Staff ID or passcode is not right" |
| `{ok:false, error:'locked', locked_until}` | 5 wrong tries on this ID | "Locked until hh:mm. Ask a manager to reset the passcode." |
| `{ok:false, error:'inactive'}` | Right passcode, but the staff member is turned off | "This staff ID is turned off. Ask a manager." |
| `{ok:false, error:'too_many_attempts', retry_after}` | 20 failures on this login in 15 minutes | "Too many tries. Wait until hh:mm." |

### 3.4 Keeping the session alive, and locking

- Call `staff_session_touch` while the person is using the screen. Once a minute at most is enough, for example on taps.
- If touch returns `expired`, or any call fails with `HSW01`, clear the session id and show the unlock screen.
- The **Lock** button and switching staff call `staff_lock(session_id)` first. Do **not** delete the draft on lock: it is that staff member's, and it comes back when they unlock. Do clear the quote on screen, so the next person does not see it.
- The app can also lock itself when it goes to the background.

### 3.5 Errors

Sign-in order on a store device: email and password, then `mfa_needed` (enrol or challenge), then `register_push_device`, then the unlock screen.

Errors from the database come back from supabase-js as `error.code`:

| Code | HTTP | Meaning | App |
|---|---|---|---|
| `HSW01` | 400 | No live staff session: missing, idle 5 min, past 12 h, locked, passcode reset, deactivated | Show the unlock screen |
| `HSW02` | 400 | The session belongs to another of this login's stores | Unlock again for this store |
| `HSW03` | 400 | Not available on a store device (outside the four areas) | Hide that feature. Seeing this means a bug in the app. |
| `HSW04` | 400 | Management: bad staff ID, name or passcode (the message says which) | Show the message |
| `HSW05` | 400 | Management: staff ID already used in this store | Show the message |
| `HSW06` | 400 | Two-step not passed on this token while two-step is on | Show the two-step screen |
| `HSW07` | 400 | This store login has the manager permission in the store | "Ask the admin to set this store login to Store" |
| `42501` | 403 | No access (not that store's manager, or a row-level rule refused it) | Show the message |

Edge functions (`record-payment`, `send-document`) answer 403 with JSON
`{ error, code: 'staff_session_required' | 'staff_wrong_store' }` for a store login without a valid session. `ai-chat` refuses a store
login.

### 3.6 What a store login can reach

| Area | Tables (read; writes need a staff session) | RPCs (need a staff session) |
|---|---|---|
| Customer order (quotes, customer orders, invoices, measurements, payments, emails) | `documents`, `payments`, `document_emails`, `quote_drafts` | `next_doc_number`; edge functions `record-payment`, `send-document` |
| Labels | `label_queue`, `label_jobs`, `label_prefs` | `queue_label`, `take_labels`, `move_labels` |
| Stock take | `stock_counts`, `stock_count_lines`, `stock_count_summaries` | `open_count`, `save_count_line`, `count_uncounted`, `count_zero_uncounted`, `set_count_status`, `post_count_side`, `delete_count`, `store_categories`, `store_divisions`, `store_vendors` |
| Price check | `items`, `store_stock`, `sync_runs` | `queue_label` (add to labels) |
| Starting the app | `stores`, `stores_basic`, `app_users`, `store_members`, `app_events` | Before two-step: `mfa_needed`, `mfa_policy`, `password_changed`, `ai_ok` (false), `staff_lock`, `staff_session_touch`, `unregister_push_device`. After two-step, no staff session: `staff_unlock`, `register_push_device` |
| Push (099) | `push_devices` (own rows only) | see above |

Everything else is refused: Order and Orders, Needs, Stock transfers and closures, holds, Sales and uploads, Analytics, Stores and Users,
Order settings, notices, George and the AI tables, and staff management. Hide these on a store device. That includes Price check's
"Order" and "How it has sold here" buttons. `count_zero_uncounted` stays manager-only, as before: it follows the store login's own role in
`store_members`, which should be `staff`.

### 3.7 The quote draft on a store device

Each staff member has their own Customer order draft. It is kept across locks and never shown to another staff member. Personal logins are
unchanged: one draft per login, synced live across their devices (`src/lib/draftSync.ts`).

- **Load:** after each unlock, with the header set, load it with `from('quote_drafts').select('payload,updated_at,source').eq('user_id', uid).maybeSingle()`. The database returns only this staff member's row, so there is never more than one.
- **Save:** save with the same plain `upsert({ user_id: uid, payload, source, updated_at })` as today, with the header set. Do not send `staff_id`; the database sets it. The upsert's conflict target is the primary key (`user_id`, `staff_key`), so it updates this staff member's row. Never use `onConflict: 'user_id'`: there is no longer a unique key on `user_id` alone.
- **Clear** (after saving the quote as a document): `delete().eq('user_id', uid)`. It removes only this staff member's draft.
- **While locked:** reads return nothing and writes fail with `HSW01`. Stop the debounced save on lock, and clear the quote on screen.
- **Do not subscribe to Realtime for drafts on a store device.** Realtime sends no `x-staff-session` header, so it cannot tell which staff member is unlocked. The database therefore sends a store login no draft events at all. There is nothing to sync live anyway: a draft belongs to one staff member on one store login.
- **Another device:** a staff member who unlocks on a second device with the same store login gets the same draft when it loads. It is not live; re-load it when the app comes back to the foreground.
- **Old drafts:** a store login's drafts from before it was marked (`staff_id` null) are no longer visible to it. Delete them if needed:
  `delete from quote_drafts q using app_users u where u.user_id = q.user_id and u.is_store_account and q.staff_id is null;`

---

## 4. Marking store logins (admin)

Make the store login as today (Users, then Add, with the store's own email and the **Store** permission, `role = 'staff'`, never
manager). Then mark it.
**Not run by the migration. Run it by hand in the SQL editor after 100 is live:**

```sql
-- Look first: logins that look like store logins (check each one by hand).
-- select u.user_id, u.email, u.full_name, m.role, s.name
--   from public.app_users u join public.store_members m on m.user_id = u.user_id join public.stores s on s.id = m.store_id
--  where u.email in (select email from public.stores where email is not null) or u.full_name ilike '% store'
--  order by s.name;

-- Mark them, by exact email. Fails if one is an admin, area manager or operations login (by design).
-- update public.app_users set is_store_account = true
--  where lower(email) in ('brookvale@hsw.com.au' /* , ... */);

-- A store login must have role 'staff' in its store (manager is refused at unlock). Find any that do not, and fix them:
-- select u.email, m.role, s.name from public.app_users u join public.store_members m on m.user_id = u.user_id join public.stores s on s.id = m.store_id
--  where u.is_store_account and m.role <> 'staff';
-- update public.store_members m set role = 'staff'
--   from public.app_users u where u.user_id = m.user_id and u.is_store_account and m.role <> 'staff';

-- Then add staff, as an admin or the store's manager (or from the app once it has a screen for it):
-- select public.staff_add('<store uuid>', 'Ann Smith', '1001', '<6 digits>');

-- Undo for one login (its staff sessions stop working at once):
-- update public.app_users set is_store_account = false where lower(email) = 'brookvale@hsw.com.au';
```

---

## 5. Testing safely before production

**Locally (no real data):** `bash ai/tests/run-local.sh` needs Docker. It builds a throwaway Postgres on 127.0.0.1, applies every
migration, and runs the RLS checks and then `supabase/tests/staff_logins.sql`, rolled back afterwards. It has about 120 checks; the
push-table checks run only when 099 is present. The same script runs in
the deploy workflow before anything is deployed. The local database has no PostgREST, so the gate is tested by calling it with the path and
headers PostgREST would set.

**On a Supabase branch database (before production):**

1. Create a branch from the Supabase dashboard (Branching) on this git branch, or from the CLI. Never point any of this at the production project.
2. Apply the migrations to the branch: `supabase db push --db-url "$BRANCH_DB_URL" --include-all`. This applies whatever the branch lacks up to 100, including 099.
3. Run the checks: `psql "$BRANCH_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_logins.sql`. The last line must be `ALL STAFF CHECKS PASSED`. The script rolls back, so it leaves nothing behind.
4. Confirm the gate is switched on:
   `select setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator';`
   This should list `pgrst.db_pre_request=public.staff_request_gate`.
5. Through the real API: deploy the two functions to the branch. Make a test store login on the branch and mark it. Add a staff member.
   Then check each of these:
   - `GET /rest/v1/orders` with the store login's token answers `HSW03`.
   - `POST /rest/v1/rpc/next_doc_number` without the header answers `HSW01`, and with an unlocked session id in `x-staff-session` returns a number.
   - A personal login's normal screens all work.
   - `record-payment` without the header answers 403 `staff_session_required`.

   This step proves that the branch's PostgREST sets `request.path`. If it does not, step 5 shows store logins refused everything.
6. Load the Android build against the branch and go through the four areas.

---

## 6. Rollback

- **Fastest, no data loss:** unmark the store logins with `update public.app_users set is_store_account = false where is_store_account;`. Everything then behaves exactly as before 100. The gate still runs but returns at once, and the extra columns stay null.
- **Switch off the gate only:** `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`.
  **Do this before dropping `staff_request_gate`**, or every API request will fail.
- **Remove 100 completely** (deletes the staff, their sessions, the log and every `staff_id` value) by hand, in this order:

```sql
-- alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
-- drop policy if exists quote_drafts_this_staff on public.quote_drafts;
-- delete from public.quote_drafts where staff_id is not null;   -- staff drafts: back to one draft per login
-- alter table public.quote_drafts drop constraint quote_drafts_pkey, add constraint quote_drafts_pkey primary key (user_id);
-- alter table public.quote_drafts drop column staff_key;
-- do $$ declare t text; begin
--   for t in select c.relname from pg_policy p join pg_class c on c.oid = p.polrelid where p.polname = 'staff_device_deny' loop
--     execute format('drop policy staff_device_deny on public.%I', t); end loop;
--   foreach t in array array['documents','payments','document_emails','quote_drafts','stock_counts','stock_count_lines','label_queue','label_jobs','label_prefs'] loop
--     if to_regclass('public.' || t) is not null then
--       execute format('drop trigger if exists zz_staff_stamp on public.%I', t);
--       execute format('alter table public.%I drop column if exists staff_id', t); end if; end loop; end $$;
-- create or replace function public.ai_ok() returns boolean language sql stable security definer set search_path = public as $$
--   select public.is_admin() or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.active and u.ai_enabled) $$;
-- create or replace function public.mfa_needed() returns text language sql stable security definer set search_path = public as $$
--   select case
--     when auth.uid() is null or public.mfa_mode() = 'off' or public.mfa_aal2() then 'none'
--     when public.mfa_enrolled(auth.uid()) then 'challenge'
--     when exists (select 1 from public.app_users u where u.user_id = auth.uid() and (u.is_admin or u.is_operations or u.sees_all_sales) and u.active and not u.must_change_password)
--       or (public.jwt_email() = 'george.mridun@hsw.com.au' and public.mfa_mode() = 'strict') then 'enrol'
--     else 'none' end $$;
-- create or replace function public.mfa_overview() returns table (email text, role text, enrolled boolean) language sql stable security definer set search_path = public as $$
--   select u.email, case when u.is_admin then 'Admin' when u.is_operations then 'Operations' else 'Area manager' end, public.mfa_enrolled(u.user_id)
--     from public.app_users u
--    where (u.is_admin or u.is_operations or u.sees_all_sales) and u.active and (public.is_admin() or public.jwt_email() = 'george.mridun@hsw.com.au')
--    order by 2, 1 $$;
-- drop table public.staff_events, public.staff_sessions, public.store_staff;
-- drop function public.staff_request_gate(), public.staff_area_rpcs(), public.staff_free_rpcs(), public.staff_signin_rpcs(), public.staff_device_tables(), public.staff_stamp(),
--   public.staff_set_active(uuid, boolean), public.staff_rename(uuid, text), public.staff_reset_passcode(uuid, text), public.staff_add(uuid, text, text, text),
--   public.staff_list(uuid), public.staff_require_manager(uuid), public.staff_session_for(uuid, uuid), public.staff_session_touch(uuid), public.staff_lock(uuid),
--   public.staff_unlock(uuid, text, text), public.current_staff_id(), public.staff_current(), public.staff_live_session(uuid, uuid),
--   public.staff_check_input(text, text, text), public.staff_passcode_weak(text), public.staff_managed_store_ids();
-- alter table public.app_users drop constraint app_users_store_account_plain;
-- drop function public.is_store_account();
-- alter table public.app_users drop column is_store_account;
```

Then revert the commit, so that `record-payment` and `send-document` stop asking for `staff_session_for`, and redeploy them.

---

## 7. Applying to live

The live database follows `main` and has every migration up to 098. This branch adds **100**. The `push-notifications` branch adds **099**.
Each works without the other and in either order, but apply them in number order.

**Order.** Merge `push-notifications` (099) first, then `staff-logins` (100). You can also merge both in one PR. `supabase db push` applies
them in file order (099, then 100) in one run. Both branches merge into each other without conflicts.

**What merging does.** `.github/workflows/deploy-supabase.yml` runs on a push to `main` that touches `supabase/**`:

1. Tests: `npm test`, `scripts/ai-deno-check.sh` (type-checks and starts send-push and the AI functions), then `ai/tests/run-local.sh`. That
   last script applies every migration to a throwaway Postgres and runs `rls.sql`, `push.sql` and `staff_logins.sql`. Nothing deploys if any fail.
2. `supabase db push --remote --include-all --yes`: applies 099 and/or 100 to live.
   - 100 sets `pgrst.db_pre_request = public.staff_request_gate` on the `authenticator` role and reloads PostgREST. It stops with an error
     if another pre-request function is already set.
   - 099 schedules the `push-reminders` and `push-daily` pg_cron jobs.
3. Redeploys the functions: `record-payment` and `send-document` (with the staff checks), and `send-push` (with `--no-verify-jwt`).

**Nothing changes for anyone straight after.** Push stays off (`push_settings.enabled = false`, and no Vault secrets). No login is a store
login until you mark one. Personal logins pass the gate at once.

**After 099, for push (by hand; docs/push.md on the push branch has the full steps):**

1. Firebase: create the project and the Android app (`au.com.hsw.orders`), then download a service-account key.
2. Edge Functions > Secrets: `FCM_SERVICE_ACCOUNT` (the whole key JSON) and `PUSH_SECRET` (a long random string).
3. SQL editor, using Vault:
   `select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-push', 'push_url');`
   `select vault.create_secret('<the same PUSH_SECRET>', 'push_secret');`
4. Test with your own phone (`update push_settings set enabled = true, only_user = '<your id>';`), then set `only_user = null`.

**After 100, for store devices (by hand, section 4):**

1. Find the shared store logins. Mark each one by exact email with `update public.app_users set is_store_account = true where lower(email) in (...)`.
   Only plain store logins qualify. The update fails for an admin, an area manager (`sees_all_sales`) or an operations login, by design.
   Your personal logins and managers stay unmarked.
2. Give each marked login the **Store** permission (`store_members.role = 'staff'`) in its store, never `manager`.
3. If two-step is on, each store login enrols on the device (`mfa_needed` returns `enrol`).
4. Add staff (`staff_add`, or the Android app's staff screen, as an admin or the store's manager).
5. Delete old store-login drafts if needed (section 3.7).

Check the gate is on: `select setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator';`
should list `pgrst.db_pre_request=public.staff_request_gate`.

**Rollback.**

- Store logins: unmark them (`update public.app_users set is_store_account = false where is_store_account;`). That is instant and loses no
  data. To go further, switch off the gate, then remove 100 (section 6).
- Push: `update push_settings set enabled = false;`. To remove it fully, delete the two Vault secrets and unschedule the two cron jobs
  (docs/push.md, "Turning it off"). The tables can stay; they are unused while push is off.
- Reverting the merge commit does not undo a migration that has already run. Use the SQL above.

**Proven before live:** the migrations up to 100 were applied in both orders (099 then 100, and 100 then 099) to a local Postgres 16,
and `rls.sql`, `push.sql` and `staff_logins.sql` all passed. The gate was then exercised over HTTP through a real PostgREST (v12.2.3),
reading the `pgrst.db_pre_request` setting from the database, with test logins: personal, admin, store manager and store login. Not yet
run on a Supabase branch: the Supabase connection used could not reach a branch database. Run section 5's branch steps once if you
want Supabase's own PostgREST and Auth checked before live.
