#!/usr/bin/env bash
# Puts the AI branch onto the PILOT Supabase project, using the Supabase CLI inside a Linux container (the Windows program is blocked on this machine).
# Secrets come from .env.supabase (git-ignored; start from ai/pilot/supabase.env.example). Nothing here ever prints a secret.
#
#   bash scripts/pilot-supabase.sh push      apply every migration in supabase/migrations to the pilot database, byte for byte
#   bash scripts/pilot-supabase.sh deploy    deploy ai-chat, ai-ingest, ai-worker and manage-user
#   bash scripts/pilot-supabase.sh secrets   set the function secrets (NVIDIA key, OpenRouter key if given, worker secret, data class) from .env.supabase
#
# Needs Docker. The first run downloads the CLI inside the container, which takes a minute.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
[ -f .env.supabase ] || { echo "Create .env.supabase first (see ai/pilot/supabase.env.example)." >&2; exit 1; }
set -a; . ./.env.supabase; set +a
: "${PROJECT_REF:?PROJECT_REF is missing in .env.supabase}"
# Safety: this script only ever aims at the pilot project named in .env.supabase, and refuses the live one if its ref is ever put in a file here.
[ "$PROJECT_REF" = "zbsgrealzuttygdyvuzd" ] || { echo "PROJECT_REF is not the pilot project. Stopping." >&2; exit 1; }

cli() {
  docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/app" -w /app \
    -e SUPABASE_ACCESS_TOKEN -e SUPABASE_DB_PASSWORD -e SUPABASE_YES=1 \
    node:22 npx --yes supabase@3.4.0 "$@"
}

case "${1:-}" in
  push)
    : "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is missing in .env.supabase}" "${SUPABASE_DB_PASSWORD:?SUPABASE_DB_PASSWORD is missing in .env.supabase}"
    cli db push --remote="$PROJECT_REF" --password "$SUPABASE_DB_PASSWORD" --include-all --yes
    ;;
  deploy)
    : "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is missing in .env.supabase}"
    for f in ai-chat ai-ingest ai-worker manage-user; do
      echo "Deploying $f"
      cli functions deploy "$f" --project-ref "$PROJECT_REF" --no-verify-jwt --use-api --yes
    done
    ;;
  secrets)
    # The pilot holds only made-up data, so it can be put in the real-data setting to test exactly the models and privacy settings production would use:
    #   AI_DATA_CLASS=real bash scripts/pilot-supabase.sh secrets      (and a plain run puts it back to synthetic)
    DATA_CLASS="${AI_DATA_CLASS:-synthetic}"; [ "$DATA_CLASS" = "real" ] || [ "$DATA_CLASS" = "synthetic" ] || { echo "AI_DATA_CLASS must be synthetic or real." >&2; exit 2; }
    : "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is missing in .env.supabase}" "${NVIDIA_API_KEY:?NVIDIA_API_KEY is missing in .env.supabase}" "${AI_WORKER_SECRET:?AI_WORKER_SECRET is missing in .env.supabase}"
    cli secrets set --project-ref "$PROJECT_REF" "NVIDIA_API_KEY=$NVIDIA_API_KEY" "AI_WORKER_SECRET=$AI_WORKER_SECRET" "AI_DATA_CLASS=$DATA_CLASS"
    # OpenRouter is opt-in: only with SET_OPENROUTER=1 and the key in .env.supabase (never printed). A plain run leaves whatever is already set alone.
    if [ "${SET_OPENROUTER:-}" = "1" ] && [ -n "${OPENROUTER_API_KEY:-}" ]; then cli secrets set --project-ref "$PROJECT_REF" "OPENROUTER_API_KEY=$OPENROUTER_API_KEY"; fi
    ;;
  *)
    echo "Usage: bash scripts/pilot-supabase.sh push | deploy | secrets" >&2; exit 2
    ;;
esac
