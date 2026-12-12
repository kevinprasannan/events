// Sales targets + the Matsya-yantra celebration (owner, 26 Nov 2026): admin Targets page (set + cards), the target card on the admin Overview →
// Sales pulse, the agency Targets page and its card on the Sales pulse, the celebration once per achieved target (not again after closing,
// Replay brings it back), the still picture for visitors who ask for less motion, read-only staff can't edit, 390 px, no page errors.
// Run on a normally started API with sample data. Usage: node tests/e2e/targets.mjs [outDir]   (BASE=http://127.0.0.1:5097 for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, tok, body, h = {}) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...h }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); return [r.status, t ? JSON.parse(t) : null] }
const login = async (id, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: id, password: pw }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234'), neha = await login('neha@staff.m4t')

// a confirmed sale this month, so the agency's "1 booking" target is reached
const listing = (await call('GET', '/inventory', seller))[1].find((i) => i.status === 'Active' && i.bookingMode === 'Online' && ['Activity', 'Sightseeing'].includes(i.category) && !i.useRateCalendar)
const it = (await call('GET', `/marketplace/${listing.id}`, buyer))[1]
const day = new Date(Math.max(Date.parse(listing.startDate.slice(0, 10)), Date.now() + 5 * 864e5)).toISOString().slice(0, 10)
const pk = it.package
const rate = pk?.slots?.length ? { optionId: '', tour: { slotId: pk.slots[0].id, tickets: Object.fromEntries((pk.tickets ?? []).slice(0, 1).map((t) => [t.id, 1])) } } : null
const [bst, bk] = await call('POST', '/bookings', buyer, { inventoryId: listing.id, quantity: 1, travelDate: day, travellers: [{ name: 'Ravi' }], customerName: 'Ravi', customerPhone: '+91 90000 00001', payDirect: false, rate })
check('a confirmed sale this month', bst === 200 && bk.status === 'Confirmed', [bst, bk])
const month = (await call('GET', '/targets', seller))[1].month
await call('PUT', '/targets', seller, { month, replace: true, items: [{ kind: 'total', refId: 0, currency: 'INR', countTarget: 1, valueTarget: 999999999 }] })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const forget = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('m4t.target.cele.')).forEach((k) => localStorage.removeItem(k)))
const wide = () => p.evaluate(() => document.documentElement.scrollWidth)

// ---- admin: set a product target on the page ----
await as(admin, '/admin/targets')
// The editor is an accordion (27 Nov 2026): rows with a target show, the others come in with "+ Add a product / account manager target".
const has = (k) => p.evaluate((k) => !!document.querySelector(`[data-target-row="${k}"]`) || [...document.querySelectorAll('[data-target-add] option')].some((o) => o.value === k), k)
check('admin Targets page: the editor with products and account managers', !!(await p.$('[data-target-editor]')) && await has('product:1') && await p.evaluate(() => !!document.querySelector('[data-target-row^="manager:"]') || [...document.querySelectorAll('[data-target-add="people"] option')].some((o) => o.value.startsWith('manager:'))))
if (!(await p.$('[data-target-row="product:1"]'))) { await p.select('[data-target-add="product"]', 'product:1'); await wait(300) }
await p.$eval('[data-target-row="product:1"] [data-target-input="value"]', (el) => el.scrollIntoView())
await p.type('[data-target-row="product:1"] [data-target-input="value"]', '5000000')
await p.type('[data-target-row="product:1"] [data-target-input="count"]', '200')
await p.click('[data-target-save]'); await wait(1500)
check('admin: saved → a Flights card with sales and bookings pace', await p.evaluate(() => [...document.querySelectorAll('[data-target-card]')].some((c) => /Flights/.test(c.textContent) && c.querySelector('[data-target-pace="value"]') && c.querySelector('[data-target-pace="count"]'))))
check('admin: the "where you should be today" marker', !!(await p.$('[data-pace-marker]')))
check('admin: the rules explained', await p.evaluate(() => /Account manager/.test(document.querySelector('[data-target-rules]')?.textContent ?? '')))
await p.screenshot({ path: `${out}/targets-admin.png`, fullPage: true })
await as(admin, '/admin?tab=pulse')
check('admin Overview → Sales pulse: the targets box', !!(await p.$('[data-target-card]')))
await as(admin, '/admin/settings')
check('All settings: Sales targets card', !!(await p.$('a[href="/admin/targets"]')))
await as(admin, '/admin/targets', 390)
check('admin Targets at 390 px: no sideways scroll', (await wide()) <= 392, await wide())

// ---- agency: the celebration once ----
await as(seller, '/app/targets'); await forget(); await p.reload({ waitUntil: 'networkidle2' }); await wait(1200)
check('agency Targets: the overall card is achieved (bookings)', !!(await p.$('[data-target-kind="total"] [data-target-pace="count"][data-target-status="achieved"]')))
check('the celebration appears for the achieved target', !!(await p.$('[data-target-celebration][data-still="0"]')) && !!(await p.$('[data-matsya]')))
await wait(2300)
await p.screenshot({ path: `${out}/targets-celebration.png` })
check('the arrow animates (not the still picture)', await p.evaluate(() => getComputedStyle(document.querySelector('.m4t-cele-arrow')).animationName !== 'none'))
check('it names the target', await p.evaluate(() => /Target achieved!/.test(document.querySelector('[data-target-celebration]').textContent) && /All my sales/.test(document.querySelector('[data-target-celebration]').textContent)))
await p.click('[data-cele-close]'); await wait(400)
check('close: gone', !(await p.$('[data-target-celebration]')))
await p.reload({ waitUntil: 'networkidle2' }); await wait(1500)
check('not again after closing (reload)', !(await p.$('[data-target-celebration]')))
await p.evaluate(() => document.querySelector('[data-cele-replay]')?.click()); await wait(500)
check('Replay brings it back', !!(await p.$('[data-target-celebration]')))
await p.keyboard.press('Escape'); await wait(300)
check('Escape closes it', !(await p.$('[data-target-celebration]')))
// Model 2 · Studio (owner, 28 Nov 2026: "replay ... show down the screen"): the card under the mouse lifts (a transform), the celebration must
// still sit in the middle of the screen, not inside the card.
await p.evaluate(() => localStorage.setItem('m4t.appearance', JSON.stringify({ ...JSON.parse(localStorage.getItem('m4t.appearance') || '{}'), model: '2' })))
await p.reload({ waitUntil: 'networkidle2' }); await wait(1500)
await p.$eval('[data-cele-replay]', (b) => b.scrollIntoView({ block: 'center' })); await wait(300)
await p.hover('[data-cele-replay]'); await wait(300); await p.click('[data-cele-replay]'); await wait(600)
const box = await p.evaluate(() => { const r = document.querySelector('.m4t-cele-card')?.getBoundingClientRect(); return r && { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight } })
check('Studio: Replay shows the celebration on screen, not down the page', !!box && box.top >= 0 && box.bottom <= box.h, box)
await p.keyboard.press('Escape'); await wait(300)
await p.evaluate(() => localStorage.setItem('m4t.appearance', JSON.stringify({ ...JSON.parse(localStorage.getItem('m4t.appearance') || '{}'), model: '1' })))
await as(seller, '/app/sales-pulse')
check('agency Sales pulse: the targets box, no second celebration', !!(await p.$('[data-target-card]')) && !(await p.$('[data-target-celebration]')))
await as(seller, '/app?tab=pulse')
check('agency Dashboard → Sales pulse: the targets box', !!(await p.$('[data-target-card]')))
await as(seller, '/app/targets', 390); await forget(); await p.reload({ waitUntil: 'networkidle2' }); await wait(1200)
check('390 px: the celebration fits', await p.evaluate(() => { const c = document.querySelector('.m4t-cele-card'); return !!c && c.getBoundingClientRect().width <= 390 }))
await p.screenshot({ path: `${out}/targets-phone.png` })
await p.click('[data-cele-close]'); await wait(300)
check('agency Targets at 390 px: no sideways scroll', (await wide()) <= 392, await wide())

// ---- less motion: the still picture ----
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
await as(seller, '/app/targets'); await forget(); await p.reload({ waitUntil: 'networkidle2' }); await wait(1000)
check('reduced motion: the still version', !!(await p.$('[data-target-celebration][data-still="1"]')))
check('reduced motion: no animation, the arrow already in the eye', await p.evaluate(() => getComputedStyle(document.querySelector('.m4t-cele-arrow')).animationName === 'none' && getComputedStyle(document.querySelector('.m4t-cele-burst')).opacity === '1'))
await p.screenshot({ path: `${out}/targets-still.png` })
await p.emulateMediaFeatures([])

// ---- read-only staff ----
await as(neha, '/app/targets')
check('read-only staff: cards, no editor', !!(await p.$('[data-target-card]')) && !(await p.$('[data-target-editor]')))

check('no page errors', errors.length === 0, errors)
// clean up
await call('PUT', '/targets', seller, { month, replace: true, items: [] })
await call('PUT', '/admin/targets', admin, { month, replace: false, items: [{ kind: 'product', refId: 1, currency: 'INR' }] })
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
