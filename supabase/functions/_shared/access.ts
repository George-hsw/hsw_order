// Who is calling, and what may they touch? The same rules as the database (role_in), for the functions
// that use the service role and so bypass Row Level Security.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { ADMIN_EMAIL } from './cors.ts'

export type StoreRole = 'manager' | 'staff'
/** What the caller may do in each store they belong to. admin: every store. */
export interface Access { admin: boolean; stores: Record<string, StoreRole> }

/** The sign-in level written into the token ("aal1" password only, "aal2" password plus the app code). The caller's token was already verified with getUser, so this only reads it. */
export function aalOf(token: string): string {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)))
    return typeof claims.aal === 'string' ? claims.aal : 'aal1'
  } catch { return 'aal1' }
}

/** The same rule as the database (mfa_pass, mfa_pass_owner): while two-step sign-in is on, the powerful rights need the app code. The owner is exempt in "on" only while none is set up. */
export function mayUseAdminRights(p: { mode: string; aal: string; owner: boolean; enrolled: boolean }): boolean {
  if (p.mode !== 'on' && p.mode !== 'strict') return true
  if (p.aal === 'aal2') return true
  return p.owner && p.mode === 'on' && !p.enrolled
}

async function adminRightsOk(admin: SupabaseClient, userId: string | undefined, aal: string | undefined, owner: boolean): Promise<boolean> {
  if (aal === undefined) return true // a caller that has not been updated to pass the token level: unchanged behaviour
  const { data: row } = await admin.from('auth_settings').select('value').eq('key', 'mfa_mode').maybeSingle()
  const mode = typeof row?.value === 'string' ? row.value : 'off'
  if (mode === 'off' || aal === 'aal2') return true
  let enrolled = false
  if (owner && userId) {
    const { data } = await admin.auth.admin.mfa.listFactors({ userId })
    enrolled = (data?.factors ?? []).some((f) => f.status === 'verified')
  }
  return mayUseAdminRights({ mode, aal, owner, enrolled })
}

/** null = this person may not use the app (unknown, or turned off). Pass aal (from aalOf) so the two-step rule applies; admins on a password-only session fall back to their store rights. */
export async function accessOf(admin: SupabaseClient, userId: string | undefined, email: string, aal?: string): Promise<Access | null> {
  const stores: Record<string, StoreRole> = {}
  if (email === ADMIN_EMAIL && await adminRightsOk(admin, userId, aal, true)) return { admin: true, stores: {} }
  if (userId) {
    const { data: person } = await admin.from('app_users').select('active,is_admin,must_change_password').eq('user_id', userId).maybeSingle()
    if (person) {
      if (!person.active || person.must_change_password) return null // a temporary password: no access until they choose their own
      if (person.is_admin && await adminRightsOk(admin, userId, aal, false)) return { admin: true, stores: {} } // made an admin by the main admin
      const { data: mine } = await admin.from('store_members').select('store_id,role,stores(active)').eq('user_id', userId)
      for (const m of mine ?? []) if ((m.stores as { active: boolean } | null)?.active) stores[m.store_id] = m.role as StoreRole
    }
  }
  return Object.keys(stores).length ? { admin: false, stores } : null
}

type Doc = { store_id: string; created_by: string | null }

/** Admin: any document. Manager and Store: any document in their own store. */
export function canActOnDoc(a: Access | null, doc: Doc, _email: string): boolean {
  return !!a && (a.admin || !!a.stores[doc.store_id])
}

/** Anyone who works in the store, and the admin, can record a deposit or payment on its documents. */
export function canTakePayment(a: Access | null, doc: Doc): boolean {
  return !!a && (a.admin || !!a.stores[doc.store_id])
}

/** The people who run a store: its active managers. Payment notices and copies go to them, so there is no separate owner email to keep in step. */
export async function managerEmails(admin: SupabaseClient, storeId: string): Promise<string[]> {
  const { data } = await admin.from('store_members').select('app_users(email,active)').eq('store_id', storeId).eq('role', 'manager')
  return (data ?? [])
    .map((m) => m.app_users as unknown as { email: string; active: boolean } | null)
    .filter((p): p is { email: string; active: boolean } => !!p && p.active)
    .map((p) => p.email.toLowerCase())
}
