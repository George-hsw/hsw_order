# Push notifications (Android)

The server side of push notifications to the HSW Orders Android app, through Firebase Cloud Messaging (FCM HTTP v1).
It is **off** until you switch it on, and it sends nothing until the secrets below exist.

- `supabase/migrations/094_push_devices.sql`: the tables, the triggers, the scheduled jobs and the switch.
- `supabase/functions/send-push`: sends to FCM. Called by the database only, never by the app.
- `supabase/functions/_shared/push.ts`: the payload check, the Google sign-in token and FCM error handling (tests in `push.test.ts`).
- `ai/tests/push.sql`: database tests (who hears what, nobody hears twice, nobody reads another's token), run by `bash ai/tests/run-local.sh`.

## What sends a push, and to whom

The same rules as the notification bell. Nobody is sent a push about something they did themselves (store logins excepted, see below). Nobody without a phone registered is sent one. Nobody is sent one for a notice they have hidden in the bell. Nobody is sent the same push twice.

| Event | When | Who | Phone channel, tap opens |
|---|---|---|---|
| Stock transfer (or request to order items) sent to a store | as it is sent | the store's people | Stock, Transfers at that store |
| A store accepts, declines or receives a transfer | as it happens | operations people and admins | Stock, Closures |
| Customer order waiting to be ordered (with at least one item code) | as it is saved, or set back to To order | the store's people | Customers, Order on the first item's vendor (or Documents) |
| An invoice goes overdue | daily, about 9 am Sydney | the store's people (one push per store, when a newer invoice goes overdue) | Invoices, Documents |
| Order copied for NAV 2+ days ago, not marked ordered | daily | the store's people | Orders, Order on that vendor |
| NAV sync failed for a store | as it fails, at most once a day per store | admins | Admin, Stores |
| George reminder falls due | every 5 minutes | the reminder's owner | **held back by default** (see below) |

"The store's people" means active members of that store who have chosen their own password (`store_members`, as `role_in`). Admins see every store in the bell, but only as a summary, so they are not sent each store's pushes.

### Store logins (shared store devices)

These come from the `staff-logins` branch (migration 095, `app_users.is_store_account`). Migration 094 looks the column up each time it sends a push, so it works whether or not 095 exists, and in either order. Without the column, nobody is a store login.

A store device can open only Customer order, Labels, Stock take and Price check. So store logins are treated like this:

| Push | Store login gets it? | Tap opens |
|---|---|---|
| Customer order waiting | yes | Documents (`docs`) at that store, not Order |
| Invoice overdue | yes | Documents (`docs`), as for everyone |
| Stock transfer sent | **no**: the device cannot open Transfers, and the store's own people are told | |
| Order copied, not ordered | **no**: the device cannot open Order | |
| Store's answer, failed sync | never: a store login is never operations or an admin | |
| Reminder | in practice never: George is off for store logins | |

Store logins go in a separate send-push call with their own payload, so a personal login's push is unchanged.

- **The device that made the change also gets the push.** Normally the person who caused a push is not sent it. For a store login that is not done, because other tills signed in as the same store login need to hear. The database only knows which login made the change, not which phone, so the phone that made it hears too. A personal login who causes a push is still left out.
- **A store login cannot hide a push.** Store logins cannot write `notice_dismissals` (095 refuses it), so they get every push of the kinds above, even ones a person would have hidden in the bell. This is accepted.

A push shows on the lock screen, so it never carries prices, amounts, customer names, a decline reason or a reminder's words. For example: "Stock transfer from Bravo to copy", "2 items, 5 units to receive at Alpha. Copy it into NAV, then mark it done." The send-push function refuses any push with a dollar amount in it.

Not pushed (the bell works these out from many rows, not from one change): low stock, items to order, new items, stores not refreshed, Sales weeks not loaded, and security findings.

**Reminders are held back** (`off_kinds = '{reminder}'`). The Android app has no Reminders channel yet (its `PUSH_GROUPS` would drop the push), and it already shows a local notification on the phone that saved the reminder, so that phone would show it twice. Turn the kind on only after the app handles both.

## How it works

1. A trigger (or the scheduled job) works out who should hear, then calls `push_notify`.
2. `push_notify` checks the switch, leaves out the people above, and writes one `push_log` row per person (`user_id, kind, ref`, unique). That row is how a push is never sent twice: a second attempt for the same `ref` finds the row and sends nothing. It then calls send-push through `pg_net`, after the change commits.
3. send-push checks the shared secret, reads those people's enabled phones from `push_devices`, signs in to Google with the service account, and sends each phone a data-only FCM message: `title, body, group, view, storeId, vendor, show`. It turns off tokens FCM reports as gone (`UNREGISTERED`, `SENDER_ID_MISMATCH`, or an invalid registration token), and writes `ok`, `devices`, `error` and `sent_at` back to `push_log`.

A push can never break the change that caused it. If anything fails, the database logs a warning and the change is saved as normal.

The phone registers itself with `register_push_device(p_token, p_platform, p_app_version)` after sign-in and whenever FCM gives it a new token. It removes itself with `unregister_push_device(p_token)` on sign-out. A token registered by another login moves to whoever signed in last, and each person keeps at most 10 phones. People can see and remove only their own phones. Only admins can read `push_log` and `push_settings`.

## What you need to do

### 1. Firebase

1. Go to <https://console.firebase.google.com> and create a project (for example "HSW Orders"). Google Analytics is not needed.
2. Add an Android app. The package name is `au.com.hsw.orders`. Add the release SHA-256 fingerprint:
   `1B:1C:EC:57:EA:D1:FF:86:04:0D:F6:3F:44:3D:53:A9:88:6C:04:AE:B4:83:9E:81:69:90:B1:65:D5:8F:B2:64`
3. Download `google-services.json`. It goes in the Android repo's `app/` folder, together with the Firebase Gradle plugin and `firebase-messaging` (see the Android repo's PARITY.md, "Push notifications"). Do not commit it if that repo is public.
4. In **Project settings > Cloud Messaging**, check that **Firebase Cloud Messaging API (V1)** is enabled.
5. In **Project settings > Service accounts**, click **Generate new private key**. This downloads a JSON file. Treat it like a password: never commit it, email it or paste it in chat. Delete the download once it is stored in step 2.

### 2. Supabase secrets

In the Supabase dashboard, open **Edge Functions > Secrets** (or use the CLI) and add:

- `FCM_SERVICE_ACCOUNT`: the whole contents of the JSON key file.
- `PUSH_SECRET`: a long random string, for example the output of `openssl rand -hex 32`.

With the CLI: `supabase secrets set FCM_SERVICE_ACCOUNT="$(cat key.json)" PUSH_SECRET=<the random string>`

Then, in the **SQL editor**, give the database the address and the same secret (Vault keeps them encrypted):

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-push', 'push_url');
select vault.create_secret('<the same PUSH_SECRET>', 'push_secret');
```

### 3. Deploying

Merging this branch into `main` runs `.github/workflows/deploy-supabase.yml`. It applies the migrations and deploys `send-push` (with `--no-verify-jwt`, because the function checks the secret itself).

**Merging also applies migrations 091, 092 and 093.** They are in the repo but have not been applied to the live database yet. Make sure you want those live before you merge.

Migration 094 is safe to apply on its own: push starts switched off, and with no Vault secrets nothing is ever sent. It also schedules two `pg_cron` jobs, `push-reminders` (every 5 minutes) and `push-daily` (23:00 UTC). These do nothing while push is off.

### 4. Testing safely with one phone

1. Install an Android build with the real registrar and sign in as yourself. In the SQL editor, check that your phone is there:
   `select user_id, platform, app_version, last_seen_at, enabled from push_devices;`
2. Send yourself a test directly. This skips the switch and is logged as kind `test`:
   ```sh
   curl -X POST https://<project-ref>.supabase.co/functions/v1/send-push \
     -H "x-push-secret: <PUSH_SECRET>" -H "content-type: application/json" \
     -d '{"users":["<your user id>"],"payload":{"title":"Test push","body":"From HSW Orders","group":"Stock","view":"transfers"}}'
   ```
   The answer is `{"sent":1,"people":1,"dropped":0}` when it worked. If it did not, check `select * from push_log order by created_at desc limit 5;` and the send-push logs.
3. Switch on for yourself only:
   `update push_settings set enabled = true, only_user = '<your user id>';`
   Every event is now pushed to you alone, and only if the event would reach you: for example, a customer order in a store you are a member of, created by someone else. Check `push_log` after each one. If a database call to send-push failed, it shows in `select * from net._http_response order by created desc limit 5;`.
4. When you are happy, switch on for everyone: `update push_settings set only_user = null;`

### 5. Turning it off

- **Straight away, everything:** `update push_settings set enabled = false;`
- **One kind only:** `update push_settings set off_kinds = '{reminder,overdue}';`. The kinds are `transfer_sent`, `transfer_answer`, `customer_order`, `overdue`, `copied_order`, `sync_failed` and `reminder`.
- **Completely:** also delete the Vault secrets (`delete from vault.secrets where name in ('push_url','push_secret');`) and stop the jobs (`select cron.unschedule('push-reminders'); select cron.unschedule('push-daily');`).
- **One phone:** `update push_devices set enabled = false where user_id = '<id>';`. Signing out of the app removes it too.

`push_log` keeps 90 days. The daily job clears older rows.
