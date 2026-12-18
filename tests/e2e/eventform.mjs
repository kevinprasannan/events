// Event creation screens (EventGaruda phase 5): with only Events on, Add / Edit listing has no Product step and starts at Basics, the page
// says "Add an event", My events uses event wording. Run on a normally started API with sample data. Usage: node tests/e2e/eventform.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const token = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'networkapi@eventgaruda.com', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  // A real browser (not marked automated) so the wizard shows one step at a time.
  await p.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token)
  await p.goto(B + '/app/inventory/new', { waitUntil: 'networkidle2' }); await wait(1500)
  const text = await p.evaluate(() => document.body.innerText)
  check('the page says "Add an event"', /Add an event/.test(text), text.slice(0, 200))
  const steps = await p.$$eval('[data-wizard="steps"] nav button, [data-wizard="steps"] aside button', (bs) => bs.map((b) => b.textContent.trim()).filter(Boolean))
  check('no Product step in the wizard', !steps.some((s) => /^\d*\s*Product\b/.test(s)), steps)
  check('the first visible step is Basics', await p.$eval('[data-wiz="basics"]', (e) => !e.classList.contains('hidden')) && await p.$eval('[data-wiz="product"]', (e) => e.classList.contains('hidden')))
  check('no Prices step (prices by customer type / market price check removed)', !steps.some((s) => /Prices/.test(s)), steps)
  const all = await p.evaluate(() => document.body.textContent)
  check('no "Price by customer type" or "Market price check" on the page', !/Price by customer type|Market price check/.test(all))
  await p.screenshot({ path: `${out}/eventform.png` })
  await p.goto(B + '/app/inventory', { waitUntil: 'networkidle2' }); await wait(1200)
  const inv = await p.evaluate(() => document.body.innerText)
  check('My events page: title, button and tabs in event words', /My events/.test(inv) && /Add an event/.test(inv) && !/My Inventory|Add a listing|Add inventory/.test(inv), inv.slice(0, 300))
  check('no page errors', errors.length === 0, errors)
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
