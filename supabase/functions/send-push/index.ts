// Sends a push notification to people's Android phones through Firebase Cloud Messaging (HTTP v1). Called only by the server, never by the app:
// the database (push_notify, through pg_net) with the shared secret in PUSH_SECRET as the x-push-secret header, or a person with the service role
// key (testing). It is told who and what; it reads their enabled phones, sends, turns off tokens FCM no longer knows, and records the outcome in
// push_log. A direct call (no kind) is recorded as kind "test" and ignores the push_settings switch, so one phone can be tried before switching on.
//
// Secrets: FCM_SERVICE_ACCOUNT (the Firebase service account's JSON key, whole) and PUSH_SECRET. Without the first, nothing is sent and
// push_log says so.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { fcmMessage, importKey, jwtClaims, parseServiceAccount, pushData, sameSecret, sendAll, signJwt, GOOGLE_TOKEN_URI, type Device, type ServiceAccount } from '../_shared/push.ts'

const MAX_USERS = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

// Google's access token lasts an hour; it is kept while this copy of the function is warm and fetched again a minute before it runs out.
let cached: { token: string; until: number; who: string } | null = null
async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (cached && cached.who === sa.client_email && cached.until > now + 60) return cached.token
  const jwt = await signJwt(jwtClaims(sa, now), await importKey(sa.private_key))
  const r = await fetch(sa.token_uri || GOOGLE_TOKEN_URI, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || typeof j.access_token !== 'string') throw new Error(`Google sign-in failed (${r.status})`)
  cached = { token: j.access_token, until: now + (Number(j.expires_in) || 3600), who: sa.client_email }
  return cached.token
}

function allowed(req: Request): boolean {
  const secret = Deno.env.get('PUSH_SECRET') ?? ''
  if (secret && sameSecret(req.headers.get('x-push-secret') ?? '', secret)) return true
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  return !!service && !!bearer && sameSecret(bearer, service)
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Not allowed', { status: 405 })
  if (!allowed(req)) return new Response('Not allowed', { status: 401 })

  const body = await req.json().catch(() => null) as { users?: unknown; kind?: unknown; ref?: unknown; payload?: unknown } | null
  const users = Array.isArray(body?.users) ? [...new Set(body!.users.filter((u): u is string => typeof u === 'string' && UUID.test(u)))] : []
  if (!users.length) return reply({ error: 'No people to send to' }, 400)
  if (users.length > MAX_USERS) return reply({ error: `At most ${MAX_USERS} people at a time` }, 400)
  const checked = pushData(body?.payload)
  if ('error' in checked) return reply({ error: checked.error }, 400)
  const kind = typeof body?.kind === 'string' && body.kind.trim() ? body.kind.trim().slice(0, 40) : 'test'
  const ref = typeof body?.ref === 'string' && body.ref.trim() ? body.ref.trim().slice(0, 200) : `test:${crypto.randomUUID()}`

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const record = async (rows: { user_id: string; ok: boolean; devices: number; error: string | null }[]) => {
    const at = new Date().toISOString()
    const { error } = await db.from('push_log').upsert(rows.map((r) => ({ ...r, error: r.error?.slice(0, 500) ?? null, kind, ref, sent_at: at })), { onConflict: 'user_id,kind,ref' })
    if (error) console.error('[push] log failed', error.message)
  }

  const sa = parseServiceAccount(Deno.env.get('FCM_SERVICE_ACCOUNT'))
  if (!sa) {
    await record(users.map((u) => ({ user_id: u, ok: false, devices: 0, error: 'FCM is not set up (FCM_SERVICE_ACCOUNT)' })))
    return reply({ error: 'FCM is not set up' }, 503)
  }

  const { data: devices, error } = await db.from('push_devices').select('token,user_id').in('user_id', users).eq('enabled', true)
  if (error) {
    await record(users.map((u) => ({ user_id: u, ok: false, devices: 0, error: 'Could not read phones' })))
    return reply({ error: 'Could not read phones' }, 500)
  }

  let token: string
  try { token = await accessToken(sa) } catch (e) {
    await record(users.map((u) => ({ user_id: u, ok: false, devices: 0, error: String(e) })))
    return reply({ error: String(e) }, 502)
  }
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`
  const { outcomes, drop } = await sendAll(users, (devices ?? []) as Device[], async (t) => {
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(fcmMessage(t, checked.data)) })
    return { status: r.status, body: await r.text() }
  })

  if (drop.length) {
    const { error: e } = await db.from('push_devices').update({ enabled: false }).in('token', drop)
    if (e) console.error('[push] could not turn off dead tokens', e.message)
  }
  await record(outcomes)
  const sent = outcomes.filter((o) => o.ok).length
  console.log(`[push] ${kind} ${ref}: ${sent}/${users.length} people, ${drop.length} dead tokens turned off`)
  return reply({ sent, people: users.length, dropped: drop.length })
})
