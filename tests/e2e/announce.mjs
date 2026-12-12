// Deal announcements (29 Nov 2026): seller page (form, preview of who + cost, send, sent list), Announce on My Inventory, the buyer's
// "Deals from your suppliers" feed on Dashboard + Marketplace with mute, admin page; phone width. Normal API with sample data.
// Usage: node tests/e2e/announce.mjs <outDir>   (BASE=http://127.0.0.1:5086 for another copy)
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, path, t, body) => { const r = await fetch(B + '/api' + path, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined }); const x = await r.text(); return x ? JSON.parse(x) : null }
const login = async (i, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: i, password: pw })).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const seller = await login('test.premiumplusapi@test.m4t')
const buyer = await login('test.basic@test.m4t')
const sellerId = (await call('GET', '/auth/me', seller)).id
await call('PUT', '/deal-feed/mute', buyer, { all: false, sellers: [] })
await call('POST', `/admin/deals/accounts/${sellerId}/adjust`, admin, { amount: 200, note: 'e2e' })
const mine = await call('GET', '/announcements', seller)
const today = new Date().toISOString().slice(0, 10)
const used = new Set(mine.items.filter((x) => x.createdAt.slice(0, 10) === today).map((x) => x.inventoryId))
const listing = (await call('GET', '/inventory?status=Active', seller)).find((i) => i.visibility === 'Marketplace' && !i.resale && !used.has(i.id))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message)); autoAccept(p)
await p.setViewport({ width: 1440, height: 900 })
const as = async (t, url) => { await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500) }
await as(seller, '/app/inventory')
const btn = await p.$(`[data-announce-open="${listing.id}"]`)
check('My Inventory: Announce button on an active shared listing', !!btn)
if (btn) { await p.evaluate((el) => el.closest('details')?.setAttribute('open', ''), btn); await wait(200); await btn.click(); await wait(1500) }
check('opens the announcement form with the listing picked', p.url().includes(`listing=${listing.id}`) && await p.$eval('[data-announce-listing]', (s) => s.value) === String(listing.id))
check('three levels shown', (await p.$$('[data-announce-level]')).length === 3)
await p.click('[data-announce-level="handshake"] input'); await wait(1200)
const count = await p.$eval('[data-announce-count]', (x) => Number(x.textContent)).catch(() => -1)
check('preview: who gets it + total', count >= 1 && !!(await p.$('[data-announce-total]')), count)
await p.type('[data-announce-msg]', 'E2E deal: 5 seats at a special fare this week only.')
await wait(500)
await p.screenshot({ path: `${out}/announce-form.png` })
await p.click('[data-announce-send]'); await wait(2000)
check('sent: shows in the Sent list', await p.evaluate(() => /E2E deal/.test(document.querySelector('[data-announce-list]')?.textContent ?? '')))
await as(buyer, '/app')
check('buyer Dashboard: Deals from your suppliers', await p.evaluate(() => /E2E deal/.test(document.querySelector('[data-deal-feed]')?.textContent ?? '')))
await p.screenshot({ path: `${out}/announce-feed.png` })
await as(buyer, '/app/marketplace')
check('buyer Marketplace: feed on top', !!(await p.$('[data-deal-feed]')))
await p.click(`[data-deal-mute="${sellerId}"]`); await wait(1500)
check('mute this supplier: its deals leave the feed', await p.evaluate(() => !/E2E deal/.test(document.querySelector('[data-deal-feed]')?.textContent ?? '')))
await call('PUT', '/deal-feed/mute', buyer, { all: false, sellers: [] })
await as(admin, '/admin/announcements')
check('admin page: settings + the announcement', !!(await p.$('[data-ann-enabled]')) && await p.evaluate(() => /E2E deal/.test(document.body.textContent)))
await p.screenshot({ path: `${out}/announce-admin.png` })
await as(admin, '/admin/settings')
check('All settings card', await p.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/admin/announcements')))
await p.setViewport({ width: 390, height: 844, isMobile: true })
for (const [t, u] of [[seller, '/app/announcements'], [buyer, '/app']]) {
  await as(t, u)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`390 px fits: ${u}`, w <= 392, w)
}
await p.screenshot({ path: `${out}/announce-phone.png` })
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
