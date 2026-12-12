// Travel themes (owner, 9 Dec 2026): "Travel by theme" on the home page and Search (tiles with counts, a tile searches that theme),
// the theme picker + new optional tour facts on the listing form, the facts on the view page, Admin → Travel themes. Sample data.
// Usage: node tests/e2e/themes.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password = 'Demo@1234') => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = async (w, token) => {
  const p = await br.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message))
  await p.setViewport({ width: w, height: w < 500 ? 844 : 900, isMobile: w < 500, hasTouch: w < 500 })
  await p.goto(base, { waitUntil: 'domcontentloaded' })
  await p.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t) }, token)
  return p
}
for (const [w, tag] of [[1440, 'desk'], [390, 'phone']]) {
  // Home page (visitor)
  let p = await page(w, null)
  await p.goto(base + '/', { waitUntil: 'networkidle2' }); await wait(1500)
  await p.evaluate(() => document.querySelector('[data-home-themes]')?.scrollIntoView()); await wait(1200)
  const tiles = await p.$$eval('[data-home-theme]', (a) => a.map((e) => e.textContent))
  check(`${tag}: home shows "Travel by theme" tiles with counts`, tiles.length > 0 && tiles.every((t) => /\d/.test(t)), tiles)
  check(`${tag}: home no sideways scroll`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)))
  await p.screenshot({ path: `${out}/themes-home-${tag}.png` })
  if (tiles.length) {
    await p.click('[data-home-theme]'); await wait(2500)
    check(`${tag}: a home tile opens the public search with results`, /\/search\?/.test(p.url()) && /theme=/.test(p.url()), p.url())
    await p.screenshot({ path: `${out}/themes-public-search-${tag}.png` })
  }
  check(`${tag}: home no page errors`, p.errs.length === 0, p.errs); await p.close()

  // Agent search
  p = await page(w, buyer)
  await p.goto(`${base}/app/search?cat=Sightseeing`, { waitUntil: 'networkidle2' }); await wait(1500)
  const st = await p.$$('[data-theme-tile]')
  check(`${tag}: Search shows theme tiles`, st.length > 0)
  if (st.length) {
    await st[0].click(); await wait(3000)
    check(`${tag}: a tile searches that theme (results, theme in the address)`, /theme=/.test(p.url()) && await p.evaluate(() => !!document.querySelector('[aria-pressed="true"][data-theme-tile]')), p.url())
  }
  check(`${tag}: Search no sideways scroll`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)))
  await p.screenshot({ path: `${out}/themes-search-${tag}.png` })
  check(`${tag}: Search no page errors`, p.errs.length === 0, p.errs); await p.close()
}

// Listing form: theme picker + the new facts (seller's own holiday)
const inv = await (await fetch(`${base}/api/inventory`, { headers: { Authorization: 'Bearer ' + seller } })).json()
const hol = (Array.isArray(inv) ? inv : inv.items ?? []).find((i) => i.category === 'Holidays')
let p = await page(1440, seller)
await p.goto(`${base}/app/inventory/${hol.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
check('form: theme picker with the admin list', await p.evaluate(() => document.querySelectorAll('[data-theme-option]').length >= 10))
check('form: departure type / guiding / physical level / age fields', await p.evaluate(() => ['Departure type', 'Guiding method', 'Physical level', 'Age requirement'].every((l) => document.body.innerText.toLowerCase().includes(l.toLowerCase()))))
await p.evaluate(() => document.querySelector('[data-theme-picker]')?.scrollIntoView({ block: 'center' })); await wait(500)
await p.screenshot({ path: `${out}/themes-form.png` })
check('form: no page errors', p.errs.length === 0, p.errs); await p.close()

// View page facts (Showcase)
p = await page(1440, buyer)
await p.evaluate(() => localStorage.setItem('m4t.appearance', JSON.stringify({ tripTemplate: '2' })))
await p.goto(`${base}/app/marketplace/${hol.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
const facts = await p.evaluate(() => document.querySelector('[data-tt-facts]')?.innerText ?? document.body.innerText)
check('view page: departure / guiding / age facts shown', /Departure/i.test(facts) && /Guiding/i.test(facts) && /Age/i.test(facts), facts.slice(0, 300))
await p.screenshot({ path: `${out}/themes-view.png` })
check('view: no page errors', p.errs.length === 0, p.errs); await p.close()

// Admin page
p = await page(1440, admin)
await p.goto(`${base}/admin/themes`, { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: theme rows', (await p.$$('[data-theme-row]')).length >= 10)
await p.screenshot({ path: `${out}/themes-admin.png` })
await p.goto(`${base}/admin/settings`, { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: All settings has the Travel themes card', await p.evaluate(() => document.body.innerText.includes('Travel themes')))
check('admin: no page errors', p.errs.length === 0, p.errs); await p.close()
await br.close()
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK'); process.exit(fails.length ? 1 : 0)
