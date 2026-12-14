// Settings & integrations (owner, 25 Nov 2026, from the manager: "too many integrations ... can't go here and there, especially on admin";
// chose to move the setup screens out of the menu) + no SMS anywhere ("SMS no need"). Admin and agency: one page with every setup screen in
// groups, search, On / Off / Not set up; the menu is shorter; "All settings" stays marked on a page it opens; "Find a page" finds moved pages.
// Run on a normally started API. Usage: node tests/e2e/settingshub.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@eventgaruda.com', 'Admin@1234'), ag = await login('coastal@eventgaruda.com')
const get = async (tok, p) => { const r = await fetch(B + '/api' + p, { headers: { Authorization: 'Bearer ' + tok } }); return [r.status, r.status === 200 ? await r.json() : null] }

let [st, hub] = await get(admin, '/admin/settings-hub')
check('admin status API: WhatsApp, email, AI, keys, fees, trust ...', st === 200 && ['whatsapp', 'email', 'ai', 'keys', 'fees', 'trust', 'l2b', 'security'].every((k) => hub[k]?.state), hub)
check('agencies cannot read the admin status', (await get(ag, '/admin/settings-hub'))[0] === 403)
;[st, hub] = await get(ag, '/account/settings-hub')
check('agency status API: WhatsApp, email, enquiries, staff', st === 200 && ['whatsapp', 'email', 'mail-in', 'staff'].every((k) => hub[k]?.state), hub)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, layout = 'side', w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t, l) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', l); localStorage.removeItem('m4t.nav.mini') }, tok, layout)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
const sideLinks = () => p.evaluate(() => [...document.querySelectorAll('aside nav a')].map((a) => a.getAttribute('href')))

await as(admin, '/admin/settings')
const groups = await p.evaluate(() => [...document.querySelectorAll('[data-hub-group]')].map((g) => g.getAttribute('data-hub-group')))
check('admin page: 7 groups', groups.length === 7, groups)
check('admin page: cards with states', await p.evaluate(() => document.querySelectorAll('[data-hub-item]').length >= 30 && document.querySelectorAll('[data-hub-state]').length >= 10))
await p.screenshot({ path: `${out}/hub-admin.png`, fullPage: true })
const links = await sideLinks()
check('admin menu is shorter (setup screens moved out)', links.length <= 30 && !links.includes('/admin/whatsapp') && !links.includes('/admin/keys') && !links.includes('/admin/ai') && links.includes('/admin/settings'), links.length)
await p.type('[data-hub-find]', 'razorpay'); await wait(300)
check('search finds "razorpay" → Keys & gateways, Seller gateways', await p.evaluate(() => { const t = [...document.querySelectorAll('[data-hub-item]')].map((a) => a.getAttribute('data-hub-item')); return t.includes('Keys & gateways') && t.includes('Seller gateways') && t.length <= 4 }))
await p.click('[data-hub-item="Keys & gateways"]'); await wait(900)
check('a card opens its screen', p.url().endsWith('/admin/keys'))
check('"All settings" stays marked on a page it opens', await p.evaluate(() => !!document.querySelector('aside a[href="/admin/settings"].bg-brand')))
await p.type('aside input', 'whatsapp'); await wait(300)
check('"Find a page" in the menu finds moved pages', await p.evaluate(() => [...document.querySelectorAll('aside nav a')].some((a) => a.getAttribute('href') === '/admin/whatsapp')))
check('WhatsApp screen: no "Also by SMS"', await (async () => { await p.goto(B + '/admin/whatsapp', { waitUntil: 'networkidle2' }); await wait(800); return p.evaluate(() => !/Also by SMS/.test(document.body.innerText)) })())
check('Alert rules: no SMS column', await (async () => { await p.goto(B + '/admin/alerts', { waitUntil: 'networkidle2' }); await wait(800); return p.evaluate(() => !/\bSMS\b/.test(document.body.innerText)) })())

await as(admin, '/admin', 'top')
await p.click('header [data-tour-section="Settings"]'); await wait(400)
check('top bar: the gear lists "All settings"', await p.evaluate(() => [...document.querySelectorAll('[data-settings-menu] a')].some((a) => a.textContent.trim() === 'All settings')))
await p.click('[data-settings-menu] a[href="/admin/settings"]'); await wait(800)
check('gear → All settings opens the page', p.url().endsWith('/admin/settings'))

await as(ag, '/app/settings')
check('agency page: groups and WhatsApp / email / staff cards', await p.evaluate(() => document.querySelectorAll('[data-hub-group]').length >= 5 && ['WhatsApp alerts', 'Email settings', 'Staff logins', 'Receive payments'].every((t) => document.querySelector(`[data-hub-item="${t}"]`))))
await p.screenshot({ path: `${out}/hub-agency.png`, fullPage: true })
const al = await sideLinks()
check('agency menu: setup screens moved out', !al.includes('/app/whatsapp') && !al.includes('/app/email-settings') && !al.includes('/app/staff') && al.includes('/app/settings'), al)
await p.click('[data-hub-item="Email enquiries"]'); await wait(1200)
check('Email enquiries card opens the CRM with the enquiry window', p.url().includes('/app/crm') && await p.evaluate(() => !!document.querySelector('[data-mailin-agency], [data-mailin-why]')))
await as(ag, '/app/settings', 'side', 390)
check('phone: the page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
