# Design: safety stock, and stronger sign-in

Status: both built, both switched off by default (migrations 073 and 074). Safety stock is in the Order screen, George's draft orders, the Needs list and closures; the low-stock bell's "Low" flag is unchanged. The back-test and shadow mode below are still to do before the setting is raised above 0.

---

## Part A. Safety stock (a buffer for items whose sales jump around)

### What the order logic does today
For each store, vendor and item (`order_needs`, `ai_order_inputs`, `closure_need`, `low_stock_by_vendor`, and the Order screen's own code):

- **rate** = 0.6 x recent average (last 4 weeks) + 0.4 x long average (up to 13 weeks), after each week is capped at max(2.5 x the item's mean, 3) so one big week does not drive the order, times a store trend (0.4 to 1.3).
- **wanted** = rate x cover weeks + units already promised to customers. Cover weeks = the vendor's weeks if set (migration 072), else the store's target, else 4.
- **order** = wanted - (on hand + on order + in transit + in a draft order), rounded up to the vendor's pack size. Items that would take more than 26 weeks to sell are held back.

The only buffer is the cover weeks, the same for a steady item and an erratic one. An item that sells 2, 2, 2, 2 and one that sells 0, 0, 8, 0 both get the same cover, but the second one runs out far more often.

### Proposal
Add a buffer that grows with how erratic the item is, and only for items where the data supports it.

```
safety = z x sigma x sqrt(cover weeks)          (units)
wanted = rate x cover + safety + waiting
```

- **sigma** = standard deviation of the item's weekly units over the 13 weeks the rate uses, after the same cap the rate uses (a week counts for at most 2.5 x the item's average, or 3 units), so one freak week cannot create a huge buffer. (Built this way, not the 3-sigma limit first proposed, so the buffer and the rate are measured on exactly the same numbers.)
- **z** = how sure you want to be of not running out: 0.84 (80%), 1.04 (85%), 1.28 (90%), 1.64 (95%). One chain-wide setting for now, set by an admin; later it can differ by division or by vendor.
- **sqrt(cover)** because longer cover means more weeks of ups and downs, but they partly cancel out.
- **Guards** so it cannot do harm:
  - no buffer unless the item has at least 8 weeks of history and sells at least 0.5 a week (slow movers already use the "order one when it sells" rule);
  - the buffer is capped at 50% of rate x cover, so it can never more than raise an order by half;
  - the existing "held back if more than 26 weeks of stock" rule still runs after it;
  - z = 0 means exactly today's behaviour, and it ships at 0.

### Where it has to change (all together, or the screens disagree)
`order_needs`, `ai_order_inputs`, `closure_need`, `low_stock_by_vendor` (so the bell and Needs agree on what is low) and the TypeScript order rules behind the Order screen. There is already a parity test between the database and TypeScript versions for the rate; the buffer joins it. Setting: one new admin setting (a row in `ai_settings`-style table, or `app_settings` if one exists), read by all of them, with the Order screen showing "includes a buffer of N" per line so nobody wonders where the number came from.

### How to prove it helps before anyone relies on it (the important part)
1. **Back-test on real history, read-only.** For the last 26 weeks replay the rule week by week for each store and item: how often would stock have hit zero while the item was selling, and how many extra units would have been held, for z = 0, 0.84, 1.04, 1.28, 1.64. Pick the z where fewer sell-outs cost an acceptable amount of extra stock. This needs a read-only copy of the real data (the same dry run already planned).
2. **Shadow mode.** Ship with z = 0 but show the "with buffer" quantity next to the normal one for admins only, for two to four weeks, and compare with what stores actually ordered and what sold.
3. **Then switch on for one store**, then all, with the setting as the kill switch.

### Decisions needed from you
1. Target: 85% or 90% to start, or let the back-test choose?
2. Should stores see the buffer line, or only admins?
3. Should costly or bulky vendors (long lead times, big pack sizes) get a lower z, to avoid over-ordering?

Risks: more stock held (cash and floor space) is the price of fewer sell-outs; short history makes sigma unreliable (hence the 8-week guard); seasonal items will look erratic and may be over-buffered (the back-test shows how much).

---

## Part B. Stronger sign-in

### Where it stands
Password only. Public sign-up is off; the admin creates each login (`manage-user`) with a random temporary password the person must change. Idle sign-out after 2 hours, "sign out of every device", and flagged sign-ins (new device, overnight, bursts) reach the admin. Concern on record: store logins could be shared with suppliers. MFA was deliberately parked ("keep for last").

### What Supabase gives us (checked in its docs)
- **Authenticator app codes (TOTP)** and phone-text codes as a second step; sessions carry an `aal1` or `aal2` level in the token, and database rules can require `aal2` with a *restrictive* policy. No recovery codes are provided: Supabase recommends a second, backup factor.
- **Email codes** as a way to sign in (6 digits, valid for 10 minutes, already configured). These count as a first step, not a second factor on top of a password.
- **Sign in with Microsoft (Entra ID)**, so people use their work Microsoft account. Needs an app registration by whoever runs your Microsoft 365 tenant.
- Supabase's built-in email sender is only meant for testing and is tightly limited, so email codes at scale need your own sender (Resend is already used for documents). Confirm the exact limits in the dashboard before relying on this.

### Options
| | What it stops | Cost to you | Weakness |
|---|---|---|---|
| **1. Email code after the password** | someone with only the password | one extra step each sign-in, or once per new device | only as good as the mailbox: useless if a store shares one mailbox, or if the supplier reads it |
| **2. Email code instead of a password** | password sharing and stolen passwords | no passwords to manage or reset | anyone who can read the inbox can sign in |
| **3. Authenticator app (TOTP)** | password theft, and sharing (the code lives on one phone) | set up once per person, lost-phone recovery | people change phones; needs a recovery process |
| **4. Microsoft sign-in** | everything above in one, using your existing Microsoft security (its MFA, conditional access, instant removal when someone leaves) | IT sets up an app registration; staff without a work Microsoft account need one | depends on IT, and on every person having their own account |

### Recommendation: phased
- **Phase 0, prerequisites (no code):** one real person per login with their own work email (no shared store mailboxes); set up our own email sender for sign-in emails; keep at least two admins so one lost phone never locks the business out.
- **Phase 1, admins, operations and area managers: require an authenticator app (option 3).** These accounts see cost, GP and everyone's data. Enforced in the database with a restrictive rule on `aal2` for those roles (so it holds even if someone bypasses the screen), plus an enrolment screen, a code step at sign-in, and an admin "reset this person's second step" action in `manage-user`. Also require a second (backup) factor for admins.
- **Phase 2, everyone else: an email code on a new device only** (option 1, remembered for 30 days per device), tied to the device flags that already exist. This directly targets the supplier-using-a-store-login case, because a new device needs a code sent to that person's own mailbox.
- **Phase 3, evaluate Microsoft sign-in (option 4)** with IT. If it works for your tenant it can replace phases 1 and 2 with something stronger and cheaper to run; try it on admins first.

### What must be tested first
The database change touches how every table decides who may read it (`role_in()`, `in_any_store()` and friends). Your own notes say untested access-control SQL here is high risk. So: scratch database tests, then the pilot project, with an "enforce" switch per role and the main admin always exempt until proven, before anything touches the real project.

### Things that could go wrong, and the answer
- *Lost phone:* admin removes the factor; the person re-enrols. Two admins always, so an admin can reset the other.
- *Temporary-password flow:* the forced password change stays first; enrolment comes straight after.
- *Idle sign-out and "sign out everywhere":* unchanged; both simply return the person to the code step.
- *George (AI assistant):* runs on the person's own token, so it inherits the `aal2` rule with no extra work.
- *Staff without a smartphone:* option 1 (email code) covers them.

### Decisions needed from you
1. Does every person have their own work email today, or do stores share mailboxes?
2. Do you want Phase 1 (authenticator app) for admins and managers first? (Recommended.)
3. Is your Microsoft 365 tenant something IT can set an app registration up for?
4. For stores: email code on a new device only, or on every sign-in?
