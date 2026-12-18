// Add an event: Sport, Tournament, Home team and Away team show only when the event type is Sports (a comedy night has none),
// and choosing another type clears them. Run on a normally started API. Usage: node tests/e2e/sportfields.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const token = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'networkapi@eventgaruda.com', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
// Labels of the boxes on the page, and the <select> under a given label.
const labels = (p) => p.$$eval('label', (ls) => ls.map((l) => l.textContent.trim()))
const pick = (p, label, value) => p.evaluate((label, value) => {
  const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(label))
  const s = l && (l.querySelector('select') || document.getElementById(l.htmlFor) || l.parentElement.querySelector('select'))
  if (!s) return false
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
  set.call(s, value); s.dispatchEvent(new Event('change', { bubbles: true })); return true
}, label, value)
const sportBoxes = (ls) => ls.filter((t) => /^(Sport|Tournament \/ competition|Home team \/ player|Away team \/ player)/.test(t))
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, token)
  await p.goto(B + '/app/inventory/new', { waitUntil: 'networkidle2' }); await wait(1500)
  check('no sport boxes before an event type is chosen', sportBoxes(await labels(p)).length === 0, sportBoxes(await labels(p)))
  check('event type set to Comedy', await pick(p, 'Event type', 'Comedy')); await wait(300)
  check('Comedy: no Sport / Tournament / team boxes', sportBoxes(await labels(p)).length === 0, sportBoxes(await labels(p)))
  check('event type set to Sports', await pick(p, 'Event type', 'Sports')); await wait(300)
  check('Sports: all four sport boxes show', sportBoxes(await labels(p)).length === 4, sportBoxes(await labels(p)))
  await pick(p, 'Sport', 'Cricket')
  await pick(p, 'Event type', 'Concert'); await wait(300)
  check('Concert after Sports: the sport boxes go away', sportBoxes(await labels(p)).length === 0, sportBoxes(await labels(p)))
  await pick(p, 'Event type', 'Sports'); await wait(300)
  const sport = await p.evaluate(() => { const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith('Sport') && !x.textContent.includes('Tournament')); return l?.querySelector('select')?.value ?? null })
  check('back on Sports: the earlier sport was cleared', sport === '' || sport === null, sport)
  await p.screenshot({ path: `${out}/sportfields.png` })
  check('no page errors', errors.length === 0, errors)
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
