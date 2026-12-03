// Staff logins on a shared store device (100_staff_logins.sql). The functions that use the service role bypass the database's own check,
// so they ask the database here: is the caller a store login, and if so, which staff member has unlocked it (header x-staff-session)?
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const STAFF_HEADER = 'x-staff-session'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The staff session id the app sent, or null when it is missing or not a session id. */
export function staffSessionOf(req: Request): string | null {
  const v = (req.headers.get(STAFF_HEADER) ?? '').trim()
  return UUID.test(v) ? v : null
}

export type Staff = { id: string; storeId: string; name: string }
export type StaffCheck = { ok: true; staff: Staff | null } | { ok: false; status: number; code: string; error: string }

/** The rule, on its own so it can be tested: a personal login needs no staff; a store login needs a live session for the document's store. */
export function staffDecision(storeAccount: boolean, live: Staff | null, docStore: string): StaffCheck {
  if (!storeAccount) return { ok: true, staff: null }
  if (!live) return { ok: false, status: 403, code: 'staff_session_required', error: 'Unlock with your staff ID and passcode first.' }
  if (live.storeId !== docStore) return { ok: false, status: 403, code: 'staff_wrong_store', error: 'This staff session belongs to another store.' }
  return { ok: true, staff: live }
}

/** Looks the caller and their staff session up (and keeps the session alive), then applies staffDecision. */
export async function staffCheck(admin: SupabaseClient, userId: string, req: Request, docStore: string): Promise<StaffCheck> {
  const { data: me, error: meError } = await admin.from('app_users').select('is_store_account').eq('user_id', userId).maybeSingle()
  if (meError) throw meError
  const storeAccount = !!me?.is_store_account
  let live: Staff | null = null
  const session = storeAccount ? staffSessionOf(req) : null
  if (session) {
    const { data, error } = await admin.rpc('staff_session_for', { p_user: userId, p_session: session })
    if (error) throw error
    const row = (data as { staff_id: string; store_id: string; staff_name: string }[] | null)?.[0]
    if (row) live = { id: row.staff_id, storeId: row.store_id, name: row.staff_name }
  }
  return staffDecision(storeAccount, live, docStore)
}
