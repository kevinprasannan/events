// Phone boxes add the country code (owner, 24 Nov 2026: "phone no code not there ... where even default agency country code .. if no idea
// take IN"): profile, staff logins, customers, sign-up (by the chosen market), admin team, contact form; logins by mobile keep working with
// or without the code (also UAE "050 …"). Run on a normally started API with fresh demo data. Usage: node tests/e2e/phonecode.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const loginRaw = async (i, p = 'Demo@1234') => fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })
const login = async (i, p) => (await (await loginRaw(i, p)).json()).token
const call = async (t, m, path, body) => { const r = await fetch(B + '/api' + path, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined }); return [r.status, await r.json().catch(() => null)] }

const globe = await login('globe@eventgaruda.com'); const desert = await login('desert@eventgaruda.com')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const type = async (sel, text) => { await p.click(sel, { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.type(sel, text); await p.evaluate(() => document.activeElement.blur()); await wait(200) }
const val = (sel) => p.$eval(sel, (e) => e.value)

// Profile: the saved number shows with +91; a local number typed gets +91; saving keeps the login working
await as(globe)
await p.goto(`${B}/app/profile`, { waitUntil: 'networkidle2' }); await wait(1200)
const sel = 'input[data-phone]'
const shown = await val(sel)
check('profile: the saved mobile shows with +91', shown.startsWith('+91 '), shown)
await type(sel, '9845012345')
check('profile: a local number gets +91 on leaving the box', (await val(sel)) === '+91 98450 12345', await val(sel))
await p.screenshot({ path: `${out}/phone-profile.png` })
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Save/.test(b.textContent.trim()) && b.closest('form')?.querySelector('input[data-phone]')).click()); await wait(1200)
for (const id of ['9845012345', '+91 98450 12345', '09845012345'])
  check(`login by mobile "${id}"`, (await loginRaw(id)).status === 200)

// UAE agency: +971 and "050 …" logins
await as(desert)
await p.goto(`${B}/app/profile`, { waitUntil: 'networkidle2' }); await wait(1200)
await type(sel, '050 765 4321')
check('UAE profile: a local number gets +971', (await val(sel)) === '+971 50 765 4321', await val(sel))
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Save/.test(b.textContent.trim()) && b.closest('form')?.querySelector('input[data-phone]')).click()); await wait(1200)
for (const id of ['0507654321', '+971 50 765 4321', '971507654321'])
  check(`UAE login by mobile "${id}"`, (await loginRaw(id)).status === 200)

// Staff login form and customers
await as(globe)
await p.goto(`${B}/app/staff`, { waitUntil: 'networkidle2' }); await wait(1000)
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Add (a )?staff/i.test(b.textContent)).click()); await wait(600)
await type('[role="dialog"] input[data-phone]', '98450 22222')
check('staff login: +91 added', (await val('[role="dialog"] input[data-phone]')) === '+91 98450 22222', await val('[role="dialog"] input[data-phone]'))
await p.keyboard.press('Escape'); await wait(300)
await p.goto(`${B}/app/customers`, { waitUntil: 'networkidle2' }); await wait(1000)
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Add customer|New customer/i.test(b.textContent)).click()); await wait(600)
await type('input[data-phone]', '9845033333')
check('customers: +91 added', (await val('input[data-phone]')) === '+91 98450 33333', await val('input[data-phone]'))

// Public: sign-up follows the chosen market (India default), contact form defaults to India
await p.evaluate(() => localStorage.removeItem('m4t.token'))
await p.goto(`${B}/become-an-agent`, { waitUntil: 'networkidle2' }); await wait(800)
await type('input[data-phone]', '9845044444')
check('sign-up: India by default, +91', (await val('input[data-phone]')) === '+91 98450 44444', await val('input[data-phone]'))
const ae = await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'AE')); if (!s) return false; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'AE'); s.dispatchEvent(new Event('change', { bubbles: true })); return true })
if (ae) { await wait(300); await type('input[data-phone]', '0501112222'); check('sign-up: UAE market gives +971', (await val('input[data-phone]')) === '+971 50 111 2222', await val('input[data-phone]')) }
await p.goto(`${B}/contact`, { waitUntil: 'networkidle2' }); await wait(800)
if (await p.$('input[data-phone]')) { await type('input[data-phone]', '9845055555'); check('contact form: +91', (await val('input[data-phone]')) === '+91 98450 55555', await val('input[data-phone]')) }

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
