// Buying / Selling and Paying / Receiving colours (23 Nov 2026): rows, cards, booking window, page titles, header line, the money screens,
// and the colours chosen on Settings → Appearance (own choice + admin default for everyone).
// Usage: node tests/e2e/bookingside.mjs [outDir]
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const skyline = await tok('skyline@eventgaruda.com'); const globe = await tok('globe@eventgaruda.com'); const admin = await tok('admin@eventgaruda.com', 'Admin@1234')

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage(); const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewport({ width: 1440, height: 900 })
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.removeItem('m4t.appearance') }, skyline)
const tags = () => page.$$eval('tbody td:first-child', (tds) => tds.map((td) => td.className))
const chips = () => page.$$eval('tbody span', (s) => s.map((x) => x.textContent.trim()).filter((t) => /^(Purchase|Sale|In-house)$/.test(t)))
const titleTags = () => page.evaluate(() => [...document.querySelectorAll('main h1 span, main .mb-6 > span')].map((s) => s.textContent.trim()).filter((t) => /^(Purchase|Sale|Paying|Receiving)$/.test(t)))
const cssVar = (n) => page.evaluate((x) => getComputedStyle(document.documentElement).getPropertyValue(x).trim(), n)
const edgeColor = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const cs = getComputedStyle(el); return cs.boxShadow && cs.boxShadow !== 'none' ? (cs.boxShadow.match(/rgba?\([^)]*\)/) || [cs.borderLeftColor])[0] : cs.borderLeftColor }, sel)

await page.goto(BASE + '/app/sales', { waitUntil: 'networkidle2' }); await wait(800)
let c = await chips(); let e = await tags()
check('Sales: rows tagged Selling (or In-house) with the selling edge', c.length > 0 && c.every((t) => t !== 'Purchase') && e.some((x) => x.includes('side-sell')), { c, e: e.slice(0, 3) })
check('Sales title shows Selling once', JSON.stringify(await titleTags()) === '["Sale"]', await titleTags())
check('default selling colour is green', await edgeColor('tbody td.side-sell') === 'rgb(5, 150, 105)', await edgeColor('tbody td.side-sell'))
await page.screenshot({ path: `${out}/side-sales.png` })
const row = await page.$('tbody tr'); if (row) { await row.click(); await wait(800) }
check('booking window says "You\'re selling to"', await page.evaluate(() => document.body.textContent.includes("Sale to") || document.body.textContent.includes('In-house booking')))
check('booking window: payment box in the Receiving colour', await page.evaluate(() => !!document.querySelector('[role=dialog] .side-receive.s-edge')))
await page.screenshot({ path: `${out}/side-sales-detail.png` })

await page.evaluate((t) => localStorage.setItem('m4t.token', t), globe)
await page.goto(BASE + '/app/trips', { waitUntil: 'networkidle2' }); await wait(800)
c = await chips(); e = await tags()
check('Trips: rows tagged Buying with the buying edge', c.length > 0 && c.every((t) => t === 'Purchase') && e.every((x) => x.includes('side-buy')), { c, e: e.slice(0, 3) })
await page.screenshot({ path: `${out}/side-trips.png` })
const r2 = await page.$('tbody tr'); if (r2) { await r2.click(); await wait(800) }
check('booking window says "You\'re buying from"', await page.evaluate(() => document.body.textContent.includes("Purchase from")))
check('booking window: payment box in the Paying colour', await page.evaluate(() => !!document.querySelector('[role=dialog] .side-pay.s-edge')))

await page.evaluate((t) => localStorage.setItem('m4t.token', t), skyline)
// Every screen of the Buy / Sell menus and the money screens: header line + tag by the title; mixed screens none.
const screen = async (path) => { await page.goto(BASE + path, { waitUntil: 'networkidle2' }); await wait(700); return page.evaluate(() => ({ line: document.querySelector('header')?.className ?? '', tag: document.querySelector('main h1')?.textContent ?? '' })) }
for (const [path, side, word] of [['/app/marketplace', 'buy', 'Purchase'], ['/app/search', 'buy', 'Purchase'], ['/app/product-requests', 'buy', 'Purchase'], ['/app/inventory', 'sell', 'Sale'], ['/app/stock-risk', 'sell', 'Sale'], ['/app/offers', 'sell', 'Sale'],
  ['/app/platform-fees', 'pay', 'Paying'], ['/app/price-service', 'pay', 'Paying'], ['/app/plans', 'pay', 'Paying'], ['/app/receive-payments', 'receive', 'Receiving']]) {
  const r = await screen(path)
  check(`${path}: ${word} theme`, r.line.includes(`side-${side}`) && r.line.includes('s-line') && r.tag.includes(word), r)
}
const dash = await screen('/app')
check('Dashboard stays plain', !dash.line.includes('s-line') && !/Purchase|Sale|Paying|Receiving/.test(dash.tag), dash)
await page.goto(BASE + '/app/payments', { waitUntil: 'networkidle2' }); await wait(800)
check('Payments follow-up, To collect: Receiving', JSON.stringify(await titleTags()) === '["Receiving"]' && await page.evaluate(() => [...document.querySelectorAll('.card')].every((x) => !x.className.includes('side-pay'))), await titleTags())
await page.goto(BASE + '/app/payments?tab=pay', { waitUntil: 'networkidle2' }); await wait(800)
check('Payments follow-up, To pay: Paying', JSON.stringify(await titleTags()) === '["Paying"]', await titleTags())
await page.goto(BASE + '/app/marketplace', { waitUntil: 'networkidle2' }); await wait(700)
await page.screenshot({ path: `${out}/side-market.png` })

// Appearance: own colours (just for me)
await page.goto(BASE + '/app/appearance', { waitUntil: 'networkidle2' }); await wait(800)
await page.click('[data-side-role="sell"] button[aria-label="Sale: Violet"]'); await wait(300)
await page.click('[data-side-role="pay"] button[aria-label="Paying: Rose"]'); await wait(300)
check('Appearance: own Selling colour applied at once', await cssVar('--side-sell') === '#7c3aed', await cssVar('--side-sell'))
await page.screenshot({ path: `${out}/side-appearance.png`, fullPage: true })
await page.goto(BASE + '/app/sales', { waitUntil: 'networkidle2' }); await wait(800)
check('Sales rows follow the own colour', await edgeColor('tbody td.side-sell') === 'rgb(124, 58, 237)', await edgeColor('tbody td.side-sell'))
await page.goto(BASE + '/app/platform-fees', { waitUntil: 'networkidle2' }); await wait(500)
check('Paying colour follows the own choice', await cssVar('--side-pay') === '#e11d48', await cssVar('--side-pay'))

// Admin default for everyone
const put = async (body) => (await fetch(BASE + '/api/ui', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify(body) })).json()
const cur = await (await fetch(BASE + '/api/ui', { headers: { Authorization: 'Bearer ' + admin } })).json()
const saved = await put({ ...cur, buy: 'indigo', receive: 'nope' })
check('admin default saved (bad colour falls back)', saved.buy === 'indigo' && saved.receive === 'teal', saved)
await page.evaluate(() => localStorage.removeItem('m4t.appearance'))
await page.goto(BASE + '/app/marketplace', { waitUntil: 'networkidle2' }); await wait(800)
check('everyone without an own choice gets the admin default', await cssVar('--side-buy') === '#4f46e5', await cssVar('--side-buy'))
await put({ ...cur })

await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await page.goto(BASE + '/app/sales', { waitUntil: 'networkidle2' }); await wait(800)
check('phone: cards have the coloured edge', await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.className.includes('side-sell s-edge'))))
check('phone: page not wider than the screen', await page.evaluate(() => document.documentElement.scrollWidth <= 390), await page.evaluate(() => document.documentElement.scrollWidth))
await page.goto(BASE + '/app/appearance', { waitUntil: 'networkidle2' }); await wait(800)
check('phone: Appearance not wider than the screen', await page.evaluate(() => document.documentElement.scrollWidth <= 390), await page.evaluate(() => document.documentElement.scrollWidth))
await page.screenshot({ path: `${out}/side-phone.png` })
check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
