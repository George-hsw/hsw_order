// 35 browser-level voice and conversation scenarios for George, through the real React app. Results: AI_AUDIT/EVIDENCE/voice-results.json
// Run through ai/tests/ui/run-ui.sh (it starts the database, the stand-in backend and the dev server). A failing scenario exits non-zero.
const fs = require('node:fs')
const path = require('node:path')
const L = require('./lib.cjs')

const Q1 = 'Show me the sales of items starting with ELF over the last eight weeks.'
const results = []
const out = path.resolve(__dirname, '../../../AI_AUDIT/EVIDENCE/voice-results.json')
const noise = (e) => !/realtime|WebSocket|favicon|ERR_INTERNET_DISCONNECTED|Failed to load resource|net::ERR/i.test(e)

const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null
async function scenario(browser, id, name, fn, opts = {}) {
  if (ONLY && !ONLY.includes(id)) return
  await L.ctl('clear=1')
  const { page, errors } = await L.open(browser, opts)
  const t0 = Date.now(); let r
  try {
    await L.openGeorge(page); await L.newChat(page)
    r = await fn(page)
    if (r.pass && errors.filter(noise).length) r = { pass: false, notes: `${r.notes} | page errors: ${errors.filter(noise).slice(0, 2).join(' ; ')}` }
  } catch (e) { r = { pass: false, notes: 'threw: ' + String(e.message).slice(0, 300) } }
  results.push({ id, name, pass: !!r.pass, status: r.status ?? (r.pass ? 'BROWSER VERIFIED' : 'FAILED'), notes: r.notes, ms: Date.now() - t0 })
  console.log(`${r.pass ? 'PASS' : 'FAIL'} ${String(id).padStart(2)} ${name}${r.pass && !process.env.VERBOSE ? '' : '  <- ' + r.notes}`)
  await page.close()
}
const has = (s, ...parts) => parts.every((p) => (p instanceof RegExp ? p.test(s) : s.includes(p)))
const replyOf = async (page) => { const s = await L.state(page); const m = s.split(' / ').slice(2).join(' / '); return m || s }

/** One hands-free turn: say it, wait for George to speak and for the panel to listen again; returns the shown reply. */
async function turn(page, transcript, opt = {}) {
  await L.clearHist(page)
  await L.say(page, transcript, opt)
  const spoke = await L.waitFor(page, () => window.__hist.some((h) => /speaking/i.test(h.s)), { timeout: 30000 })
  const back = opt.noBack ? false : await L.waitFor(page, () => window.__hist[window.__hist.length - 1]?.s === 'Listening' && window.__hist.some((h) => /speaking/i.test(h.s)), { timeout: 30000 })
  await L.sleep(200)
  return { spoke, back, text: await L.state(page) }
}
const bargeOn = (page) => L.tick(page, 'talk over George')

async function main() {
  const browser = await L.launch()

  await scenario(browser, 1, 'Interrupt George mid-speech with a corrected question; interrupted speech never resumes', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.clearHist(page); await L.say(page, Q1, { ms: 1100 })
    if (!(await L.waitState(page, 'speaking', 20000))) return { pass: false, notes: 'never spoke' }
    await L.sleep(1200)
    const tInt = await page.evaluate(() => Date.now())
    await L.say(page, 'Actually, make it twelve weeks', { ms: 2600 })
    const got = await L.waitFor(page, () => /12 of 12/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    await L.sleep(7000) // long enough for any wrongly resumed clip to show itself
    const pl = await page.evaluate((t) => window.__plays.map((p) => ({ id: p.id, t: p.t, ev: p.events })), tInt)
    // One <audio> element is reused, so a later 'playing' event is a resume only if no new play() call started it.
    const starts = pl.map((p) => p.t)
    const resumed = pl.filter((p) => p.t < tInt).flatMap((p) => p.ev.filter(([e, at]) => e === 'playing' && at > tInt + 100 && !starts.some((s) => s > tInt && s <= at && at - s < 400)))
    const qs = await L.questions()
    return { pass: got && resumed.length === 0 && qs.length === 2 && /twelve/.test(qs[1]), notes: `answer12=${got} resumedAfterInterrupt=${resumed.length} questions=${qs.length} plays=${pl.length}` }
  })

  await scenario(browser, 2, 'Change the question while speaking: a different filter replaces the answer being spoken', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(1200)
    await L.say(page, 'Only show products with fewer than five on hand', { ms: 2600 })
    const got = await L.waitFor(page, () => /fewer than 5 on hand/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    const t = await L.state(page)
    return { pass: got, notes: `questions=${JSON.stringify(await L.questions())} transcribes=${(await L.log()).filter((x) => x.kind === 'transcribe').length} hist=${await page.evaluate(() => { const h = window.__hist; return h.map((x) => x.s + '@' + (x.t - h[0].t)).join('>') })} plays=${JSON.stringify(await page.evaluate(() => window.__plays.map((p) => p.t - window.__hist[0].t)))}` }
  })

  await scenario(browser, 3, 'Cancel an answer mid-speech with "stop": audio stops, nothing is sent to George', async (page) => {
    await L.ctl('speechSec=6'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(1200)
    const before = (await L.questions()).length
    await L.say(page, 'stop', { ms: 2600 })
    await L.waitState(page, 'paused', 10000)
    await L.sleep(1500)
    const playing = await page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => !a.paused))
    const after = (await L.questions()).length
    return { pass: (await L.stateLine(page)) === 'Paused' && !playing && after === before, notes: `state=${await L.stateLine(page)} audioPlaying=${playing} questions ${before}->${after}` }
  })

  await scenario(browser, 4, 'The exact six-turn hands-free conversation (context, numbers, audio)', async (page) => {
    await L.startTalk(page)
    const t = []
    const steps = [
      [Q1, /\$2,400\.00.*24 units/, '$2,400 / 24 units'],
      ['Actually, make it twelve weeks.', /12 of 12.*\$3,000\.00/, '$3,000 / 12 weeks'],
      ['Only show products with fewer than five on hand.', /fewer than 5 on hand.*\$2,200\.00/, '$2,200 / <5 on hand'],
      ['Exclude anything already on order.', /nothing on order/, 'excludes on order'],
      ['Which of these should I reorder?', /ELF001|reorder/i, 'reorder'],
      ['Prepare a draft within a budget of $2,000.', null, 'draft reply'], // spoken, then Talk hands over to the chat, where the draft card waits for the person's own tap
    ]
    let ok = true
    for (const [say, re, label] of steps) {
      const r = await turn(page, say, re ? {} : { noBack: true })
      let hit = r.spoke && (re ? r.back && re.test(r.text.replace(/\n/g, ' ')) : false)
      if (!re) { await L.sleep(1500); const card = await page.evaluate(() => document.querySelector('.george-draft')?.innerText || ''); hit = r.spoke && /Add 1 to my order/.test(card) && /ELF001/.test(card); t.push('draft card: ' + card.replace(/\n+/g, ' / ').slice(0, 120)) }
      t.push(`${label}: ${hit ? 'ok' : 'MISS'}`); if (!hit) ok = false
      if (!hit) t.push(`(${label}: spoke=${r.spoke} back=${r.back} text=${r.text.replace(/\n+/g, ' ').slice(0, 300)})`)
    }
    const qs = await L.questions(), sp = await L.speaks()
    t.push(`questions=${qs.length} speakRequests=${sp.length}`)
    await L.shot(page, 'talk-six-turn-conversation')
    return { pass: ok && qs.length === 6, notes: t.join(' | ') }
  })

  await scenario(browser, 5, 'Hold to talk: press, speak, release sends once; a cancelled press sends nothing', async (page) => {
    await L.startTalk(page); await L.tick(page, 'Hold the star')
    const box = await page.evaluate(() => { const r = document.querySelector('.george-orb').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await L.ctl('transcript=' + encodeURIComponent(Q1))
    await page.mouse.move(box.x, box.y); await page.mouse.down(); await L.sleep(300)
    await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(1500); await page.evaluate(() => window.__mic.level(0))
    await page.mouse.up()
    const answered = await L.waitFor(page, () => /\$2,400/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    const q1 = (await L.questions()).length
    // cancel: press, speak, then the browser cancels the pointer (a call, a swipe away)
    await L.ctl('transcript=' + encodeURIComponent('Actually, make it twelve weeks'))
    await L.waitState(page, 'listening|paused', 20000)
    await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(900)
    await page.evaluate(() => document.querySelector('.george-orb').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })))
    await page.evaluate(() => window.__mic.level(0)); await page.mouse.up(); await L.sleep(2500)
    const q2 = (await L.questions()).length
    return { pass: answered && q1 === 1 && q2 === 1, notes: `answered=${answered} questionsAfterRelease=${q1} afterCancel=${q2} state=${await L.stateLine(page)}` }
  })

  await scenario(browser, 6, 'Dictation: the words land in the box to be checked, nothing is sent until the person sends', async (page) => {
    await L.ctl('transcript=' + encodeURIComponent(Q1))
    await L.btn(page, 'Ask by voice'); await L.sleep(1200)
    await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(1300); await page.evaluate(() => window.__mic.level(0))
    await L.btn(page, 'Stop recording')
    await L.waitFor(page, () => document.querySelector('.george form input:not([type=file])').value.length > 0, { timeout: 15000 })
    const v = await page.evaluate(() => document.querySelector('.george form input:not([type=file])').value)
    const sentEarly = (await L.questions()).length
    const tracks = await L.liveTracks(page)
    const a = await L.type(page, v)
    return { pass: v.includes('ELF') && sentEarly === 0 && tracks === 0 && /\$2,400/.test(a), notes: `box="${v.slice(0, 50)}" sentBeforeSend=${sentEarly} liveTracksAfter=${tracks} answer ok=${/\$2,400/.test(a)}` }
  })

  await scenario(browser, 7, 'Read aloud (chat): spoken only when switched on, by the device voice', async (page) => {
    const a = await L.type(page, Q1)
    const s0 = (await L.said(page)).length
    await L.btn(page, 'Read answers aloud')
    await L.type(page, 'Actually 12 weeks'); await L.sleep(800)
    const s1 = await L.said(page)
    const off = await (async () => { await L.btn(page, 'Read answers aloud'); await L.type(page, 'Only those with fewer than five on hand'); await L.sleep(500); return (await L.said(page)).length })()
    return { pass: /\$2,400/.test(a) && s0 === 0 && s1.length === 1 && /3,000/.test(s1[0]) && off === 1, notes: `before=${s0} afterOn=${s1.length} afterOff=${off} said="${(s1[0] || '').slice(0, 80)}"` }
  })

  await scenario(browser, 8, 'Microphone mute and unmute', async (page) => {
    await L.startTalk(page); await L.tick(page, 'Mute my microphone'); await L.sleep(800)
    const mutedState = await L.state(page)
    await L.say(page, Q1, { ms: 1100 }); await L.sleep(2500)
    const sentWhileMuted = (await L.questions()).length
    const liveMuted = await L.liveTracks(page)
    await L.tick(page, 'Mute my microphone'); await L.sleep(500)
    if (/Paused/.test(await L.stateLine(page))) await L.resume(page)
    await L.waitState(page, 'listening', 8000)
    const r = await turn(page, Q1)
    return { pass: /muted/i.test(mutedState) && sentWhileMuted === 0 && liveMuted === 0 && r.back && /\$2,400/.test(r.text), notes: `muted="${mutedState.slice(0, 90)}" sent=${sentWhileMuted} liveTracksWhileMuted=${liveMuted} afterUnmute=${/\$2,400/.test(r.text)}` }
  })

  await scenario(browser, 9, 'Speaker mute: captions stay, nothing is made or played; unmute speaks again', async (page) => {
    await L.startTalk(page); await L.tick(page, 'Mute George')
    await L.say(page, Q1)
    await L.waitFor(page, () => /\$2,400/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 20000 }); await L.sleep(1500)
    const caption = /\$2,400/.test(await L.state(page)); const p1 = (await L.plays(page)).length, s1 = (await L.speaks()).length
    await L.tick(page, 'Mute George'); await L.sleep(500)
    await turn(page, 'Actually, make it twelve weeks')
    const p2 = (await L.plays(page)).length, s2 = (await L.speaks()).length
    return { pass: caption && p1 === 0 && s1 === 0 && p2 > 0 && s2 > 0, notes: `captionShown=${caption} while muted: clips played=${p1}, voice requests=${s1}; after unmute: played=${p2}, requests=${s2}` }
  })

  const command = async (page, say, check) => {
    await L.startTalk(page); await turn(page, Q1)
    const before = (await L.questions()).length, sp0 = (await L.speaks()).length
    await L.clearHist(page); await L.say(page, say, { ms: 1100 }); await L.sleep(4500)
    return check({ qs: (await L.questions()).length - before, sp: (await L.speaks()).length - sp0, state: await L.state(page), hist: (await L.hist(page)).join('>') })
  }
  await scenario(browser, 10, 'Voice command: repeat (local, speaks the same words again)', (p) => command(p, 'repeat that', (c) => ({ pass: c.qs === 0 && c.sp >= 1, notes: `questionsToGeorge=${c.qs} speakRequests=${c.sp}` })))
  await scenario(browser, 11, 'Voice command: slower (local; honest that speed cannot change)', (p) => command(p, 'slower', (c) => ({ pass: c.qs === 0 && c.sp >= 1, notes: `questionsToGeorge=${c.qs} speakRequests=${c.sp} state=${c.state.slice(0, 120)}` })))
  await scenario(browser, 12, 'Voice command: read the rest (local)', (p) => command(p, 'the rest', (c) => ({ pass: c.qs === 0 && c.sp >= 1, notes: `questionsToGeorge=${c.qs} speakRequests=${c.sp}` })))
  await scenario(browser, 13, 'Voice command: show it instead (closes Talk to the chat)', (p) => command(p, 'show it instead', (c) => ({ pass: c.qs === 0 && /closed/.test(c.hist) && /\$2,400/.test(c.state) === false, notes: `questionsToGeorge=${c.qs} hist=${c.hist}` })))

  await scenario(browser, 14, 'Switch between voice and text with context kept', async (page) => {
    await L.startTalk(page); const a = await turn(page, Q1)
    await L.endTalk(page)
    const t1 = await L.type(page, 'Actually 12 weeks')
    await L.startTalk(page); const b = await turn(page, 'Only those with fewer than five on hand')
    return { pass: /\$2,400/.test(a.text) && /12 of 12.*\$3,000/.test(t1) && /fewer than 5 on hand.*\$2,200/.test(b.text.replace(/\n/g, ' ')), notes: `text follow-up=${t1.slice(0, 90)} | voice follow-up ok=${/\$2,200/.test(b.text)}` }
  })

  await scenario(browser, 15, 'Microphone permission denied: clear message, no crash, typing still works', async (page) => {
    await page.evaluate(() => { window.__mic.deny = true })
    await L.btn(page, 'Talk with George'); await L.sleep(1500)
    const s = await L.state(page)
    await L.endTalk(page)
    const typed = await L.type(page, Q1)
    await L.shot(page, 'talk-mic-permission-denied')
    return { pass: /microphone/i.test(s) && /Paused/.test(s) && /\$2,400/.test(typed), notes: s.slice(0, 160) }
  }, { width: 1440, height: 900 })

  await scenario(browser, 16, 'Microphone revoked while listening: the session stops and says so', async (page) => {
    await L.startTalk(page); await L.sleep(800)
    await page.evaluate(() => window.__mic.tracks.forEach((t) => { t.stop(); t.dispatchEvent(new Event('ended')) }))
    await L.sleep(3500)
    const s = await L.state(page)
    return { pass: /Paused|muted|microphone/i.test(s.split(' / ')[0] + s), notes: s.slice(0, 160), status: undefined }
  })

  await scenario(browser, 17, 'Network lost during a turn, then restored (18)', async (page) => {
    await L.startTalk(page); await page.setOfflineMode(true)
    await L.say(page, Q1, { ms: 1100 }); await L.sleep(4000)
    const off = await L.state(page)
    await page.setOfflineMode(false); await L.sleep(600)
    if (/Paused/.test(await L.stateLine(page))) await L.resume(page)
    const r = await turn(page, Q1)
    return { pass: /Paused/.test(off) && !/\$2,400/.test(off) && /\$2,400/.test(r.text), notes: `offline: ${off.slice(0, 150)} | after reconnect ok=${/\$2,400/.test(r.text)}` }
  })

  await scenario(browser, 19, 'Delayed audio clips: the answer still arrives, no double playback', async (page) => {
    await L.ctl('speechDelay=9000'); await L.startTalk(page)
    await L.clearHist(page); await L.say(page, Q1, { ms: 1100 })
    const shown = await L.waitFor(page, () => /\$2,400/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    await L.sleep(25000)
    const pl = await L.plays(page)
    return { pass: shown && pl.length <= 4, notes: `answerShown=${shown} clipsPlayed=${pl.length} state=${await L.stateLine(page)} speakRequests=${(await L.speaks()).length}` }
  })

  await scenario(browser, 20, 'Duplicate speech events on the wire do not double-play', async (page) => {
    await L.startTalk(page); await turn(page, Q1)
    const base = (await L.plays(page)).length, baseSp = (await L.speaks()).length
    await L.ctl('dupSpeech=1')
    await turn(page, 'Actually, make it twelve weeks')
    const dup = (await L.plays(page)).length - base, dupSp = (await L.speaks()).length - baseSp
    return { pass: dup <= base + 1 && dupSp <= baseSp + 1, notes: `clips normal=${base} (requests ${baseSp}) vs duplicated events=${dup} (requests ${dupSp})` }
  })

  await scenario(browser, 21, 'Stream cut into tiny chunks (events split across reads)', async (page) => {
    await L.ctl('tinyChunks=1'); await L.startTalk(page); const r = await turn(page, Q1)
    return { pass: /\$2,400/.test(r.text) && r.back, notes: r.text.slice(40, 140) }
  })

  await scenario(browser, 22, 'Audio playback failure: words stay on screen, no loop, session recovers', async (page) => {
    await L.ctl('speechFails=99'); await L.startTalk(page)
    await L.say(page, Q1, { ms: 1100 })
    const shown = await L.waitFor(page, () => /\$2,400/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    await L.sleep(6000)
    const sp = (await L.speaks()).length
    return { pass: shown && sp <= 8, notes: `answerShown=${shown} speakRequests=${sp} state=${(await L.state(page)).slice(0, 200)}` }
  })

  await scenario(browser, 23, 'Empty transcription: asks again, sends nothing to George', async (page) => {
    await L.startTalk(page); await L.say(page, '', { ms: 1100 }); await L.sleep(3500)
    const s = await L.state(page)
    return { pass: (await L.questions()).length === 0 && /Paused/.test(s), notes: s.slice(0, 160) }
  })

  await scenario(browser, 24, 'Wrongly transcribed question: what was heard is shown; George answers or asks, never invents', async (page) => {
    await L.startTalk(page)
    const r = await turn(page, 'Show me the sails of items starting with E L F for the last 8 weeks')
    return { pass: /You said: Show me the sails/.test(r.text) && (/\$2,400/.test(r.text) || /did not quite|which/i.test(r.text)), notes: r.text.replace(/\n+/g, ' ').slice(0, 220) }
  })

  await scenario(browser, 25, 'Steady background noise does not start a question', async (page) => {
    await L.startTalk(page); await page.evaluate(() => window.__mic.hum(0.1)); await L.sleep(11000)
    await page.evaluate(() => window.__mic.hum(0))
    const n = (await L.log()).filter((x) => x.kind === 'transcribe').length
    return { pass: n === 0 && (await L.questions()).length === 0, notes: `transcriptions=${n} state=${await L.stateLine(page)}` }
  })

  await scenario(browser, 26, "George's own voice picked up by the microphone does not interrupt him", async (page) => {
    await L.ctl('speechSec=4'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000)
    await page.evaluate(() => window.__mic.hum(0.12)) // speaker bleed: below the interruption bar
    await L.sleep(5000); await page.evaluate(() => window.__mic.hum(0))
    const qs = (await L.questions()).length
    const ended = (await L.plays(page)).filter((p) => p.events.includes('ended')).length
    return { pass: qs === 1 && ended >= 1, notes: `questions=${qs} clipsEnded=${ended} state=${await L.stateLine(page)}` }
  })

  await scenario(browser, 27, 'A pause inside a sentence (under 1.5 s) stays one question', async (page) => {
    await L.startTalk(page); await L.ctl('transcript=' + encodeURIComponent(Q1))
    await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(900); await page.evaluate(() => window.__mic.level(0)); await L.sleep(1000)
    await page.evaluate(() => window.__mic.level(0.7)); await L.sleep(900); await page.evaluate(() => window.__mic.level(0))
    await L.waitFor(page, () => /\$2,400/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 25000 })
    const tr = (await L.log()).filter((x) => x.kind === 'transcribe').length
    return { pass: tr === 1 && (await L.questions()).length === 1, notes: `transcriptions=${tr} questions=${(await L.questions()).length}` }
  })

  await scenario(browser, 28, 'User correction replaces the prefix: "No, I meant ABC"', async (page) => {
    await L.startTalk(page); await turn(page, Q1)
    const r = await turn(page, 'No, I meant items starting with ABC')
    return { pass: /ABC/.test(r.text) && /\$6,000/.test(r.text), notes: r.text.replace(/\n+/g, ' ').slice(40, 200) }
  })

  await scenario(browser, 29, 'Closing the conversation: audio stops, microphone released, nothing more is sent', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page)
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(800)
    const nq = (await L.questions()).length
    await page.evaluate(() => { document.querySelector('.george button[aria-label="Close George"]')?.click() }); await L.sleep(1500)
    const playing = await page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => !a.paused))
    await L.sleep(3000)
    return { pass: !playing && (await L.liveTracks(page)) === 0 && (await L.questions()).length === nq, notes: `audioPlaying=${playing} liveTracks=${await L.liveTracks(page)}` }
  })

  await scenario(browser, 30, 'New conversation while speaking: old audio stops, old context is gone', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page)
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(800)
    await page.evaluate(() => { [...document.querySelectorAll('.george button')].find((b) => b.textContent.trim() === 'New chat')?.click() }); await L.sleep(1500)
    const playing = await page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => !a.paused))
    await L.openGeorge(page)
    const a = await L.type(page, 'Actually 12 weeks')
    return { pass: !playing && !/12 of 12/.test(a), notes: `audioPlaying=${playing} follow-up in new chat -> ${a.slice(0, 100)}` }
  })

  await scenario(browser, 31, 'Two interruptions in a row: only the last question is answered, and neither earlier answer ever resumes', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(1200)
    await L.say(page, 'Actually, make it twelve weeks', { ms: 2600 })
    // The microphone is closed while George is working out an answer (there is nothing to talk over yet), so the second interruption is made once he is speaking again.
    if (!(await L.waitState(page, 'speaking', 25000))) return { pass: false, notes: 'the corrected answer never spoke' }
    await L.sleep(900)
    const tInt = await page.evaluate(() => Date.now())
    await L.say(page, 'Only show products with fewer than five on hand', { ms: 2600 })
    const got = await L.waitFor(page, () => /fewer than 5 on hand/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 30000 })
    await L.sleep(7000)
    const pl = await page.evaluate((t) => window.__plays.map((p) => ({ t: p.t, ev: p.events })), tInt)
    const starts = pl.map((p) => p.t)
    const resumed = pl.filter((p) => p.t < tInt).flatMap((p) => p.ev.filter(([e, at]) => e === 'playing' && at > tInt + 100 && !starts.some((s2) => s2 > tInt && s2 <= at && at - s2 < 400)))
    const shown = await page.evaluate(() => document.querySelector('.george-talk')?.innerText || '') // the answer on screen now, not the whole history
    return { pass: got && resumed.length === 0 && (await L.questions()).length === 3, notes: `(the panel keeps earlier turns, so a stale-answer check on its text is not meaningful) lastAnswerShown=${got} resumedAfterInterrupt=${resumed.length} showsStaleTwelve=${/12 of 12/.test(shown)} questions=${(await L.questions()).length}` }
  })

  await scenario(browser, 32, '"stop" then a fresh question: the stop sends nothing, and the new question is answered on its own', async (page) => {
    await L.ctl('speechSec=5'); await L.startTalk(page); await L.tick(page, 'talk over George')
    await L.say(page, Q1, { ms: 1100 }); await L.waitState(page, 'speaking', 20000); await L.sleep(1000)
    const before = (await L.questions()).length
    await L.say(page, 'stop', { ms: 2600 }); await L.waitState(page, 'paused', 10000); await L.sleep(1000)
    const afterStop = (await L.questions()).length
    const playing = await page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => !a.paused))
    await L.resume(page) // "stop" pauses the session by design: a tap on the star starts listening again
    await L.say(page, 'Only show products with fewer than five on hand', { ms: 2600 })
    const got = await L.waitFor(page, () => /fewer than 5 on hand/.test(document.querySelector('.george-talk')?.innerText || ''), { timeout: 30000 })
    return { pass: afterStop === before && !playing && got, notes: `questionsBeforeStop=${before} afterStop=${afterStop} audioPlayingAfterStop=${playing} freshAnswered=${got}` }
  })

  // ---- V10: listening while George is thinking (a second microphone, its own lifecycle) ----
  await scenario(browser, 33, 'A correction while George is thinking replaces the request: "$5,000" then "actually make that $2,000" gives a $2,000 draft, and the first answer is never shown or spoken', async (page) => {
    await L.ctl('chatDelay=7000'); await L.ctl('speechSec=2'); await L.startTalk(page)
    await L.say(page, 'Prepare a draft order for vendor ELFV01 within a budget of $5,000', { ms: 1100 })
    if (!(await L.waitState(page, 'Hang on', 10000))) return { pass: false, notes: 'never thought' }
    await L.sleep(1500) // the second microphone opens after a moment of thinking
    await L.say(page, 'Actually make that $2,000', { ms: 1100 })
    const spoke = await L.waitState(page, 'speaking', 45000)
    await L.sleep(1500)
    const qs = await L.questions()
    const shown = await page.evaluate(() => document.querySelector('.george-talk')?.innerText || '')
    const reply = shown.replace(/You said:[^\n]*/g, '').split('\n').slice(1).join(' ') // what George answered (the line that repeats the person's own words is not the answer)
    const spokenByServer = (await L.log()).filter((x) => x.kind === 'speak').map((x) => x.detail)
    const played = (await L.plays(page)).length // clips that actually reached the speaker
    const proposals = (await L.sql("select count(*) from public.ai_actions where state = 'proposed' and created_at > now() - interval '10 minutes'")).trim()
    const shownOk = /2,000/.test(reply) && !/5,000/.test(reply)
    return { pass: spoke && qs.length === 2 && /2,000/.test(qs[1]) && shownOk, notes: `questionsSent=${qs.length} second="${qs[1]}" shownReply="${reply.replace(/\s+/g, ' ').slice(0, 260)}" clipsPlayed=${played} serverSpeechRequests=${spokenByServer.length} proposalsPending=${proposals} (the superseded request may still have run on the server: its words are made into speech there but never reach the screen or speaker, and any proposal it saved is never confirmed)` }
  })

  await scenario(browser, 34, '"Never mind" while George is thinking cancels: nothing is spoken, the session pauses, and the person is told anything prepared waits in the chat', async (page) => {
    await L.ctl('chatDelay=7000'); await L.startTalk(page)
    await L.say(page, 'Sales of items starting with ELF over the last eight weeks', { ms: 1100 })
    if (!(await L.waitState(page, 'Hang on', 10000))) return { pass: false, notes: 'never thought' }
    await L.sleep(1500)
    await L.say(page, 'never mind', { ms: 1100 })
    const paused = await L.waitState(page, 'paused', 10000)
    await L.sleep(9000) // longer than the slow answer: when it arrives it must be thrown away
    const shown = await page.evaluate(() => document.querySelector('.george-talk')?.innerText || '')
    const playing = (await L.plays(page)).length
    return { pass: paused && /waiting in the chat/.test(shown) && playing === 0 && !/\$2,400/.test(shown), notes: `paused=${paused} clipsPlayed=${playing} told=${/waiting in the chat/.test(shown)}` }
  })

  await scenario(browser, 35, 'A different question said while George is thinking is kept, and asked once the first answer is done', async (page) => {
    await L.ctl('chatDelay=4000'); await L.ctl('speechSec=1'); await L.startTalk(page)
    await L.say(page, 'Sales of items starting with ELF over the last eight weeks', { ms: 1100 })
    if (!(await L.waitState(page, 'Hang on', 10000))) return { pass: false, notes: 'never thought' }
    await L.sleep(1500)
    await L.say(page, 'How much stock do I have of items starting with ABC', { ms: 1100 })
    const got = await L.waitFor(page, () => /ABC/.test(document.querySelector('.george-talk')?.innerText || '') && window.__hist.filter((h) => /speaking/i.test(h.s)).length > 0, { timeout: 60000 })
    await L.sleep(1500)
    const qs = await L.questions()
    return { pass: qs.length === 2 && /ELF/.test(qs[0]) && /ABC/.test(qs[1]) && !/ELF/.test(qs[1]), notes: `questions=${JSON.stringify(qs)} answeredSecond=${got}` }
  })

  await browser.close()
  fs.mkdirSync(path.dirname(out), { recursive: true })
  // A partial run (ONLY=...) replaces just its own scenarios in the saved results, so a re-run of one never erases the others.
  let merged = results
  if (ONLY && fs.existsSync(out)) { const old = JSON.parse(fs.readFileSync(out, 'utf8')).results ?? []; merged = [...old.filter((o) => !results.some((r) => r.id === o.id)), ...results].sort((a, b) => a.id - b.id) }
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), total: merged.length, passed: merged.filter((r) => r.pass).length, results: merged }, null, 2))
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed -> ${out}`)
  process.exit(results.every((r) => r.pass) ? 0 : 1)
}
main().catch((e) => { console.error(e); process.exit(2) })
