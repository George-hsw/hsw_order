// Seeds the 30 synthetic stores and 150 identities into the scratch database, then runs the load test. Use through ai/tests/ui/run-ui.sh:  bash ai/tests/ui/run-ui.sh ai/tests/load/run.cjs
const { execSync } = require('node:child_process')
const path = require('node:path')
execSync(`docker exec -i hsw_rebuild_pg psql -q -U postgres < "${path.resolve(__dirname, 'seed.sql')}"`, { stdio: 'inherit', shell: true })
require('./load.cjs')
