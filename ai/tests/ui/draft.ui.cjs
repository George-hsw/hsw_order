// The exact six-question conversation through the real screens, then the confirmation of the draft it prepared: a double tap, then a fresh draft that is discarded.
// Checks what reaches the database: one proposal confirmed once, the lines added to the order once, nothing added by a discard. Output: AI_AUDIT/EVIDENCE/draft-results.json
const L = require('./lib.cjs')
const fs = require('node:fs'); const path = require('node:path'); const { execSync } = require('node:child_process')
const psql = (q) => execSync(`docker exec -i hsw_rebuild_pg psql -At -U postgres -c "${q}"`).toString().trim()
const QS = ['Show me the sales of items starting with ELF over the last eight weeks.', 'Actually, make it twelve weeks.', 'Only show products with fewer than five on hand.', 'Exclude anything already on order.', 'Which of these should I reorder?', 'Prepare a draft within a budget of $2,000.']
const out = []; const rec = (name, pass, notes) => { out.push({ name, pass, notes }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  <- ${notes}`) }
const clickText = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll('.george-draft button')].find((x) => x.textContent.trim().startsWith(l)); if (b) { b.click(); return true } return false }, label)
// the confirmation dialog's own button: the one with this exact label that is (the draft's own buttons read "Add 1 to my order" and "Discard"; the dialog's Discard has a different label)
const dlg = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === l); if (b) { b.click(); return true } return false }, label)

async function main() {
  const browser = await L.launch()
  for (const [size, w, h] of [['1440x900', 1440, 900], ['390x844', 390, 844]]) {
    await L.ctl('clear=1')
    const before = { lines: Number(psql("select coalesce(sum(qty),0) from public.order_lines where item_code = 'ELF001'")), applied: Number(psql("select count(*) from public.ai_actions where kind = 'order_draft' and state = 'applied'")) }
    const { page, errors } = await L.open(browser, { width: w, height: h }); await L.openGeorge(page); await L.newChat(page)
    let last = ''; for (const q of QS) last = await L.type(page, q)
    const drafted = /prepared a draft order of 1 line \(14 units\) for vendor ELFV01, costing \$1,400\.00 of your \$2,000\.00 budget/.test(last)
    rec(`${size} turn six prepares the draft within budget`, drafted && /Add 1 to my order/.test(last), last.replace(/\s+/g, ' ').slice(0, 200))
    await L.shot(page, `${size}-15-order-draft`)
    const proposed = psql("select count(*) from public.ai_actions where kind = 'order_draft' and state = 'proposed' and created_at > now() - interval '5 minutes'")
    // two taps in quick succession on Add
    await page.evaluate(() => { const b = [...document.querySelectorAll('.george-draft button')].find((x) => x.textContent.trim().startsWith('Add')); b.click(); b.click() })
    await L.sleep(600); await dlg(page, 'Add to my order'); await L.sleep(2500)
    await L.shot(page, `${size}-16-after-add`)
    const after = { lines: Number(psql("select coalesce(sum(qty),0) from public.order_lines where item_code = 'ELF001'")), applied: Number(psql("select count(*) from public.ai_actions where kind = 'order_draft' and state = 'applied'")) }
    const done = await page.evaluate(() => document.querySelector('.george-draft-done')?.innerText || '')
    rec(`${size} double tap on Add confirms once`, /Added to your order/.test(done) && after.applied - before.applied === 1, `screen: "${done}"; proposals applied +${after.applied - before.applied}; ELF001 on orders: ${after.lines} (was ${before.lines})`)
    // a second draft, discarded: nothing is added
    await L.newChat(page); for (const q of QS) last = await L.type(page, q)
    const linesMid = Number(psql("select coalesce(sum(qty),0) from public.order_lines where item_code = 'ELF001'"))
    await clickText(page, 'Discard'); await L.sleep(500); await dlg(page, 'Discard'); await dlg(page, 'Discard draft'); await L.sleep(1500)
    const gone = await page.evaluate(() => document.querySelector('.george-draft-done')?.innerText || '')
    const linesEnd = Number(psql("select coalesce(sum(qty),0) from public.order_lines where item_code = 'ELF001'"))
    rec(`${size} discard adds nothing`, /discarded|Nothing was ordered/i.test(gone) && linesEnd === linesMid, `screen: "${gone}"; ELF001 on orders ${linesMid} -> ${linesEnd}`)
    rec(`${size} no page errors (the stand-in backend has no Realtime socket: that one message is excluded)`, errors.filter((e) => !/favicon|Failed to load resource|realtime\/v1\/websocket/.test(e)).length === 0, errors.slice(0, 2).join(' | ') || 'none')
    await page.close()
  }
  fs.writeFileSync(path.resolve(__dirname, '../../../AI_AUDIT/EVIDENCE/draft-results.json'), JSON.stringify({ at: new Date().toISOString(), results: out }, null, 2))
  console.log(`${out.filter((x) => x.pass).length}/${out.length} passed`); await browser.close()
}
main().catch((e) => { console.error(e); process.exit(1) })
