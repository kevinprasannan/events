// WhatsApp by NEXA (owner, 25 Nov 2026): Admin → Settings → WhatsApp (supplier, key, templates, agency add-on, test, log) and the agency's
// Settings → WhatsApp alerts (on / off, number, groups, MP4's number or own account, usage). Run on a normally started API.
// Usage: node tests/e2e/whatsapp.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@eventgaruda.com', 'Admin@1234'), ag = await login('coastal@eventgaruda.com')
const J = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }
const ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const put = (enabled) => fetch(B + '/api/admin/whatsapp', { method: 'PUT', headers: J, body: JSON.stringify({ enabled, provider: 'Simulated', baseUrl: '', apiKey: null, language: 'en', otpOn: true, otpTemplate: 'login_otp', otpSms: false, alertTemplate: 'mp4_alert', alertVars: 3, agenciesOn: true, plans: ALL, freePerPlan: { PremiumPlus: 100 }, pricePerMessage: 0.5 }) })
await put(true)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
await as(admin, '/admin/whatsapp')
check('admin page: supplier, templates, agency add-on', await p.evaluate(() => !!document.querySelector('[data-admin-wa]') && /Login code \(OTP\) template/i.test(document.body.innerText) && /Free \/ month/i.test(document.body.innerText)))
await p.screenshot({ path: `${out}/wa-admin.png`, fullPage: true })
await as(ag, '/app/whatsapp')
check('agency page: on / off, groups, MP4 number or own', await p.evaluate(() => !!document.querySelector('[data-wa-on]') && document.querySelectorAll('[data-wa-agency] input[type=checkbox]').length > 5 && /Marketplace4Travel's number/.test(document.body.innerText)))
await p.click('[data-wa-on]'); await p.evaluate(() => [...document.querySelectorAll('[data-wa-agency] label')].find((l) => /Bookings/.test(l.textContent))?.querySelector('input')?.click())
await p.evaluate(() => [...document.querySelectorAll('[data-wa-agency] button[type=submit]')][0]?.click()); await wait(1200)
await p.click('[data-wa-test]'); await wait(1500)
check('agency saves it and "Send me a test" sends (simulated)', await p.evaluate(() => /Sent to/.test(document.body.innerText)))
await p.screenshot({ path: `${out}/wa-agency.png`, fullPage: true })
// Since 25 Nov 2026 the setup screens open from Settings & integrations: the gear lists "All settings", which has the WhatsApp alerts card.
check('the Settings gear lists "All settings"', await p.evaluate(() => { document.querySelector('header [data-tour-section="Settings"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true }) && (await wait(400), await p.evaluate(() => [...document.querySelectorAll('[data-settings-menu] a')].some((a) => a.textContent.trim() === 'All settings'))))
await as(ag, '/app/settings')
check('Settings & integrations has the WhatsApp alerts card', !!(await p.$('[data-hub-item="WhatsApp alerts"]')))
await as(ag, '/app/whatsapp', 390)
check('phone: the page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await fetch(B + '/api/account/whatsapp', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ag }, body: JSON.stringify({ on: false, mode: 'Mp4', groups: ['booking'], alertVars: 3 }) })
await put(false)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
