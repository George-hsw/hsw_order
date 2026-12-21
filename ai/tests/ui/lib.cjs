// Browser harness for George, driven through the REAL app (vite dev server) and the local stand-in backend (ui-server.ts). Local only; no live model, no real microphone.
// The microphone is a WebAudio source the test controls (speech level, steady noise), installed before the app loads.
const fs = require('node:fs')
const path = require('node:path')
const puppeteer = require(path.join(process.env.APPDATA || '', 'npm/node_modules/puppeteer-core'))

const BASE = process.env.UI_APP ?? 'http://localhost:5199'
const API = process.env.UI_API ?? 'http://localhost:54350'
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SHOTS = path.resolve(__dirname, '../../../AI_AUDIT/EVIDENCE/screenshots')
fs.mkdirSync(SHOTS, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ctl = (q) => fetch(`${API}/__ctl?${q}`).then((r) => r.json())
const log = () => fetch(`${API}/__log`).then((r) => r.json())

/** Installed in every page before the app runs: a controllable microphone, an audio-element recorder, and a record of the Talk state over time. */
const INIT = () => {
  const m = (window.__mic = { ctx: null, speech: null, noise: null, tracks: [], deny: false, calls: 0 })
  const setup = () => {
    if (m.ctx) return
    m.ctx = new AudioContext()
    const dst = m.ctx.createMediaStreamDestination(); m.dst = dst
    const mk = (f) => { const g = m.ctx.createGain(); g.gain.value = 0; const o = m.ctx.createOscillator(); o.frequency.value = f; o.connect(g); g.connect(dst); o.start(); return g }
    m.speech = mk(300); m.noise = mk(1900)
  }
  navigator.mediaDevices.getUserMedia = async () => {
    m.calls++
    if (m.deny) throw new DOMException('Permission denied', 'NotAllowedError')
    setup(); await m.ctx.resume()
    const s = m.dst.stream.clone(); s.getTracks().forEach((t) => m.tracks.push(t)); return s
  }
  m.level = (v) => { setup(); m.speech.gain.value = v } // RMS is about 0.7 x gain
  m.hum = (v) => { setup(); m.noise.gain.value = v }
  // every <audio> the app plays: when it started, whether it ended, whether it was paused part-way
  const plays = (window.__plays = [])
  const P = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...a) {
    const rec = { id: plays.length, t: Date.now(), src: String(this.src).slice(0, 36), events: [] }; plays.push(rec)
    for (const e of ['playing', 'pause', 'ended', 'error']) this.addEventListener(e, () => rec.events.push([e, Date.now()]))
    return P.apply(this, a)
  }
  // a device voice for read-aloud in the chat (a headless browser has none): it records what it was asked to say and finishes at once
  window.__said = []
  const voices = [{ name: 'Test voice', lang: 'en-AU', localService: true, default: true, voiceURI: 'test' }]
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } } // a real one refuses a stand-in voice object
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => voices, speak: (u) => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend(), 30) }, cancel: () => {}, addEventListener: () => {}, removeEventListener: () => {}, speaking: false, pending: false } })
  // the Talk panel's state line, every change
  const hist = (window.__hist = [])
  const watch = () => { const t = document.querySelector('.george-talk'); const s = t ? t.innerText.split('\n')[0] : '(closed)'; if (hist.length === 0 || hist[hist.length - 1].s !== s) hist.push({ s, t: Date.now() }) }
  setInterval(watch, 40)
  // downloads and window.open must not escape the test
  window.open = () => null
}

async function launch(width = 1440, height = 900) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--disable-features=Translate'], defaultViewport: { width, height, deviceScaleFactor: 1 } })
  return browser
}

async function open(browser, { user = 'a1', width, height } = {}) {
  const ctxB = await browser.createBrowserContext() // a clean profile each time: settings such as Talk over George are remembered per browser
  const page = await ctxB.newPage()
  if (width) await page.setViewport({ width, height: height ?? 900, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e.message)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.evaluateOnNewDocument(INIT)
  const { token, user: u } = await (await fetch(`${API}/__token?user=${user}`)).json()
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate((t, usr) => {
    const exp = Math.floor(Date.now() / 1000) + 86400
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: t, refresh_token: 'local', expires_at: exp, expires_in: 86400, token_type: 'bearer', user: { id: usr.id, email: usr.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } }))
  }, token, u)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.george-fab, [aria-label*="George" i]', { timeout: 30000 }).catch(() => {})
  await sleep(1500)
  await dismiss(page)
  return { page, errors }
}

/** The welcome tour and the sign-in location prompt, if shown. */
async function dismiss(page) {
  for (let i = 0; i < 3; i++) {
    const clicked = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Skip|Not now)$/.test(x.textContent.trim())); if (b) { b.click(); return true } return false })
    if (!clicked) break
    await sleep(400)
  }
}

const evalIn = (page, fn, ...a) => page.evaluate(fn, ...a)

async function openGeorge(page) {
  if (await page.$('.george')) return
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /george/i.test(x.getAttribute('aria-label') || '') && !x.closest('.george')); b?.click() })
  await sleep(500)
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Ask anything')?.click() })
  await page.waitForSelector('.george form input:not([type=file])', { timeout: 10000 })
}

const btn = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll('.george button')].find((x) => (x.getAttribute('aria-label') || x.textContent).trim() === l); if (b) { b.click(); return true } return false }, label)
const newChat = async (page) => { await btn(page, 'New chat'); await sleep(500) }

/** Type into the chat box and send; wait until the answer has stopped changing. */
async function type(page, q, { wait = 25000 } = {}) {
  const n = await page.evaluate(() => document.querySelector('.george-log').children.length)
  await page.evaluate((text) => {
    const i = document.querySelector('.george form input:not([type=file])')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, text)
    i.dispatchEvent(new Event('input', { bubbles: true }))
    setTimeout(() => i.form.requestSubmit(), 120)
  }, q)
  const t0 = Date.now(); let last = '', same = 0
  while (Date.now() - t0 < wait) {
    await sleep(300)
    const s = await page.evaluate(() => ({ n: document.querySelector('.george-log').children.length, t: document.querySelector('.george-log').innerText }))
    if (s.t === last) same++; else { same = 0; last = s.t }
    if (same >= 5 && s.n > n) break
  }
  return lastAnswer(page)
}
const lastAnswer = (page) => page.evaluate(() => { const k = [...document.querySelector('.george-log').children].filter((e) => e.classList.contains('from-george')); return k.length ? k[k.length - 1].innerText.replace(/\n+/g, ' | ') : '' })

const state = (page) => page.evaluate(() => { const t = document.querySelector('.george-talk'); return t ? t.innerText.replace(/\n+/g, ' / ') : '(no talk)' })
const stateLine = async (page) => (await state(page)).split(' / ')[0]
const hist = (page) => page.evaluate(() => window.__hist.map((h) => h.s))
const clearHist = (page) => page.evaluate(() => { window.__hist.length = 0 })

/** Say something to Talk: queue the scripted transcript, then raise the speech level for a moment. */
async function say(page, transcript, { ms = 1100, level = 0.7 } = {}) {
  if (transcript) await ctl(`transcript=${encodeURIComponent(transcript)}`)
  await page.evaluate((v) => window.__mic.level(v), level)
  await sleep(ms)
  await page.evaluate(() => window.__mic.level(0))
}

async function waitFor(page, fn, { timeout = 15000, every = 150, arg } = {}) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) { if (await page.evaluate(fn, arg)) return true; await sleep(every) }
  return false
}
const waitState = (page, re, timeout = 15000) => waitFor(page, (r) => { const t = document.querySelector('.george-talk'); return !!t && new RegExp(r, 'i').test(t.innerText.split('\n')[0]) }, { timeout, arg: re })

const startTalk = async (page) => { await btn(page, 'Talk with George'); return waitState(page, 'Listening', 8000) }
const endTalk = async (page) => { await page.evaluate(() => { [...document.querySelectorAll('.george button')].find((x) => /End and show chat/.test(x.textContent))?.click() }); await sleep(500) }
const resume = async (page) => { await page.evaluate(() => document.querySelector('.george-orb')?.click()); await sleep(900) }
const tick = (page, label) => page.evaluate((l) => [...document.querySelectorAll('.george-talk label')].find((x) => x.textContent.includes(l))?.querySelector('input')?.click(), label)
const checked = (page, label) => page.evaluate((l) => [...document.querySelectorAll('.george-talk label')].find((x) => x.textContent.includes(l))?.querySelector('input')?.checked, label)
// clips only: the silent data: clip that unlocks audio on a tap is not speech
const plays = (page) => page.evaluate(() => window.__plays.filter((p) => p.src !== 'data:audio/wav;base64,UklGRrQBAABXQV').map((p) => ({ id: p.id, events: p.events.map((e) => e[0]) })))
const said = (page) => page.evaluate(() => window.__said.slice())
const liveTracks = (page) => page.evaluate(() => window.__mic.tracks.filter((t) => t.readyState === 'live').length)
const questions = async () => (await log()).filter((x) => x.kind === 'chat' && /"message"/.test(x.detail)).map((x) => { try { return JSON.parse(x.detail).message } catch { return (x.detail.match(/"message":"([^"]*)"/) || [])[1] } })
const speaks = async () => (await log()).filter((x) => x.kind === 'speak').map((x) => x.detail)
const shot = async (page, name) => { const f = path.join(SHOTS, name + '.png'); await page.screenshot({ path: f }); return f }

// A read-only query against the disposable scratch database, for the checks that look at what the server really recorded.
const sql = async (q) => require('node:child_process').execFileSync('docker', ['exec', '-i', process.env.AI_E2E_PG || 'hsw_rebuild_pg', 'psql', '-U', 'postgres', '-tA', '-c', q]).toString()

module.exports = { sql, puppeteer, launch, open, openGeorge, btn, newChat, type, lastAnswer, state, stateLine, hist, clearHist, say, waitFor, waitState, startTalk, endTalk, resume, tick, checked, plays, said, liveTracks, questions, speaks, shot, ctl, log, sleep, dismiss, evalIn, SHOTS, API, BASE }
