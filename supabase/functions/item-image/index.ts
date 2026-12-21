// The photo of one item, read from NAV's image web service at the moment it is asked for (nothing is copied or stored).
// NAV needs its own sign-in, which a phone or browser must never hold, so the app asks here and this function asks NAV.
//   { code }  -> the picture's bytes (JPEG or PNG), or 404 when NAV has no photo for that item number or cannot be reached
// Needs secrets: DYN_IMAGES_URL (the hsw_ai_image OData service), DYN_USER and DYN_ACCESS_KEY (the NAV web service access key
// the sync uses). Without them every answer is 404 and the app shows no photos. NAV is only ever read: the one request is a GET.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors, json } from '../_shared/cors.ts'
import { imageUrl, isPicture, validImageCode } from '../_shared/itemImage.ts'

const NAV_TIMEOUT = 8000 // ms: a slow NAV means no photo, never a stuck screen
const MAX_BYTES = 5_000_000

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
    const { data: u } = await admin.auth.getUser(token)
    if (!u.user) return json({ error: 'Not signed in' }, 401)

    const b = await req.json().catch(() => ({}))
    if (!validImageCode(b.code)) return json({ error: 'Not an item number' }, 400)

    const service = Deno.env.get('DYN_IMAGES_URL') ?? ''
    const user = Deno.env.get('DYN_USER') ?? ''
    const key = Deno.env.get('DYN_ACCESS_KEY') ?? ''
    if (!service || !user || !key) return json({ error: 'Photos are not set up' }, 404)

    const res = await fetch(imageUrl(service, b.code), {
      headers: { authorization: `Basic ${btoa(`${user}:${key}`)}` },
      redirect: 'error', // the sign-in goes with the request, so it never follows NAV to another server
      signal: AbortSignal.timeout(NAV_TIMEOUT),
    })
    if (!res.ok) {
      await res.body?.cancel()
      if (res.status !== 404) console.error(`item-image: NAV answered ${res.status}`)
      return json({ error: 'No photo' }, 404)
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length > MAX_BYTES || !isPicture(bytes)) return json({ error: 'No photo' }, 404)
    // Sent as plain bytes: that is the type the app's Supabase client hands back as a Blob.
    return new Response(bytes, { headers: { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=86400' } })
  } catch (e) {
    console.error(`item-image: ${e instanceof Error ? e.message : e}`)
    return json({ error: 'No photo' }, 404)
  }
})
