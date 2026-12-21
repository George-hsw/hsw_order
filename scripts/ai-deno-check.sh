#!/usr/bin/env bash
# The AI edge functions run on Deno, but the app's own type-check (tsc) and the unit tests (Vitest) do not cover them: Vitest strips types and tsc only
# reads src/. This checks them the way they will really run: a Deno type-check of both entry points, then a start-up smoke test (each function boots,
# ai-chat and ai-ingest answer a CORS preflight and refuses a request with no sign-in, ai-worker refuses a missing or wrong secret).
# Needs Docker. From the repo root: bash scripts/ai-deno-check.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
ROOT="$(pwd -W 2>/dev/null || pwd)"
docker run --rm -v "$ROOT:/app" -w /app -e DENO_DIR=/tmp/deno -e NO_COLOR=1 denoland/deno:alpine sh -c '
  set -e
  deno check supabase/functions/ai-chat/index.ts supabase/functions/ai-ingest/index.ts supabase/functions/ai-worker/index.ts supabase/functions/send-push/index.ts
  echo "type-check ok"
  export SUPABASE_URL=http://127.0.0.1:9 SUPABASE_ANON_KEY=anon SUPABASE_SERVICE_ROLE_KEY=svc AI_WORKER_SECRET=right-secret
  cat > /tmp/probe.ts <<"PROBE"
const [, kind] = Deno.args.length ? ["", Deno.args[0]] : ["", "chat"]
const url = "http://127.0.0.1:8000"
// A cold container fetches the dependencies of the function before it listens, which can take well over 15 s.
let up = false
for (let i = 0; i < 1200 && !up; i++) { try { await (await fetch(url, { method: "OPTIONS" })).text(); up = true } catch { await new Promise((r) => setTimeout(r, 250)) } }
if (!up) { console.error(kind, "did not start within 5 minutes"); Deno.exit(1) }
const status = async (init: RequestInit) => { const r = await fetch(url, init); await r.text(); return r.status }
const got: Record<string, number> = kind === "chat" || kind === "ingest"
  ? { preflight: await status({ method: "OPTIONS" }), noSignIn: await status({ method: "POST", body: "{}" }) }
  : { noSecret: await status({ method: "POST" }), wrongSecret: await status({ method: "POST", headers: { "x-worker-secret": "wrong" } }) }
console.log(kind, JSON.stringify(got))
const want = kind === "chat" || kind === "ingest" ? { preflight: 200, noSignIn: 401 } : { noSecret: 401, wrongSecret: 401 }
if (JSON.stringify(got) !== JSON.stringify(want)) { console.error("expected", JSON.stringify(want)); Deno.exit(1) }
PROBE
  for f in chat ingest worker; do
    deno run -A supabase/functions/ai-$f/index.ts >/tmp/$f.log 2>&1 &
    pid=$!
    deno run -A /tmp/probe.ts $f || { echo "--- $f log"; cat /tmp/$f.log; exit 1; }
    kill $pid 2>/dev/null || true; sleep 1
  done
  echo "smoke ok"
'
