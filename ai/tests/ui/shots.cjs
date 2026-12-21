// Screenshots of George at three sizes, in every state that can be reached through the real screens (local stand-in backend, see ui-server.ts).
// Each shot also checks the page does not scroll sideways. Output: AI_AUDIT/EVIDENCE/screenshots/<size>-<state>.png and AI_AUDIT/EVIDENCE/screenshots/index.json
const L = require('./lib.cjs')
const fs = require('node:fs')
const path = require('node:path')

const SIZES = [['390x844', 390, 844], ['768x1024', 768, 1024], ['1440x900', 1440, 900]]
const Q1 = 'Show me the sales of items starting with ELF over the last eight weeks.'
const index = []

async function overflow(page) {
  return page.evaluate(() => {
    const de = document.documentElement; const g = document.querySelector('.george')
    const wide = [...document.querySelectorAll('.george *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('.george-log table, .george-table, .george-more') }).slice(0, 3).map((e) => e.tagName + '.' + String(e.className).slice(0, 30))
    return { page: de.scrollWidth > innerWidth + 1, george: g ? g.scrollWidth > g.clientWidth + 1 : false, wide }
  })
}
async function snap(page, size, name) {
  const f = await L.shot(page, `${size}-${name}`); const o = await overflow(page)
  const smallList = await page.evaluate(() => [...document.querySelectorAll('.george button, .george input, .george a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 24 || r.height < 24) }).map((e) => `${e.tagName}.${String(e.className).slice(0, 24)} '${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20)}' ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`)); const small = smallList.length
  index.push({ size, state: name, file: path.basename(f), sideways_scroll: o.page || o.george || o.wide.length > 0, overflow: o, controls_under_24px: smallList })
  console.log(`${size} ${name}: ${o.page || o.george || o.wide.length ? 'OVERFLOW ' + JSON.stringify(o) : 'ok'}${small ? ` (small: ${smallList.join('; ')})` : ''}`)
}

async function main() {
  const browser = await L.launch()
  for (const [size, w, h] of SIZES) {
    await L.ctl('clear=1')
    const { page } = await L.open(browser, { width: w, height: h })
    await L.openGeorge(page); await L.newChat(page); await L.sleep(400)
    await snap(page, size, '01-empty')
    await L.type(page, Q1); await snap(page, size, '02-answer-with-table')
    await L.type(page, 'Actually, make it twelve weeks'); await L.type(page, 'Only show products with fewer than five on hand'); await snap(page, size, '03-follow-ups-and-scope')
    await L.type(page, 'Chart of weekly sales by category'); await snap(page, size, '04-chart')
    await L.type(page, 'How are we doing?'); await snap(page, size, '05-open-question')
    await L.type(page, 'Which of these should I reorder?'); await L.type(page, 'Prepare a draft within a budget of $2,000'); await snap(page, size, '06-draft-request')
    await L.newChat(page); await L.type(page, 'asdf qwer zxcv'); await snap(page, size, '07-clarification')
    // keyboard: Tab through the controls and show where focus sits
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await snap(page, size, '08-keyboard-focus')
    // Talk: listening, thinking, speaking, interrupted/idle
    await L.newChat(page); await L.startTalk(page); await L.sleep(500); await snap(page, size, '09-talk-listening')
    await L.ctl('transcript=' + encodeURIComponent(Q1) + '&speechDelay=2500')
    await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(1100); await page.evaluate(() => window.__mic.level(0))
    await L.waitState(page, /Hang on/, 8000).catch(() => {}); await snap(page, size, '10-talk-thinking')
    await L.waitState(page, /speaking/i, 15000).catch(() => {}); await snap(page, size, '11-talk-speaking')
    await L.waitState(page, /Listening/, 20000).catch(() => {}); await L.sleep(500); await snap(page, size, '12-talk-after-answer')
    await L.endTalk(page)
    // error recovery: a failed answer and a permitted retry
    await L.ctl('clear=1'); await L.newChat(page)
    await page.setOfflineMode(true); await L.type(page, 'Sales this week', { wait: 8000 }).catch(() => {}); await snap(page, size, '13-error-offline'); await page.setOfflineMode(false)
    await page.close()
    // microphone refused
    const d = await L.open(browser, { width: w, height: h }); await d.page.evaluate(() => { window.__mic.deny = true })
    await L.openGeorge(d.page); await L.startTalk(d.page).catch(() => {}); await L.sleep(1200); await snap(d.page, size, '14-talk-mic-denied'); await d.page.close()
  }
  fs.writeFileSync(path.join(L.SHOTS, 'index.json'), JSON.stringify(index, null, 2))
  console.log(`${index.length} screenshots, ${index.filter((x) => x.sideways_scroll).length} with sideways scroll`)
  await browser.close()
}
main().catch((e) => { console.error(e); process.exit(1) })
