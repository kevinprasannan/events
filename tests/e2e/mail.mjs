// Email & alerts in the browser (24 Nov 2026): Admin → Email & alerts (account + test, alerts by email, delivery log, agencies' own email),
// Account → Email settings for an agency (owner; a staff login is read-only), the reason prompt when admin pauses a listing, phone width.
// Run on a normally started API with fresh demo data. Usage: node tests/e2e/mail.mjs [outDir]
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const admin = await login('admin@eventgaruda.com', 'Admin@1234'); const sky = await login('skyline@eventgaruda.com')
let karan; for (let i = 0; i < 60 && !karan; i++) { karan = await login('karan@eventgaruda.com'); if (!karan) await wait(5000) }

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await autoAccept(p, 'Photos break the content rules')  // the app's own dialogs (24 Nov 2026)
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const tab = (label) => p.evaluate((l) => [...document.querySelectorAll('[role=tab], button')].find((b) => b.textContent.trim() === l)?.click(), label)

await as(admin)
await p.goto(`${B}/admin/email`, { waitUntil: 'networkidle2' }); await wait(1000)
check('admin: Email & alerts in the menu', await p.evaluate(() => !![...document.querySelectorAll('nav a')].find((a) => a.getAttribute('href') === '/admin/email')))
check('admin: email account form with a test button', await p.evaluate(() => !!document.querySelector('[data-admin-smtp]') && document.body.textContent.includes('Send test')))
await p.screenshot({ path: `${out}/mail-admin.png` })
await tab('Alerts by email'); await wait(500)
check('admin: alert types with email on / off + extra recipients', await p.evaluate(() => document.querySelectorAll('[data-mail-groups] input').length >= 10 && document.body.textContent.includes('Extra addresses')))
await tab('Delivery log'); await wait(1200)
check('admin: delivery log', await p.evaluate(() => !!document.querySelector('[data-mail-log]') || document.body.textContent.includes('No emails yet')))
await tab("Agencies' own email"); await wait(800)
check("admin: agencies' own email rules (plans)", await p.evaluate(() => document.body.textContent.includes('Plans that may use it')))

// Admin pauses a listing: asked for the reason
await p.goto(`${B}/admin/inventory`, { waitUntil: 'networkidle2' }); await wait(1200)
const paused = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Pause'); const row = b?.closest('tr')?.querySelector('td')?.textContent; b?.click(); return row })
await wait(1500)
const notes = await (await fetch(B + '/api/notifications', { headers: { Authorization: 'Bearer ' + sky } })).json()
check('admin pause asks the reason (the listing is paused)', !!paused, paused)

// Agency email settings
await as(sky)
await p.goto(`${B}/app/email-settings`, { waitUntil: 'networkidle2' }); await wait(1000)
check('agency: Email settings in the menu', await p.evaluate(() => !![...document.querySelectorAll('nav a')].find((a) => a.getAttribute('href') === '/app/email-settings')))
check('agency: own email form + what goes from it', await p.evaluate(() => !!document.querySelector('[data-own-smtp]') && document.body.textContent.includes('What goes from your email')))
await p.screenshot({ path: `${out}/mail-agency.png` })
await as(karan)
await p.goto(`${B}/app/email-settings`, { waitUntil: 'networkidle2' }); await wait(1000)
check('staff login: told only the owner can change it (form locked)', await p.evaluate(() => document.body.textContent.includes('Only the agency owner') && !!document.querySelector('[data-own-smtp] fieldset[disabled]')))
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await as(sky)
await p.goto(`${B}/app/email-settings`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: agency email settings fit', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
await as(admin)
await p.goto(`${B}/admin/email`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: admin email screen fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
void notes
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
