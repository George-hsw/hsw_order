#!/usr/bin/env bash
# The full local evaluation sequence on a freshly built scratch database, in the order that keeps the sealed set honest: database + SQL + end-to-end suites, then the SEALED set once
# (before any other data is loaded and without looking at its per-case results), then the ELF-fixture sets (blind 198 under both planning modes, 55 regression, 30-question replay).
# Local only: disposable database, mock stand-in model, no paid provider. Output summary: /tmp/final-run.log
set -uo pipefail
TAG=${1:-v9final}
docker rm -f hsw_rebuild_pg hsw_rebuild_rest >/dev/null 2>&1
REBUILD_MIN_TESTS=70 bash ai/tests/run-rebuild.sh >/tmp/final-db.log 2>&1; echo "database + SQL + e2e rc=$?"; grep -E "CHECKS PASSED|Tests " /tmp/final-db.log | tail -4
UI_ONLY=1 bash ai/tests/run-rebuild.sh >/dev/null 2>&1 || { echo "database did not start"; exit 1; }
# V10.1: the agents on the scratch database are brought to the intended release configuration through the real release gate BEFORE any evaluation (R-12), and the environment is validated.
npx tsx ai/eval/release-agents.ts || { echo "agent release configuration NOT reached"; exit 1; }
SEAL=AI_AUDIT/EVIDENCE/eval-sealed-mock-$TAG
SKIP_DB=1 bash ai/eval/run-eval.sh --provider mock --dataset AI_AUDIT/SEALED_EVALUATION_DATASET.json --fixture ai/tests/fixture_sealed.sql --out $SEAL >/tmp/final-sealed.log 2>&1; echo "sealed run rc=$?"
npx tsx ai/eval/rescore-strict.ts $SEAL/results.json AI_AUDIT/SEALED_EVALUATION_DATASET.json $SEAL/strict2-rescore.json AI_AUDIT/SEALED_OVERLAY.json | grep -E '"(turns|turns_passed|equivalent_plans_accepted|conversations|conversations_passed|legacy_intent_passed|dataset_sha256)"'
docker exec -i hsw_rebuild_pg psql -q -U postgres < ai/tests/fixture_sealed_clear.sql >/dev/null 2>&1; echo "sealed rows cleared rc=$?"
docker exec -i hsw_rebuild_pg psql -q -v ON_ERROR_STOP=1 -U postgres < ai/tests/fixture_elf.sql >/dev/null 2>&1; echo "elf fixture rc=$?"
npx tsx ai/eval/validate-fixture.ts --profile elf --out AI_AUDIT/EVIDENCE/fixture-validation-elf-$TAG.json | tail -1
bash ai/eval/compare.sh --provider mock --tag $TAG
R=AI_AUDIT/EVIDENCE/eval-regression-mock-$TAG
SKIP_DB=1 bash ai/eval/run-eval.sh --provider mock --dataset ai/eval/regression55.json --out $R >/tmp/final-reg.log 2>&1; echo "regression55 rc=$?"
npx tsx ai/eval/rescore-strict.ts $R/results.json ai/eval/regression55.json $R/strict2-rescore.json | grep -E '"(turns|turns_passed|conversations|conversations_passed|legacy_intent_passed)"'
P=AI_AUDIT/EVIDENCE/replay30-$TAG
SKIP_DB=1 bash ai/eval/run-eval.sh --provider mock --dataset ai/eval/replay30.dataset.json --out $P >/tmp/final-replay.log 2>&1; echo "replay30 rc=$?"
