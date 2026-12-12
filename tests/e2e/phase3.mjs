// Phone design, phase 3 (27 Nov 2026, design review): Marketplace list / grid toggle (list rows with price + chips, remembered per browser,
// list by default on phones, grid on desktop), Sales / My Trips status tabs with counts + "Load more" (25 at a time) and a notification
// deep link to a booking that isn't on page 1, the smaller Buying / Selling chip on phone rows, Payments follow-up groups with
// "Show more", admin Agents / Live Monitor / Health monitor as cards on phones, the Sales targets accordion (+ Add a product target,
// sticky Save bar), 390 px everywhere, no page errors.
// Run on a normally started API with sample data (Development), frontend built. Makes a few bookings (paid separately) so a payments
// group has more than 10. Usage: BASE=http://127.0.0.1:5111 node tests/e2e/phase3.mjs [outDir]
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
fs.mkdirSync(out, { recursive: true })
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, tok, body) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json() } catch { /* empty */ } return [r.status, j] }
const login = async (id, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: id, password: pw }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')

// ---- data: 30+ sales (for paging) and 11+ bookings paid separately (for "Show more") ----
const visas = (await call('GET', '/marketplace?category=Visa&pageSize=50', buyer))[1].items.filter((i) => i.title.startsWith('ALL') && i.seller.agencyName.startsWith('Test Agency - Premium Plus API'))
const offline = visas.find((v) => v.bookingMode === 'Offline') ?? visas[0]
const day = new Date(Date.now() + 25 * 864e5).toISOString().slice(0, 10)
const book = (k, payDirect) => call('POST', '/bookings', buyer, { inventoryId: offline.id, quantity: 1, travelDate: day, travellers: [{ name: `Phase Three ${k}`, age: 30, gender: 'Male' }], customerName: `Phase Three ${k}`, customerPhone: '+919876500001', payDirect, rate: { optionId: '' } })
let collect = (await call('GET', '/payfollow?role=collect', seller))[1]
const nodate = () => collect.items.filter((i) => i.bucket === 'nodate').length
for (let k = nodate(); k < 12; k++) await book(k, true)
collect = (await call('GET', '/payfollow?role=collect', seller))[1]
let sales = (await call('GET', '/bookings?scope=sales&page=1&pageSize=25', seller))[1]
for (let k = sales.total; k < 30; k++) await book(100 + k, false)
sales = (await call('GET', '/bookings?scope=sales&page=1&pageSize=25', seller))[1]
check('data: 30+ sales and 11+ payments without a date', sales.total >= 30 && nodate() > 10, [sales.total, nodate()])

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const phone = async () => { await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await p.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36') }
const desk = async () => { await p.setViewport({ width: 1366, height: 900 }); await p.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36') }
const as = async (tok, url, keep) => {
  await p.goto(B + '/about', { waitUntil: 'domcontentloaded' })
  await p.evaluate((t, keep) => { if (!keep) localStorage.removeItem('m4t.market.view'); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.tours.seen', '1'); localStorage.setItem('m4t.install.dismissed', '1') }, tok, !!keep)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(800)
}
const wide = () => p.evaluate(() => document.documentElement.scrollWidth)
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` })

// ---- 1. Marketplace list / grid ----
await phone(); await as(buyer, '/app/marketplace')
check('phone: Marketplace opens as a list', await p.$eval('[data-market-view]', (e) => e.getAttribute('data-market-view')) === 'list' && !!(await p.$('[data-market-list]')))
const rows = await p.$$eval('[data-market-row]', (rs) => rs.map((r) => ({ h: r.getBoundingClientRect().height, price: r.querySelector('[data-row-price]')?.textContent ?? '', chips: !!r.querySelector('[data-row-chips] [data-handshake], [data-row-chips] span'), action: r.querySelector('[data-row-action]')?.textContent ?? '' })))
check('list rows: a price on each row', rows.length > 0 && rows.every((r) => /\d|request/i.test(r.price)), rows.slice(0, 3))
check('list rows: handshake chips on the row', rows.some((r) => r.chips) && !!(await p.$('[data-market-row] [data-handshake]')))
check('list rows: Book / Request action', rows.every((r) => /Book|Request|^$/.test(r.action)) && rows.some((r) => r.action))
check('list rows: compact (under 250 px each on average; a grid card is ~430)', rows.reduce((a, r) => a + r.h, 0) / rows.length < 250, rows.reduce((a, r) => a + r.h, 0) / rows.length)
check('list: 390 px', await wide() <= 390, await wide())
await shot('p3-market-list-m')
const listH = await p.evaluate(() => document.querySelector('[data-market-list]').getBoundingClientRect().height)
await p.click('[data-view-btn="grid"]'); await wait(400)
const gridH = await p.evaluate(() => document.querySelector('[data-market-grid]')?.getBoundingClientRect().height ?? 0)
check('Grid toggle: cards, and the list is much shorter', !!(await p.$('[data-market-grid]')) && listH < gridH * 0.75, { listH, gridH })
check('choice remembered in m4t.market.view', await p.evaluate(() => localStorage.getItem('m4t.market.view')) === 'grid')
await p.reload({ waitUntil: 'networkidle2' }); await wait(600)
check('after reload: still grid', !!(await p.$('[data-market-grid]')))
check('toggle buttons 44 px on phones', await p.$$eval('[data-view-btn]', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 44)))
await p.click('[data-view-btn="list"]'); await wait(300)
await desk(); await as(buyer, '/app/marketplace')
check('desktop without a choice: grid', !!(await p.$('[data-market-grid]')))
await p.click('[data-view-btn="list"]'); await wait(400)
check('desktop list: rows with prices', (await p.$$('[data-market-row] [data-row-price]')).length > 0)
await shot('p3-market-list-d')

// ---- 2. Sales / My Trips tabs + Load more + deep link ----
await phone(); await as(seller, '/app/sales')
const tabs = await p.$$eval('[data-booking-tab]', (ts) => ts.map((t) => [t.getAttribute('data-booking-tab'), Number(t.querySelector('[data-count]')?.textContent)]))
check('Sales: 5 status tabs with counts', tabs.length === 5 && tabs.every(([, n]) => Number.isFinite(n)), tabs)
const cnt = Object.fromEntries(tabs)
check('Sales: tab counts match the API', cnt.all === sales.total && cnt.action === sales.counts.action && cnt.pending === sales.counts.pending, [cnt, sales.counts])
const shown = () => p.$eval('[data-shown]', (e) => e.textContent)
check('Sales: 25 shown first', (await shown()).startsWith('Showing 25 of'), await shown())
check('Sales: phone cards, 390 px', (await p.$$('button.s-edge')).length >= 25 && await wide() <= 390, await wide())
check('Sales rows: Selling chip kept, small on phones', await p.evaluate(() => { const c = [...document.querySelectorAll('[data-side-chip]')].filter((x) => x.offsetParent && x.closest('button.s-edge')); return c.length > 0 && c.every((x) => x.getBoundingClientRect().width <= 24 && /Sale|In-house/.test(x.textContent)) }))
await shot('p3-sales-m')
await p.click('[data-load-more]'); await wait(1200)
check('Load more: the next 25', (await shown()).startsWith(`Showing ${Math.min(50, sales.total)} of`), await shown())
await p.evaluate(() => document.querySelector('[data-booking-tab="pending"]').click()); await wait(1000)
check('Pending tab: only pending, URL ?tab=pending', p.url().includes('tab=pending') && await p.evaluate(() => [...document.querySelectorAll('button.s-edge')].filter((b) => b.offsetParent).every((b) => /Pending/.test(b.textContent))))
const p2 = (await call('GET', '/bookings?scope=sales&page=2&pageSize=25', seller))[1].items[0]
await as(seller, `/app/sales?booking=${p2.id}&chat=1`); await wait(1200)
check('deep link to a booking not on page 1 opens it', await p.evaluate((ref) => !!document.querySelector('[role=dialog]') && document.querySelector('[role=dialog]').textContent.includes(ref), p2.reference), p2.reference)
await p.keyboard.press('Escape')
await as(buyer, '/app/trips')
check('My Trips: tabs + Load more', (await p.$$('[data-booking-tab]')).length === 5 && !!(await p.$('[data-load-more]')))
check('Trips rows: Buying chip small', await p.evaluate(() => { const c = [...document.querySelectorAll('[data-side-chip="buy"]')].filter((x) => x.offsetParent && x.closest('button.s-edge')); return c.length > 0 && c.every((x) => x.getBoundingClientRect().width <= 24) }))
check('My Trips: 390 px', await wide() <= 390, await wide())
await shot('p3-trips-m')

// ---- 3. Payments follow-up: groups + Show more ----
await as(seller, '/app/payments')
const g = await p.$$eval('[data-pay-group]', (gs) => gs.map((x) => [x.getAttribute('data-pay-group'), x.querySelectorAll(':scope > .card').length]))
check('Payments: grouped (no date yet group with 10 shown)', g.some(([k, n]) => k === 'nodate' && n === 10), g)
const tile = await p.evaluate(() => document.body.textContent.includes('Later'))
await p.click('[data-pay-group="nodate"] [data-show-more]'); await wait(400)
check('Show more: the rest of the group', await p.$eval('[data-pay-group="nodate"]', (x) => x.querySelectorAll(':scope > .card').length) === Math.min(30, nodate()), nodate())
check('Payments: totals tiles still there, 390 px', tile && await wide() <= 390, await wide())
await shot('p3-payments-m')

// ---- 4. admin tables as cards ----
await as(admin, '/admin/agents')
check('admin Agents: cards on phones, table hidden', (await p.$$('[data-agent-card]')).length > 0 && await p.evaluate(() => !document.querySelector('table')?.offsetParent))
check('admin Agents card: plan, status, manager and the actions visible', await p.evaluate(() => { const c = document.querySelector('[data-agent-card]'); const r = c.getBoundingClientRect(); return /Change plan/.test(c.textContent) && /Manager/.test(c.textContent) && [...c.querySelectorAll('button')].every((b) => b.getBoundingClientRect().right <= r.right + 1) }))
check('admin Agents: 390 px', await wide() <= 390, await wide())
await shot('p3-admin-agents-m')
await as(admin, '/admin/live-monitor')
check('Live Monitor: requests as cards (or nothing open)', (await p.$$('[data-eagle-card]')).length > 0 || await p.evaluate(() => /Nothing open here/.test(document.body.textContent)))
check('Live Monitor: 390 px', await wide() <= 390, await wide())
await shot('p3-admin-live-m')
await as(admin, '/admin/health')
check('Health monitor: endpoints as cards', (await p.$$('[data-ep-cards] li')).length > 0)
check('Health monitor: 390 px', await wide() <= 390, await wide())
await p.evaluate(() => document.querySelector('[data-ep-cards]')?.scrollIntoView()); await shot('p3-admin-health-m')
await desk(); await as(admin, '/admin/agents')
check('desktop Agents: the table', await p.evaluate(() => !!document.querySelector('table')?.offsetParent && !document.querySelector('[data-agent-cards]')?.offsetParent))

// ---- 5. targets accordion ----
await phone(); await as(seller, '/app/targets')
// an achieved target (e.g. from targets.mjs) shows the celebration over the page first: close it
if (await p.$('[data-target-celebration]')) { await p.keyboard.press('Escape'); await wait(400) }
check('Targets: groups as an accordion', (await p.$$('[data-target-group]')).length >= 2 && !!(await p.$('[data-target-group-toggle="product"]')))
const prodRows = await p.$$eval('[data-target-group="product"] [data-target-row]', (r) => r.length)
const prodOpts = await p.$$eval('[data-target-add="product"] option', (o) => o.filter((x) => x.value).map((x) => x.value))
check('Targets: only products with a target shown, the rest under "+ Add a product target"', prodOpts.length > 0 && prodRows + prodOpts.length >= 10, [prodRows, prodOpts.length])
await p.select('[data-target-add="product"]', prodOpts[0]); await wait(300)
check('+ Add: the product row appears', !!(await p.$(`[data-target-row="${prodOpts[0]}"]`)))
const bar = await p.evaluate(() => { document.querySelector('[data-target-group="product"]').scrollIntoView({ block: 'start' }); const b = document.querySelector('[data-target-savebar]'); const r = b.getBoundingClientRect(); return { pos: getComputedStyle(b).position, bottom: r.bottom, top: r.top, h: innerHeight } })
check('Save bar sticks on screen above the tab bar', bar.pos === 'sticky' && bar.bottom <= bar.h - 55 && bar.top > 0, bar)
await p.type(`[data-target-row="${prodOpts[0]}"] [data-target-input="count"]`, '7')
await shot('p3-targets-m')
check('Save button not covered (Payment help lifts above the bar)', await p.$eval('[data-target-save]', (b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && b.contains(document.elementFromPoint(r.right - 4, r.top + r.height / 2)) }))
await p.click('[data-target-save]'); await wait(1500)
await p.reload({ waitUntil: 'networkidle2' }); await wait(800)
check('saved: the row stays shown after reload', !!(await p.$(`[data-target-row="${prodOpts[0]}"]`)))
await p.click('[data-target-group-toggle="product"]'); await wait(200)
check('accordion closes a group', !(await p.$('[data-target-group="product"] [data-target-row]')))
check('Targets: 390 px', await wide() <= 390, await wide())
// clean up the test target
const month = (await call('GET', '/targets', seller))[1].month
const [kind, ref] = prodOpts[0].split(':')
await call('PUT', '/targets', seller, { month, replace: false, items: [{ kind, refId: Number(ref), currency: 'INR', valueTarget: null, countTarget: null }] })

check('no page errors', errors.length === 0, errors)
await br.close()
console.log(fails.length ? `\nFAILURES: ${fails.length}\n- ${fails.join('\n- ')}` : '\nALL OK')
process.exit(fails.length ? 1 : 0)
