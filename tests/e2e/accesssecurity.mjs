// Access & IP security + Super admin only (owner, 26 Nov 2026: "server and load need special access, only a super admin"): the Super
// admin sees Health monitor and Access & IP security in the menu and opens them; a Finance admin sees neither and is refused by the API.
// Run on a normally started API. Usage: node tests/e2e/accesssecurity.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const sup = await login('admin@marketplace4travel.com', 'Admin@1234')
const email = `finance.${Date.now()}@mp4.test`
await fetch(B + '/api/admin/team', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sup }, body: JSON.stringify({ firstName: 'Fin', lastName: 'Test', email, phone: '9' + String(Date.now()).slice(-9), password: 'Finance@1234', role: 'Finance' }) })
const fin = await login(email, 'Finance@1234')
for (const p of ['/api/admin/health', '/api/admin/cluster', '/api/admin/access-security'])
  check(`Finance admin refused: ${p}`, (await fetch(B + p, { headers: { Authorization: 'Bearer ' + fin } })).status === 403)
check('Super admin allowed: /api/admin/access-security', (await fetch(B + '/api/admin/access-security', { headers: { Authorization: 'Bearer ' + sup } })).status === 200)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500)
}
const menu = () => p.evaluate(() => [...document.querySelectorAll('aside a')].map((a) => a.getAttribute('href')))
await as(sup, '/admin/access-security')
let m = await menu()
check('Super admin menu: Health monitor and Access & IP security', m.includes('/admin/health') && m.includes('/admin/access-security'), m)
check('page: overall state, tabs, suspicious list', !!(await p.$('[data-sec-overall]')) && !!(await p.$('[data-sec-suspicious]')))
await p.screenshot({ path: `${out}/access-security.png`, fullPage: true })
for (const t of ['By country', 'Logins', 'Blocks', 'Settings']) { await p.evaluate((l) => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.trim().startsWith(l))?.click(), t); await wait(400) }
check('all tabs open (countries, logins, blocks, settings)', !!(await p.$('[data-sec-settings]')))
await as(fin, '/admin')
m = await menu()
check('Finance admin menu: no Health monitor, no Access & IP security', !m.includes('/admin/health') && !m.includes('/admin/access-security'), m)
await as(fin, '/admin/settings')
check('Finance admin: All settings has no Servers / Health / Access cards', await p.evaluate(() => !document.querySelector('[data-hub-item="Servers & load"]') && !document.querySelector('[data-hub-item="Access & IP security"]')))
await as(sup, '/admin/access-security', 390)
check('phone: fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
