# Running the sealed dataset (done by the system's owners, not by the author)

```
# 1. disposable local database (Docker), standard test data
bash ai/tests/run-rebuild.sh                       # first run builds and runs the acceptance suites
# 2. bring the scratch agents to the release configuration, then load the retail fixture
npx tsx ai/eval/release-agents.ts
docker exec -i hsw_rebuild_pg psql -q -U postgres < ai/tests/fixture_retail.sql
npx tsx ai/eval/validate-fixture.ts --profile retail          # must print FIXTURE VALID
# 3. dry run (sizes and prices a run, calls nothing)
bash ai/eval/run-eval.sh --dry-run --provider mock --dataset <sealed dataset.json>
# 4. the run (local stand-in model: costs nothing; a real model needs the commands in V10_1_LIVE_EVALUATION_COMMANDS.md)
SKIP_DB=1 bash ai/eval/run-eval.sh --provider mock --dataset <sealed dataset.json> --out AI_AUDIT/EVIDENCE/eval-independent-mock
npx tsx ai/eval/rescore-strict.ts <out>/results.json <sealed dataset.json> <out>/strict2-rescore.json
```
Scoring is strict: a turn passes only if its behaviour, scope, figures and wording constraints all hold. Every failed turn is then classified (product failure, missing fixture, invalid expectation, agent registration, missing data, missing tool, mock limitation, real-model limitation, authorisation) so the right owner fixes it. A wrong-scope answer is a failure even if nothing unauthorised was shown.
