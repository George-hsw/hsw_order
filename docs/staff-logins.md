# Staff logins on a shared store device

Server side of staff logins for the Android app. Migration `supabase/migrations/095_staff_logins.sql`, edge-function changes in
`record-payment` and `send-document`, checks in `supabase/tests/staff_logins.sql`.

This works the way shared retail tills do (Square, Lightspeed, Shopify POS staff PINs):

1. The store's own login (for example "Brookvale Store") signs in once on the device with email, password and two-step, as today.
2. A staff member unlocks the app with a **4-digit staff ID** and a **6-digit passcode**. The database returns a staff session id.
3. The app sends that id in the header **`x-staff-session`** on every request. The database records the staff member on every row
   they write, and lets the store login reach **only Customer order, Labels, Stock take and Price check**.

Personal logins (every login today) are not affected. Nothing changes for a login until an admin marks it as a store login.

---

## 1. Data model

| Object | What it holds |
|---|---|
| `app_users.is_store_account` (boolean, default false) | Marks a store's shared login. A store login can never also be an admin, area manager or operations login (check constraint `app_users_store_account_plain`). |
| `store_staff` | One row per staff member: `store_id`, `code` (4 digits, unique within the store, kept after deactivation), `name`, `passcode_hash` (bcrypt, cost 10), `active`, `failed_count`, `locked_until`, `passcode_set_at`. Never deleted. No client can read it directly. |
| `staff_sessions` | One row per unlock: `id` (the header value), `staff_id`, `store_id`, `user_id` (the store login), `started_at`, `last_seen_at`, `ends_at` (start + 12 h), `ended_at`, `end_reason`. No client can read it. |
| `staff_events` | The log: `unlock_ok`, `unlock_failed` (detail `reason`: `wrong_passcode`, `unknown_id`, `locked`, `inactive`), `locked_out`, `lock`, `passcode_reset`, `added`, `renamed`, `deactivated`, `reactivated`, `row_deleted`. Readable by admins and that store's managers. Never holds a passcode. |
| `staff_id` (nullable, references `store_staff`) | Added to `documents`, `payments`, `document_emails`, `quote_drafts`, `stock_counts`, `stock_count_lines`, `label_queue`, `label_jobs`, `label_prefs`. |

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
  login being turned off or given a temporary password, or the login leaving that store.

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
| b. Restrictive RLS policy `staff_device_deny` | Added to every RLS table outside the four areas that existed when 095 ran: a store login reads and writes nothing there. | Tables by any path: REST, Realtime, embedded selects, invoker functions |
| c. Trigger `zz_staff_stamp` | A store login's writes in the four areas need a live session for the row's store. Also sets `staff_id`. | Four-area writes by any path, including inside definer functions |

The edge functions `record-payment` and `send-document` use the service role, so they check the session themselves (`_shared/staff.ts`,
which calls `staff_session_for`) and write `staff_id`. `ai-chat` and `ai-ingest` run with the caller's own token, so layers a and b refuse a
store login, and `ai_ok()` now returns false for one. `manage-user` is admin-only, and a store login cannot be an admin.

**Limits. Please read these.**

- **The session id is a bearer token, held on the device.** It only works together with that store login's own sign-in token. Another login cannot use it. But anyone who has both (for example someone with root access to the unlocked device, or malware on it) can act as that staff member until the session ends. The 5-minute idle limit and the 12-hour hard limit cap the damage.
- **Attribution is only as good as the passcodes.** A staff member who knows a colleague's passcode can work as them. Passcodes are 6 digits, so if the database itself were stolen, an attacker could work out any one passcode from its bcrypt hash in hours. The online limits (5 per ID, 20 per store login, per 15 minutes) are the real protection.
- **Reads in the four areas do not need a staff session.** As specified, only writes need one. A store login whose device is locked can still read its store's quotes and customers (names, emails, addresses), counts and labels through the API. The app's lock screen hides them, but the server does not. To tighten this, add the same session test to the read policies of `documents`, `payments`, `document_emails` and `quote_drafts`. The cost is that Realtime on those tables stops for store logins, because Realtime sends no headers.
- **Layer a is the only check on SECURITY DEFINER RPCs outside the four areas** (for example `order_needs`, `store_item_sales`, `respond_request` and the closure functions). They bypass RLS. If the pre-request setting were removed (by hand, by a Supabase platform change, or by PostgREST not setting `request.path`), a store login would get those RPCs back with its normal store rights. Layers b and c would still hold. If `request.path` is missing, the gate fails closed: store logins are refused everything, and personal logins are unaffected. **Check this on a branch (section 5).**
- **New tables are not covered automatically.** Layer b only covers tables that existed when 095 ran. A later migration that adds a table outside the four areas must add the same `staff_device_deny` policy. New RPCs are safe: the gate refuses them by default.
- **094 (push devices):** if `094_push_devices.sql` runs before 095, its tables get `staff_device_deny`, so store logins cannot register for push. If store devices should get push, add those tables to `staff_device_tables()`, or give them their own rule.
- **Shared things on a store login:** one quote draft (`quote_drafts` is keyed by login), so staff on the same device see each other's draft. The app should clear it on lock or staff switch. The hourly email limit in `send-document` (40) is per login, so all staff share it.
- **Passcodes in logs:** `staff_unlock` never logs the passcode. But Postgres statement logging set to `all` (or pgaudit) would record RPC arguments. Leave `log_statement` at its default.
- **Two-step:** "as today" means the store login is asked for two-step only if it has set one up. `mfa_needed` requires it only for admins, operations and area managers.
- `staff_sessions` and `staff_events` are never pruned. They grow by about one row per unlock.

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
- The **Lock** button and switching staff call `staff_lock(session_id)` first. Clear the shared quote draft on lock if staff should not see each other's work.
- The app can also lock itself when it goes to the background.

### 3.5 Errors

Errors from the database come back from supabase-js as `error.code`:

| Code | HTTP | Meaning | App |
|---|---|---|---|
| `HSW01` | 400 | No live staff session: missing, idle 5 min, past 12 h, locked, passcode reset, deactivated | Show the unlock screen |
| `HSW02` | 400 | The session belongs to another of this login's stores | Unlock again for this store |
| `HSW03` | 400 | Not available on a store device (outside the four areas) | Hide that feature. Seeing this means a bug in the app. |
| `HSW04` | 400 | Management: bad staff ID, name or passcode (the message says which) | Show the message |
| `HSW05` | 400 | Management: staff ID already used in this store | Show the message |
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
| Starting the app | `stores`, `stores_basic`, `app_users`, `store_members`, `app_events` | No staff session needed: `staff_unlock`, `staff_lock`, `staff_session_touch`, `mfa_needed`, `mfa_policy`, `password_changed`, `ai_ok` (false) |

Everything else is refused: Order and Orders, Needs, Stock transfers and closures, holds, Sales and uploads, Analytics, Stores and Users,
Order settings, notices, George and the AI tables, and staff management. Hide these on a store device. That includes Price check's
"Order" and "How it has sold here" buttons. `count_zero_uncounted` stays manager-only, as before: it follows the store login's own role in
`store_members`, which should be `staff`.

---

## 4. Marking store logins (admin)

Make the store login as today (Users, then Add, with the store's own email and the `staff` permission). Then mark it.
**Not run by the migration. Run it by hand in the SQL editor after 095 is live:**

```sql
-- Look first: logins that look like store logins (check each one by hand).
-- select u.user_id, u.email, u.full_name, m.role, s.name
--   from public.app_users u join public.store_members m on m.user_id = u.user_id join public.stores s on s.id = m.store_id
--  where u.email in (select email from public.stores where email is not null) or u.full_name ilike '% store'
--  order by s.name;

-- Mark them, by exact email. Fails if one is an admin, area manager or operations login (by design).
-- update public.app_users set is_store_account = true
--  where lower(email) in ('brookvale@hsw.com.au' /* , ... */);

-- Then add staff, as an admin or the store's manager (or from the app once it has a screen for it):
-- select public.staff_add('<store uuid>', 'Ann Smith', '1001', '<6 digits>');

-- Undo for one login (its staff sessions stop working at once):
-- update public.app_users set is_store_account = false where lower(email) = 'brookvale@hsw.com.au';
```

---

## 5. Testing safely before production

**Locally (no real data):** `bash ai/tests/run-local.sh` needs Docker. It builds a throwaway Postgres on 127.0.0.1, applies every
migration, and runs the RLS checks and then `supabase/tests/staff_logins.sql` (93 checks, rolled back afterwards). The same script runs in
the deploy workflow before anything is deployed. The local database has no PostgREST, so the gate is tested by calling it with the path and
headers PostgREST would set.

**On a Supabase branch database (before production):**

1. Create a branch from the Supabase dashboard (Branching) on this git branch, or from the CLI. Never point any of this at the production project.
2. Apply the migrations to the branch: `supabase db push --db-url "$BRANCH_DB_URL" --include-all`. This also applies 091 to 093 (and 094 if present).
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

- **Fastest, no data loss:** unmark the store logins with `update public.app_users set is_store_account = false where is_store_account;`. Everything then behaves exactly as before 095. The gate still runs but returns at once, and the extra columns stay null.
- **Switch off the gate only:** `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`.
  **Do this before dropping `staff_request_gate`**, or every API request will fail.
- **Remove 095 completely** (deletes the staff, their sessions, the log and every `staff_id` value) by hand, in this order:

```sql
-- alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
-- do $$ declare t text; begin
--   for t in select c.relname from pg_policy p join pg_class c on c.oid = p.polrelid where p.polname = 'staff_device_deny' loop
--     execute format('drop policy staff_device_deny on public.%I', t); end loop;
--   foreach t in array array['documents','payments','document_emails','quote_drafts','stock_counts','stock_count_lines','label_queue','label_jobs','label_prefs'] loop
--     if to_regclass('public.' || t) is not null then
--       execute format('drop trigger if exists zz_staff_stamp on public.%I', t);
--       execute format('alter table public.%I drop column if exists staff_id', t); end if; end loop; end $$;
-- create or replace function public.ai_ok() returns boolean language sql stable security definer set search_path = public as $$
--   select public.is_admin() or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.active and u.ai_enabled) $$;
-- drop table public.staff_events, public.staff_sessions, public.store_staff;
-- drop function public.staff_request_gate(), public.staff_area_rpcs(), public.staff_free_rpcs(), public.staff_device_tables(), public.staff_stamp(),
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

## 7. Deploying

This is on the `staff-logins` branch only. **Merging to `main` deploys it.** `.github/workflows/deploy-supabase.yml` runs on any push to
`main` that touches `supabase/**`. It runs the tests, including the local database checks above, then
`supabase db push --include-all`, which **also applies 091, 092 and 093** (not yet applied to the live database on purpose), plus 094 if it
has been merged. It then redeploys `record-payment` and `send-document`. Apply 091 to 093 first, or decide to ship them together, before
merging.

After deploying, no behaviour changes until a store login is marked (section 4). The Android app has to send the header and handle the
unlock flow first.
