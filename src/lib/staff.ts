// Staff logins on a shared store device: the client side of 100_staff_logins.sql (see docs/staff-logins.md).
// The database makes every decision; these mirror its rules so the app can say what is wrong before asking it.

/** Sent on every request (database and edge functions) while a staff member has the device unlocked. */
export const STAFF_SESSION_HEADER = 'x-staff-session'

export const isStaffCode = (s: string): boolean => /^[0-9]{4}$/.test(s)
export const isPasscode = (s: string): boolean => /^[0-9]{6}$/.test(s)

/** Too easy to guess: one digit six times, or a straight run up or down (123456, 654321). The same rule as staff_passcode_weak. */
export const isWeakPasscode = (s: string): boolean => /^([0-9])\1{5}$/.test(s) || '0123456789'.includes(s) || '9876543210'.includes(s)

/** What staff_unlock returns. */
export type UnlockResult =
  | { ok: true; session_id: string; staff_id: string; name: string; store_id: string; idle_expires_at: string; expires_at: string }
  | { ok: false; error: 'invalid' | 'inactive' }
  | { ok: false; error: 'locked'; locked_until: string }
  | { ok: false; error: 'too_many_attempts'; retry_after: string }

/** What staff_session_touch returns. */
export type TouchResult =
  | { ok: true; staff_id: string; name: string; store_id: string; idle_expires_at: string; expires_at: string }
  | { ok: false; error: 'expired' }

/** Error codes the database raises (error.code from supabase-js). */
export const STAFF_ERRORS = {
  HSW01: 'staff_session_required', // missing, idle 5 minutes, past 12 hours, locked, or the staff member was turned off: show the unlock screen
  HSW02: 'staff_wrong_store', //      the session is for another of this login's stores
  HSW03: 'not_on_store_device', //    outside Customer order, Labels, Stock take and Price check
  HSW04: 'invalid_input', //          staff ID, name or passcode refused when adding or resetting (message says why)
  HSW05: 'staff_id_taken', //         that staff ID is already used in this store
  HSW06: 'two_step_required', //      two-step is on and this token has not passed it: show the two-step screen
  HSW07: 'store_login_is_manager', // the store login has the manager permission in this store: the admin must set it to Store (staff)
} as const
