// Holiday package choices (owner, 26 Nov 2026): the listing page shows the choices, the booking window lets the agent pick hotel
// category / flights / transport / meals and the total follows; the seller's package builder has the "Choices for buyers" editor.
// Run on a normally started API with sample data. Usage: node tests/e2e/pkgchoices.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t')
const kerala = (await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()).find((i) => /Kerala Complete/.test(i.title))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500)
}
await as(buyer, `/app/marketplace/${kerala.id}`)
check('listing page: the choices (hotels, flights, transport, meals)', await p.evaluate(() => { const t = document.querySelector('[data-pkg-choices-view]')?.textContent ?? ''; return /Deluxe 4★/.test(t) && /IndiGo/.test(t) && /SUV/.test(t) && /MAP/.test(t) }))
await as(buyer, `/app/marketplace/${kerala.id}?book=1`)
const totalOf = () => p.evaluate(() => { const el = [...document.querySelectorAll('span.label')].find((s) => s.textContent === 'Total')?.nextElementSibling; return Number((el?.textContent ?? '').replace(/[^0-9.]/g, '')) || 0 })
check('booking window: one picker per group', await p.evaluate(() => document.querySelectorAll('[data-pkg-choices] [data-choice]').length >= 12))
const t0 = await totalOf()
await p.click('[data-choice="hotel:h5"]'); await wait(1500)
const t1 = await totalOf()
check('choosing Premium 5★ raises the total', t0 > 0 && t1 > t0, { t0, t1 })
await p.click('[data-choice="flight:f1"]'); await wait(1500)
check('adding IndiGo flights raises it again', (await totalOf()) > t1, { t1, now: await totalOf() })
await p.screenshot({ path: `${out}/pkg-choices.png`, fullPage: true })
await as(seller, `/app/inventory/${kerala.id}`)
check('seller: package builder has "Choices for buyers" with the 4 groups', await p.evaluate(() => document.querySelectorAll('[data-pkg-choices-editor] [data-pkg-group]').length === 4 && /Included in the base price/.test(document.body.textContent)))
await as(buyer, `/app/marketplace/${kerala.id}?book=1`, 390)
check('phone: booking with choices fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
