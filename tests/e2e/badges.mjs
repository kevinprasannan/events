// Premium customer badges (29 Nov 2026): admin settings page + VIP mark, badges on Admin → Agents, admin bookings, the agency's Sales / My
// Trips, the search supplier tag; 390 px. Normal API with sample data. Usage: node tests/e2e/badges.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return x ? JSON.parse(x) : null }
const login = async (i, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: i, password: pw })).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const seller = await login('test.premiumplusapi@test.m4t')
const buyer = await login('test.basic@test.m4t')
const buyerId = (await call('GET', '/auth/me', buyer)).id
await call('PUT', `/admin/badges/vip/${buyerId}`, admin, { vip: false })
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message)); autoAccept(p, 'Biggest group buyer (e2e)')
await p.setViewport({ width: 1440, height: 900 })
const as = async (t, url) => { await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500) }

await as(admin, '/admin/badges')
check('admin page: settings + counts', !!(await p.$('[data-badge-set="enabled"]')) && !!(await p.$('[data-badge-count="any"]')))
await p.type('[data-vip-find]', 'Test Agency - Basic'); await wait(1500)
const vb = await p.$(`[data-vip-button="${buyerId}"]`)
check('find an agency → Mark VIP button', !!vb)
if (vb) { await vb.click(); await wait(1800) }
check('marked VIP: in the VIP list with the reason', await p.evaluate(() => /Test Agency - Basic/.test(document.querySelector('[data-vip-list]')?.textContent ?? '')))
await p.screenshot({ path: `${out}/badges-admin.png`, fullPage: true })

await as(admin, '/admin/agents?q=Test%20Agency')
check('Admin → Agents: VIP + plan badges next to names', await p.evaluate(() => [...document.querySelectorAll('[data-premium-badge]')].some((x) => x.getAttribute('data-premium-badge').includes('vip'))
  && [...document.querySelectorAll('[data-premium-badge]')].some((x) => x.getAttribute('data-premium-badge').includes('plan'))))
check('Admin → Agents: VIP button', !!(await p.$('[data-vip-button]')))
await p.screenshot({ path: `${out}/badges-agents.png` })

await as(seller, '/app/sales?tab=all')
check('seller Sales: buyer shows its VIP badge', await p.evaluate(() => [...document.querySelectorAll('[data-premium-badge]')].some((x) => x.getAttribute('data-premium-badge').includes('vip'))))
await p.screenshot({ path: `${out}/badges-sales.png` })
await as(buyer, '/app/trips?tab=all')
check('buyer My Trips: supplier shows its plan badge', await p.evaluate(() => [...document.querySelectorAll('[data-premium-badge]')].some((x) => x.getAttribute('data-premium-badge').includes('plan'))))
await as(seller, '/app/network?tab=buyers')
check('handshakes list shows the badge', !!(await p.$('[data-premium-badge]')))

await p.setViewport({ width: 390, height: 844, isMobile: true })
for (const [t, u] of [[admin, '/admin/badges'], [seller, '/app/sales?tab=all']]) {
  await as(t, u)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`390 px fits: ${u}`, w <= 392, w)
}
await p.screenshot({ path: `${out}/badges-phone.png` })
await call('PUT', `/admin/badges/vip/${buyerId}`, admin, { vip: false })
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
