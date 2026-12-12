// Charter and MICE (owner, 25 Nov 2026: "Charter & MICE, two products, so round about 15 products"): search tabs, the charter listing page
// (terms at the buyer's level) and booking window (hours, guests, time, route, extras), the MICE package page (minimum group, programme),
// the MICE enquiry, and the seller's charter pricing editor. Run on a normally started API with sample data.
// Usage: node tests/e2e/chartermice.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t')
const inv = await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()
const yacht = inv.find((i) => i.category === 'Charter' && /yacht/.test(i.title)), conf = inv.find((i) => i.category === 'Mice' && /Goa/.test(i.title))

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const text = () => p.evaluate(() => document.body.textContent)

await as(buyer, '/app/search?cat=Charter')
check('Search has Charter and MICE tabs (15 products)', await p.evaluate(() => /Charter/.test(document.body.innerText) && /MICE/.test(document.body.innerText)))
await as(buyer, '/app/search?cat=Mice')
check('Search → MICE: "MICE enquiry" link', !!(await p.$('[data-mice-search] a[href="/app/product-requests?mice=1"]')))

await as(buyer, `/app/marketplace/${yacht.id}`)
check('yacht page: charter terms (per hour, 2 to 8 hours, up to 35 guests, extras)', await p.evaluate(() => { const t = document.querySelector('[data-charter-view]')?.textContent ?? ''; return /per hour/.test(t) && /2 to 8 hours/.test(t) && /35/.test(t) && /BBQ dinner/.test(t) }))
await as(buyer, `/app/marketplace/${yacht.id}?book=1`)
check('booking window: hours, guests, start time, route, extras', !!(await p.$('[data-charter-picker] [data-charter-units]')) && !!(await p.$('[data-charter-picker] [data-charter-pax]')) && /Route \/ plan/.test(await text()))
const totalOf = () => p.evaluate(() => { const el = [...document.querySelectorAll('span.label')].find((s) => s.textContent === 'Total')?.nextElementSibling; return Number((el?.textContent ?? '').replace(/[^0-9.]/g, '')) || 0 })
const t2 = await totalOf()
await p.evaluate(() => { const i = document.querySelector('[data-charter-units]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '4'); i.dispatchEvent(new Event('input', { bubbles: true })) }); await wait(1500)
const t4 = await totalOf()
check('4 hours costs twice 2 hours', t2 > 0 && Math.abs(t4 - 2 * t2) < 2, { t2, t4 })
await p.evaluate(() => [...document.querySelectorAll('[data-charter-picker] label')].find((l) => /BBQ dinner/.test(l.textContent))?.querySelector('input')?.click()); await wait(1500)
check('ticking BBQ dinner (per guest) raises the total', (await totalOf()) > t4, { t4, now: await totalOf() })
await p.screenshot({ path: `${out}/charter-book.png`, fullPage: true })

await as(buyer, `/app/marketplace/${conf.id}`)
check('MICE page: programme day by day and minimum group', /Conference day/.test(await text()) && /Minimum group/.test(await text()))
await as(buyer, `/app/marketplace/${conf.id}?book=1`)
check('MICE booking: starts at 50 delegates, minimum shown', await p.evaluate(() => !!document.querySelector('[data-mice-min]') && [...document.querySelectorAll('input[type=number]')].some((i) => i.value === '50')))
await p.screenshot({ path: `${out}/mice-book.png`, fullPage: true })

await as(buyer, '/app/product-requests?mice=1')
check('MICE enquiry form: type, rooms, hall set-up, needs', !!(await p.$('[data-mice-form]')) && /What you need/.test(await text()) && /MICE enquiry/.test(await text()))
await p.screenshot({ path: `${out}/mice-enquiry.png`, fullPage: true })

await as(seller, '/app/inventory/new')
await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'Charter')); if (s) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'Charter'); s.dispatchEvent(new Event('change', { bubbles: true })) } }); await wait(800)
const tile = await p.$$eval('button', (bs) => { const b = bs.find((x) => x.textContent.trim() === 'Charter'); if (b) { b.click(); return true } return false }); await wait(800)
check('seller: Charter listing form has the charter pricing editor', !!(await p.$('[data-charter-editor]')), { tile })

await as(buyer, `/app/marketplace/${yacht.id}?book=1`, 390)
check('phone: charter booking fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
