// Push notifications through Firebase Cloud Messaging (HTTP v1). Pure helpers, tested: checking a push's fields, the FCM message, the signed
// sign-in token Google asks for (a JWT signed with the service account's key, RS256, Web Crypto only), and what an FCM answer means.
// No imports, so it runs the same in Deno (send-push) and in Vitest.

/** The bell's groups the Android app has a channel for (domain/Push.kt), and Reminders, which it does not have yet (held back by default). */
export const PUSH_GROUPS = ['Customers', 'Orders', 'Stock', 'Money', 'Admin', 'Security', 'Reminders'] as const
/** The views a tap may open (the Android app's list; anything else opens nothing there). */
export const PUSH_VIEWS = ['new', 'docs', 'reports', 'tansel', 'order', 'orders', 'transfers', 'closures', 'holds', 'count', 'counts', 'price', 'labels', 'sales', 'analytics', 'stores', 'users'] as const

export interface PushPayload { title: string; body?: string; group: string; view?: string; storeId?: string; vendor?: string; show?: string }
export type PushData = Record<string, string>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A dollar amount: a push shows on the lock screen, so it never carries one. */
const MONEY = /\$\s?\d/

/** The push's fields as FCM data (all strings), or why it cannot be sent. Unknown fields are dropped. */
export function pushData(p: unknown): { data: PushData } | { error: string } {
  const x = (p ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const title = str(x.title).slice(0, 200)
  const body = str(x.body).slice(0, 500)
  const group = str(x.group)
  if (!title) return { error: 'A push needs a title' }
  if (!(PUSH_GROUPS as readonly string[]).includes(group)) return { error: `Unknown group: ${group || '(none)'}` }
  if (MONEY.test(title) || MONEY.test(body)) return { error: 'A push must not show an amount' }
  const data: PushData = { title, body, group }
  const view = str(x.view)
  if (view) {
    if (!(PUSH_VIEWS as readonly string[]).includes(view)) return { error: `Unknown view: ${view}` }
    data.view = view
    const storeId = str(x.storeId)
    if (storeId) { if (!UUID.test(storeId)) return { error: 'storeId is not a store id' }; data.storeId = storeId }
    const vendor = str(x.vendor).slice(0, 40)
    if (vendor) data.vendor = vendor
    const show = str(x.show)
    if (show === 'low' || show === 'new') data.show = show
  }
  return { data }
}

/** One FCM v1 message: data only, so the app draws every push the same way; high priority so it arrives while the phone sleeps. */
export function fcmMessage(token: string, data: PushData) {
  return { message: { token, data, android: { priority: 'high' as const, ttl: '86400s' } } }
}

export interface ServiceAccount { project_id: string; client_email: string; private_key: string; token_uri?: string }

/** Reads the FCM_SERVICE_ACCOUNT secret (the service account's JSON key file), or null when it is missing or not one. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw) return null
  try {
    const j = JSON.parse(raw)
    if (typeof j?.project_id !== 'string' || typeof j?.client_email !== 'string' || typeof j?.private_key !== 'string') return null
    if (!j.private_key.includes('PRIVATE KEY')) return null
    return { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key, token_uri: typeof j.token_uri === 'string' ? j.token_uri : undefined }
  } catch { return null }
}

export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'

/** What the sign-in token says: who (the service account), for what (sending FCM messages), and for one hour from now (seconds). */
export function jwtClaims(sa: ServiceAccount, nowSec: number) {
  return { iss: sa.client_email, scope: FCM_SCOPE, aud: sa.token_uri || GOOGLE_TOKEN_URI, iat: nowSec, exp: nowSec + 3600 }
}

const b64url = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const b64urlText = (text: string) => b64url(new TextEncoder().encode(text))

/** The PEM private key from the service account, ready to sign with. */
export async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '')
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
}

/** The signed JWT (RS256) Google exchanges for an access token. */
export async function signJwt(claims: Record<string, unknown>, key: CryptoKey): Promise<string> {
  const unsigned = `${b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlText(JSON.stringify(claims))}`
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)))
  return `${unsigned}.${b64url(sig)}`
}

/**
 * What an FCM answer that was not a success means. `drop`: the token is dead (the app was removed, or the token was never FCM's), so it is
 * turned off. A bad message or an outage is not the token's fault, so the token is kept.
 */
export function fcmFailure(status: number, bodyText: string): { drop: boolean; error: string } {
  let code = '', message = ''
  try {
    const e = JSON.parse(bodyText)?.error
    message = typeof e?.message === 'string' ? e.message : ''
    const detail = Array.isArray(e?.details) ? e.details.find((d: { errorCode?: unknown }) => typeof d?.errorCode === 'string') : null
    code = detail?.errorCode ?? (typeof e?.status === 'string' ? e.status : '')
  } catch { /* not JSON: the status says enough */ }
  const error = `${status} ${code || 'error'}${message ? `: ${message}` : ''}`.slice(0, 300)
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return { drop: true, error }
  if (code === 'INVALID_ARGUMENT' && /registration token/i.test(message)) return { drop: true, error }
  return { drop: false, error }
}

export interface Device { token: string; user_id: string }
export interface Outcome { user_id: string; ok: boolean; devices: number; error: string | null }

/**
 * Sends to every device and works out, for each person, whether it reached at least one of their phones, and which tokens to turn off.
 * `send` makes one FCM call; it is passed in so this can be tested. A few calls at a time, so a big store does not hit FCM all at once.
 */
export async function sendAll(users: string[], devices: Device[], send: (token: string) => Promise<{ status: number; body: string }>, batch = 10) {
  const results: { d: Device; ok: boolean; drop: boolean; error: string | null }[] = []
  for (let i = 0; i < devices.length; i += batch) {
    const part = devices.slice(i, i + batch)
    results.push(...await Promise.all(part.map(async (d) => {
      try {
        const r = await send(d.token)
        if (r.status >= 200 && r.status < 300) return { d, ok: true, drop: false, error: null }
        const f = fcmFailure(r.status, r.body)
        return { d, ok: false, drop: f.drop, error: f.error }
      } catch (e) {
        return { d, ok: false, drop: false, error: String(e).slice(0, 300) }
      }
    })))
  }
  const outcomes: Outcome[] = users.map((u) => {
    const mine = results.filter((r) => r.d.user_id === u)
    const ok = mine.some((r) => r.ok)
    return { user_id: u, ok, devices: mine.filter((r) => r.ok).length, error: ok ? null : mine.length ? (mine.find((r) => r.error)?.error ?? 'failed') : 'No phone registered' }
  })
  return { outcomes, drop: results.filter((r) => r.drop).map((r) => r.d.token) }
}

/** Compares two secrets in time that does not depend on how many leading characters match. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}
