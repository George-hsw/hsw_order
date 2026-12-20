// V10: a draft for EACH supplier within one total budget, through the real screens at desktop and phone width: several draft cards, one per supplier, each confirmed on its own,
// no sideways scroll at 390px. Fixture rows (MSP1..3, three suppliers) are created and removed here. Output: AI_AUDIT/EVIDENCE/multidraft-results.json
const L = require('./lib.cjs')
const fs = require('node:fs'); const path = require('node:path'); const { execSync } = require('node:child_process')
const sql = (q) => execSync('docker exec -i hsw_rebuild_pg psql -At -U postgres', { input: q }).toString().trim()
const out = []; const rec = (name, pass, notes) => { out.push({ name, pass, notes }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  <- ${notes}`) }
const SETUP = `delete from public.sales_item_week where item_code like 'MSP%'; delete from public.store_stock where item_code like 'MSP%';
 insert into public.items (code, description, status, blocked) values ('MSP1','Multi one','ACTIVE',false),('MSP2','Multi two','ACTIVE',false),('MSP3','Multi three','ACTIVE',false) on conflict (code) do nothing;
 insert into public.sales_item_week (fy, week, store_id, item_code, qty, net_sales) select 2026, w, 'aaaaaaaa-0000-0000-0000-000000000001', c, 5, 500 from generate_series(34, 41) w, unnest(array['MSP1','MSP2','MSP3']) c;
 insert into public.store_stock (store_id, item_code, inventory, qty_on_po, vendor_no, moq, store_cost, normal_cost, cost_promo_until) values
  ('aaaaaaaa-0000-0000-0000-000000000001','MSP1',2,0,'MV1',1,100,120,date '2026-12-31'), ('aaaaaaaa-0000-0000-0000-000000000001','MSP2',1,0,'MV2',1,200,null,null), ('aaaaaaaa-0000-0000-0000-000000000001','MSP3',3,0,'MV3',1,50,null,null);`
const CLEAN = "delete from public.sales_item_week where item_code like 'MSP%'; delete from public.store_stock where item_code like 'MSP%'; delete from public.items where code like 'MSP%';"
async function main() {
  const browser = await L.launch()
  sql(SETUP)
  try {
    for (const [size, w, h] of [['1440x900', 1440, 900], ['390x844', 390, 844]]) {
      await L.ctl('clear=1')
      const { page, errors } = await L.open(browser, { width: w, height: h }); await L.openGeorge(page); await L.newChat(page)
      await L.type(page, 'Which items starting with MSP should I reorder, excluding anything already on order?')
      const last = await L.type(page, 'Prepare draft orders for each supplier within a total budget of $6,000')
      const cards = await page.evaluate(() => [...document.querySelectorAll('.george-draft')].map((c) => c.innerText.replace(/\s+/g, ' ').slice(0, 80)))
      const vendors = new Set(cards.map((c) => (c.match(/\bMV\d\b/) || [])[0]).filter(Boolean))
      rec(`${size} one draft card per supplier`, cards.length >= 2 && vendors.size === cards.length && /separate draft orders/.test(last) && /total budget/.test(last), `cards=${cards.length} suppliers=${[...vendors].join(',')} text="${last.slice(0, 160)}"`)
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      rec(`${size} no sideways scroll`, !sideways, `scrollWidth vs innerWidth, sideways=${sideways}`)
      await L.shot(page, `${size}-17-multi-draft`)
      const before = Number(sql("select count(*) from public.ai_actions where kind = 'order_draft' and state = 'applied'"))
      await page.evaluate(() => { const b = [...document.querySelectorAll('.george-draft button')].find((x) => x.textContent.trim().startsWith('Add')); b.click() })
      await L.sleep(600)
      await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Add to my order'); b?.click() })
      await L.sleep(2500)
      const after = Number(sql("select count(*) from public.ai_actions where kind = 'order_draft' and state = 'applied'"))
      const stillOpen = await page.evaluate(() => document.querySelectorAll('.george-draft').length)
      rec(`${size} confirming one draft confirms only that one`, after - before === 1 && stillOpen === cards.length - 1, `applied +${after - before}; other cards still open: ${stillOpen} of ${cards.length - 1} expected`)
      rec(`${size} no page errors`, errors.filter((e) => !/favicon|Failed to load resource|realtime\/v1\/websocket/.test(e)).length === 0, errors.slice(0, 2).join(' | ') || 'none')
      await page.close()
      sql("update public.ai_actions set state = 'declined' where kind = 'order_draft' and state = 'proposed'")
    }
  } finally { sql(CLEAN) }
  fs.writeFileSync(path.resolve(__dirname, '../../../AI_AUDIT/EVIDENCE/multidraft-results.json'), JSON.stringify({ at: new Date().toISOString(), results: out }, null, 2))
  console.log(`${out.filter((x) => x.pass).length}/${out.length} passed`); await browser.close()
  process.exit(out.every((x) => x.pass) ? 0 : 1)
}
main().catch((e) => { try { sql(CLEAN) } catch { /* nothing to clean */ } console.error(e); process.exit(1) })
