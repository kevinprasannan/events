// Airport services + Airssist (owner, 26 Nov 2026: "Airssist API, new product need to develop"): Search → Airport services tab, live Airssist
// packages (MP4's own account, simulated) and manual listings, the booking window (lead passenger, flight, add-ons, total), the admin section
// "MP4's Airssist account" on Supplier APIs, and the phone width (390 px). Start the API with Airssist__Simulated=true (or a development server
// with no Airssist address) and sample data. Turns MP4's account on for the test and off again.
// Usage: node tests/e2e/airport.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), buyer = await login('test.basic@test.m4t')
const put = (url, tok, body) => fetch(B + '/api' + url, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) })
const mp4 = await put('/admin/airport/mp4', admin, { enabled: true, environment: 'Test', marginPercent: 10, marginFixed: 0, key: 'e2e-test-key' })
check('admin switches on MP4\'s Airssist account', mp4.ok, mp4.status)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const searchDxb = async () => {
  const input = await p.$('[data-airport-search] input')
  await input.click(); await input.type('DXB'); await wait(500); await p.keyboard.press('Escape')
  await p.evaluate(() => [...document.querySelectorAll('[data-airport-search] button[type=submit]')][0]?.click())
  await p.waitForSelector('[data-airport-results]', { timeout: 30000 }).catch(() => null); await wait(800)
}

await as(buyer, '/app/search?cat=AirportService')
check('Search has the "Airport services" tab, selected', await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].some((t) => /Airport services/.test(t.textContent) && t.getAttribute('aria-selected') === 'true')))
check('airport search form: arrival / departure / transit, airport, time, passengers', !!(await p.$('[data-airport-search] form')) && await p.evaluate(() => ['Arrival', 'Departure', 'Transit'].every((t) => document.querySelector('[data-airport-search]').textContent.includes(t))))
await searchDxb()
const live = await p.$$('[data-airport-live]'), manual = await p.$$('[data-airport-listing]')
check('results: live Airssist packages (MP4 account)', live.length >= 3, { live: live.length })
check('results: the manual airport-service listing at Dubai', manual.length >= 1, { manual: manual.length })
await p.screenshot({ path: `${out}/airport-search.png`, fullPage: true })
await p.evaluate(() => [...document.querySelectorAll('[data-airport-live] button')].find((b) => b.textContent.trim() === 'Book')?.click()); await wait(1500)
check('booking window: lead passenger, arriving flight, add-ons, total', !!(await p.$('[data-airport-book]')) && !!(await p.$('[data-airport-flight="arrival"]'))
  && await p.evaluate(() => /Add-ons/.test(document.querySelector('[data-airport-book]').textContent) && /Total for the party/.test(document.querySelector('[data-airport-total]')?.textContent ?? '')))
await p.screenshot({ path: `${out}/airport-book.png`, fullPage: true })

await as(admin, '/admin/supplier-apis?tab=airport')
check('admin: "MP4\'s Airssist account" section (status Live, key never shown)', !!(await p.$('[data-airport-admin]')) && await p.evaluate(() => /Live/.test(document.querySelector('[data-airport-admin]').textContent) && !document.body.innerHTML.includes('e2e-test-key')))
check('admin: Airssist type card on Supplier APIs', await p.evaluate(() => /Airssist airport services/.test(document.body.textContent)))
await p.screenshot({ path: `${out}/airport-admin.png`, fullPage: true })

await as(buyer, '/app/search?cat=AirportService', 390)
const w1 = await p.evaluate(() => document.documentElement.scrollWidth)
await searchDxb()
const w2 = await p.evaluate(() => document.documentElement.scrollWidth)
check('phone 390 px: search and results fit', w1 <= 392 && w2 <= 392, { w1, w2 })
await p.evaluate(() => [...document.querySelectorAll('[data-airport-live] button')].find((b) => b.textContent.trim() === 'Book')?.click()); await wait(1500)
const w3 = await p.evaluate(() => document.documentElement.scrollWidth)
check('phone 390 px: booking window fits', w3 <= 392, { w3 })
await p.screenshot({ path: `${out}/airport-phone.png`, fullPage: true })

await put('/admin/airport/mp4', admin, { enabled: false, environment: 'Test', marginPercent: 10, marginFixed: 0 })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
