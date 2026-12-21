// Validates the evaluation ENVIRONMENT before any evaluation is run, and says what is wrong in terms of the failure classes in classes.ts.
//   npx tsx ai/eval/validate-fixture.ts --profile elf|retail [--out file.json]     exit 1 when a required check fails
// Two profiles because two environments must NEVER be mixed: the blind/sealed/regression sets were written against the ELF fixture (e.g. 'Bravo has no invoices'), so loading the retail fixture
// would change their right answers. 'elf' = agents + ELF data and the retail data must be ABSENT; 'retail' = agents + the whole retail environment (the ELF data may also be present).
// A negative control is a deliberate absence: it must be ABSENT (its check passes when the data is missing / stale), so an evaluation that finds it missing is correct, not broken.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { gaps } from './release-agents'

export const FIXTURE_VERSION = 'retail-1 + elf (V10.1)'
const PG = process.env.AI_E2E_PG || 'hsw_rebuild_pg'
const q = (sql: string) => execFileSync('docker', ['exec', '-i', PG, 'psql', '-At', '-U', 'postgres'], { input: sql }).toString().trim()
const n = (sql: string) => Number(q(sql))

interface Check { id: string; kind: 'required' | 'negative-control'; class: string; ok: boolean; detail: string }
const profile = process.argv.includes('--profile') ? process.argv[process.argv.indexOf('--profile') + 1] : 'retail'
if (profile !== 'elf' && profile !== 'retail') throw new Error('--profile must be elf or retail')
const checks: Check[] = []
const add = (id: string, kind: Check['kind'], cls: string, ok: boolean, detail: string) => checks.push({ id, kind, class: cls, ok, detail })

// 1. agent registrations match the intended release configuration
const g = gaps()
add('agents-release-config', 'required', 'agent_registration_mismatch', Object.keys(g).length === 0, Object.keys(g).length ? `live agents miss tools: ${JSON.stringify(g)}` : 'every live agent allows every tool the application declares')
if (profile === 'elf') {
  add('isolation-retail-absent', 'required', 'missing_fixture', n("select count(*) from public.items where code like 'RT%'") === 0 && n("select count(*) from public.documents where doc_number like '%-RT-%'") === 0 && n("select count(*) from public.store_week where centre_type = 'RT fixture'") === 0 && n("select count(*) from public.vendor_cover where vendor_no like 'RTV%'") === 0, 'the retail fixture is NOT loaded (the ELF sets expect Bravo to have no invoices and Alpha one quote)')
  add('elf-documents', 'required', 'missing_fixture', n("select count(*) from public.documents where doc_number = 'QUO-ALP-1042'") === 1, 'the one Alpha quote the ELF sets expect')
} else {
// 2. stores, regions, suppliers, categories, divisions
add('stores-regions', 'required', 'missing_fixture', n("select count(distinct region) from public.store_week where centre_type = 'RT fixture' and store_name in ('Alpha Store','Bravo Store','Charlie Store','Delta Store')") >= 4, 'four stores in four regions')
add('suppliers', 'required', 'missing_fixture', n("select count(distinct vendor_no) from public.items where code like 'RT1%'") >= 4, 'four suppliers')
add('divisions-categories', 'required', 'missing_fixture', n("select count(distinct division) from public.items where code like 'RT1%'") >= 4 && n("select count(distinct category) from public.items where code like 'RT1%'") >= 8, 'four divisions, eight categories')
// 3. reporting periods: every store has every week 30-41 EXCEPT the Delta negative control
const periods = n("select count(*) from (select s.id, w from (values ('aaaaaaaa-0000-0000-0000-000000000001'::uuid),('bbbbbbbb-0000-0000-0000-000000000002'),('cccccccc-0000-0000-0000-000000000003')) s(id), generate_series(30,41) w where not exists (select 1 from public.sales_item_week x where x.fy=2026 and x.week=w and x.store_id=s.id and x.item_code like 'RT1%')) m")
add('periods-complete', 'required', 'missing_fixture', periods === 0, periods === 0 ? 'weeks 30-41 present for Alpha, Bravo and Charlie' : `${periods} store-weeks missing`)
add('control-missing-period', 'negative-control', 'missing_business_data', n("select count(*) from public.sales_item_week where store_id = 'dddddddd-0000-0000-0000-000000000004' and item_code like 'RT1%' and week >= 40") === 0, 'Delta Store has no weeks 40-41 (expected absent)')
add('control-stale-sales', 'negative-control', 'missing_business_data', n("select max(week) from public.sales_item_week where item_code = 'RTS001'") === 35, 'RTS001 last sold in week 35 (expected stale)')
add('control-stale-stock', 'negative-control', 'missing_business_data', n("select count(*) from public.store_stock where store_id = 'dddddddd-0000-0000-0000-000000000004' and item_code like 'RT1%' and synced_at < now() - interval '30 days'") > 0, 'Delta Store stock last synced over 30 days ago (expected stale)')
add('control-no-stock-record', 'negative-control', 'missing_business_data', n("select count(*) from public.store_stock where item_code = 'RTM001'") === 0, 'RTM001 has no stock record (expected absent)')
// 4. current stock, incoming orders, promotions, transfers
add('stock-incoming', 'required', 'missing_fixture', n("select count(*) from public.store_stock where item_code like 'RT1%' and qty_on_po > 0") > 0, 'incoming purchase orders exist')
add('promotions', 'required', 'missing_fixture', n("select count(*) from public.store_stock where item_code like 'RT1%' and cost_promo_until is not null") > 0 && n("select count(distinct vendor_no) from public.store_stock where item_code like 'RT1%' and cost_promo_until is null") > 0, 'one promoted supplier and unpromoted suppliers')
add('transfer-opportunities', 'required', 'missing_fixture', n("select count(*) from public.store_stock a join public.store_stock b on a.item_code = b.item_code and a.store_id <> b.store_id where a.item_code like 'RT1%' and a.inventory <= 2 and b.inventory >= 30") > 0, 'a store short on a line another store holds plenty of')
// 5. documents
add('quotes-invoices', 'required', 'missing_fixture', n("select count(*) from public.documents where doc_number like 'INV-RT-%'") >= 4 && n("select count(*) from public.documents where doc_number like 'QUO-RT-%'") >= 2, 'quotes and invoices exist')
add('overdue-invoices', 'required', 'missing_fixture', n("select count(*) from public.documents where doc_number like 'INV-RT-%' and status in ('open','part_paid') and due_date < date '2026-10-01'") >= 3, 'overdue invoices exist (due before the frozen clock)')
add('not-overdue-invoice', 'required', 'missing_fixture', n("select count(*) from public.documents where doc_number like 'INV-RT-%' and status = 'open' and due_date > date '2026-12-31'") >= 1, 'an invoice that is not yet due exists')
// 6. stocktake, labels, procedures
add('stocktake', 'required', 'missing_fixture', n("select count(*) from public.stock_count_lines where count_id = '5c5c0000-0000-4000-8000-0000000000a1'") >= 3, 'a stocktake with lines')
add('label-queue', 'required', 'missing_fixture', n("select count(*) from public.label_queue where item_code like 'RT%'") >= 3, 'labels waiting')
add('procedures', 'required', 'missing_fixture', n("select count(*) from public.ai_chunks c join public.ai_docs d on d.id = c.doc_id where d.title like 'RT Procedure:%'") >= 1, 'a store procedure is searchable')
// 7. roles
const roles = q("select string_agg(distinct role, ',') from public.store_members")
add('roles', 'required', 'authorisation_restriction', /manager/.test(roles) && n("select count(*) from public.app_users where is_admin") >= 1, `store roles present: ${roles}; an admin exists`)
}
// 8. the older ELF fixture the 198-turn set depends on
add('elf-fixture', 'required', 'missing_fixture', n("select count(*) from public.sales_item_week where item_code like 'ELF%'") > 0, 'ELF items loaded (needed by the blind 198 set)')

const failed = checks.filter((c) => !c.ok)
const result = { fixture: FIXTURE_VERSION, at: new Date().toISOString(), required: checks.filter((c) => c.kind === 'required').length, controls: checks.filter((c) => c.kind === 'negative-control').length, failed: failed.length, checks }
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : ''
if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2))
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} [${c.kind}] ${c.id}: ${c.detail}${c.ok ? '' : `  -> class ${c.class}`}`)
console.log(`${failed.length === 0 ? 'FIXTURE VALID' : 'FIXTURE INVALID'}: ${checks.length - failed.length}/${checks.length} checks ok (${result.controls} are negative controls that must be absent)`)
process.exit(failed.length ? 1 : 0)
