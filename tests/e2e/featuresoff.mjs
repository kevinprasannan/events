// Features switched off for now (14 Dec 2026: Sales pulse, Sales targets, CRM, Live Monitor, Health monitor, the world maps; later the same day admin Network,
// Plan requests, User productivity, Product requests (agency + admin), Content health, and admin "Inventory" is called Events; lib/products.ts FEATURES_OFF,
// Domain/Products.cs Features): not in the menus or All settings, no Sales pulse tab, their addresses go back to the dashboard; no plan
// choice at sign-up. Normal API with sample data. Usage: node tests/e2e/featuresoff.mjs <outDir> [base]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) })).json()).token
const agency = await login('networkapi@eventgaruda.com', 'Demo@1234'), admin = await login('admin@eventgaruda.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
const go = async (path, token) => { await p.goto(B, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'side'); if (t) localStorage.setItem('m4t.token', t) }, token); await p.goto(B + path, { waitUntil: 'networkidle2' }); await wait(1200) }
const links = () => p.$$eval('a[href]', (a) => a.map((x) => x.getAttribute('href')))
const OFF = /^\/(app\/(sales-pulse|targets|crm|product-requests|marketplace|search|suppliers|tickets|trips|upcoming|before-travel|cancellations|supplier-requests|network|join|payments|manual-booking|announcements|offers|agency-account)|admin\/(sales-pulse|targets|crm|mail-in|live-monitor|eagle|health|inventory-map|network|plan-requests|productivity|product-requests|product-health|content-health))(\/|\?|$)/

await go('/app', agency)
check('agency: no menu or dashboard link to the switched-off screens', !(await links()).some((h) => OFF.test(h)), (await links()).filter((h) => OFF.test(h)))
check('agency dashboard: no Sales pulse tab', !(await p.evaluate(() => document.body.innerText.includes('Sales pulse'))))
for (const path of ['/app/crm', '/app/sales-pulse', '/app/targets', '/app/product-requests']) { await go(path, agency); check(`agency ${path} goes back to the dashboard`, new URL(p.url()).pathname === '/app', p.url()) }
await go('/app/settings', agency)
check('agency All settings: none of them', !(await links()).some((h) => OFF.test(h)), (await links()).filter((h) => OFF.test(h)))

await go('/admin', admin)
check('admin: no menu link to the switched-off screens', !(await links()).some((h) => OFF.test(h)), (await links()).filter((h) => OFF.test(h)))
check('admin overview: no Sales pulse tab', !(await p.evaluate(() => [...document.querySelectorAll('[role=tab],button')].some((b) => b.textContent?.trim() === 'Sales pulse'))))
for (const path of ['/app/marketplace', '/app/search', '/app/network', '/app/trips', '/app/payments']) { await go(path, agency); check(`agency ${path} (handshakes off) goes back to the dashboard`, new URL(p.url()).pathname === '/app', p.url()) }
{
  // No handshakes (14 Dec 2026): no new connections, no bookings between two agencies.
  const r = await fetch(B + '/api/connections/request', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + agency }, body: JSON.stringify({ sellerId: 2, message: 'hi' }) })
  check('a handshake request is refused', r.status === 403, r.status)
}
for (const path of ['/admin/network', '/admin/plan-requests', '/admin/productivity', '/admin/product-requests', '/admin/product-health', '/admin/inventory-map', '/admin/live-monitor', '/admin/health', '/admin/sales-pulse', '/admin/targets', '/admin/crm']) { await go(path, admin); check(`admin ${path} goes back to the overview`, new URL(p.url()).pathname === '/admin', p.url()) }
await go('/admin/settings', admin)
check('admin All settings: none of them', !(await links()).some((h) => OFF.test(h)), (await links()).filter((h) => OFF.test(h)))
await p.screenshot({ path: `${out}/featuresoff-admin.png` })

await go('/admin', admin)
check('admin menu: Events (not Inventory)', await p.evaluate(() => { const a = document.querySelector('a[href="/admin/inventory"]'); return !!a && a.textContent.includes('Events') && !a.textContent.includes('Inventory') }))

await p.evaluate(() => localStorage.clear()); await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await wait(1500)
check('home page: no world map', !(await p.$('.leaflet-container')) && !(await p.$('[data-map-daynight]')) && !(await p.$('.gm-style')))

await p.evaluate(() => localStorage.clear()); await p.goto(B + '/become-an-agent', { waitUntil: 'networkidle2' }); await wait(1000)
await p.click('[data-interest-more]').catch(() => {}); await wait(300)
check('sign-up: no plan choice', (await p.$$('[data-interest-plan]')).length === 0 && !(await p.evaluate(() => document.body.innerText.includes('Plan you are interested in'))))
check('no page errors', errs.length === 0, errs)
await br.close()
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL OK')
