// Admin login = admin work only (owner, 25 Nov 2026: "admin login no need agent portal, admin does admin job only"): no "Agent portal" link,
// /app sends an admin to /admin, My Profile is inside the admin panel; a Super admin still sees agency content through "Switch to agency".
// Run on a normally started API. Usage: node tests/e2e/adminonly.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const sup = await login('prasannan@shreyastechsolutions.com', 'password@123')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, layout) => {
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t, l) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', l) }, tok, layout)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
for (const layout of ['side', 'top']) {
  await as(admin, '/admin', layout)
  if (layout === 'top') { await p.click('header button[aria-label="My account"]').catch(() => {}); await wait(400) }
  check(`${layout} menu: no "Agent portal" link`, await p.evaluate(() => ![...document.querySelectorAll('a')].some((a) => /Agent portal/.test(a.textContent) || a.getAttribute('href') === '/app')))
}
await as(admin, '/app/marketplace', 'side')
check('admin opening the agent portal is sent to the admin panel', new URL(p.url()).pathname === '/admin', p.url())
await as(admin, '/app/profile', 'side')
check('My Profile opens inside the admin panel', new URL(p.url()).pathname === '/admin/profile' && await p.evaluate(() => !!document.querySelector('aside a[href="/admin/profile"]')), p.url())
// Super admin: "Switch to agency" still opens the agency's portal (agency content, its own handshakes).
const ag = (await (await fetch(B + '/api/admin/switch/agencies', { headers: { Authorization: 'Bearer ' + sup } })).json())[0]
const sw = await (await fetch(B + `/api/admin/switch/${ag.id}`, { method: 'POST', headers: { Authorization: 'Bearer ' + sup } })).json()
await as(sw.token, '/app/marketplace', 'side')
check('Switch to agency still opens the agency portal', new URL(p.url()).pathname === '/app/marketplace', p.url())
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
