#!/usr/bin/env bash
# Runs the SAME dataset, fixture, tools, permissions and strict-2 scoring under each planning mode, so the modes can be compared like for like. Local only: disposable database, no paid provider.
#   A  deterministic routing and typed planning only            (UNDERSTAND=off)
#   B  model-first understanding step on, as production runs it (UNDERSTAND=on)
#   C  structured semantic planning: the model writes a validated BusinessRequest, code resolves it (PLANNER=C)
# Anything the model's request cannot be validated for falls back to mode A and is recorded (planner_fallback in the trace). With --provider mock the stand-in model never writes a
# request, so C measures the fallback path and the plumbing, not understanding: only a real model (local or hosted, see V10_LIVE_MODEL_RUNBOOK.md) can show a difference.
#   bash ai/eval/compare.sh [--provider mock|ollama] [--model name] [--dataset path] [--overlay path] [--tag name]
# Hosted providers need the run-eval guard flags (--allow-paid --max-usd N --key-env NAME and the request/token/time caps); this script passes any extra flags straight through.
set -uo pipefail
TAG=compare; DATASET=AI_AUDIT/BLIND_EVALUATION_DATASET.json; OVERLAY=ai/eval/strict-labels.json; PASS=()
while [ $# -gt 0 ]; do case "$1" in --tag) TAG=$2; shift 2;; --dataset) DATASET=$2; shift 2;; --overlay) OVERLAY=$2; shift 2;; *) PASS+=("$1"); shift;; esac; done
FIRST=1
for MODE in A B C; do
  # The first run rebuilds the scratch database (the end-to-end suites leave agents published and retired in odd states); the second reuses it.
  if [ -n "$FIRST" ] && [ -z "${SKIP_DB:-}" ]; then DB=0; else DB=1; fi; FIRST=
  OUT=AI_AUDIT/EVIDENCE/eval-$TAG-planner-$MODE
  if [ $DB = 1 ]; then export SKIP_DB=1; else unset SKIP_DB; fi; PLANNER=$MODE bash ai/eval/run-eval.sh --dataset "$DATASET" --out "$OUT" "${PASS[@]}" >/tmp/compare-$MODE.log 2>&1 || { echo "run failed for PLANNER=$MODE (see /tmp/compare-$MODE.log)"; exit 1; }
  npx tsx ai/eval/rescore-strict.ts "$OUT/results.json" "$DATASET" "$OUT/strict2-rescore.json" "$OVERLAY" | grep -E '"(turns|turns_passed|conversations|conversations_passed|legacy_intent_passed)"' | sed "s/^/PLANNER=$MODE /"
done
