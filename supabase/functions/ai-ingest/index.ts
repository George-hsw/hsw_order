// Admin upload of procedures and manuals for the assistant to search. All the logic is in _shared/ai/ingest.ts and is tested there; this file only wires in Deno.
// It never uses the service-role key: every query runs with the caller's own token, so only an admin's writes get through Row Level Security.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors } from '../_shared/cors.ts'
import { handleIngest } from '../_shared/ai/ingest.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anon = Deno.env.get('SUPABASE_ANON_KEY')!
const asCaller = (token: string) => createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const res = await handleIngest(req, {
    getUser: async (token) => {
      const { data } = await asCaller(token).auth.getUser(token)
      return data.user?.email ? { id: data.user.id, email: data.user.email.toLowerCase() } : null
    },
    dbFor: (token) => asCaller(token),
    env: { ollamaUrl: Deno.env.get('OLLAMA_URL') || undefined, openrouterKey: Deno.env.get('OPENROUTER_API_KEY') || undefined, dataClass: Deno.env.get('AI_DATA_CLASS') === 'real' ? 'real' : 'synthetic' },
  })
  return new Response(res.body, { status: res.status, headers: { ...cors, ...Object.fromEntries(res.headers) } })
})
