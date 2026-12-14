// Sign-up interest (30 Nov 2026): the sign-up form's interest questions (buy / sell / both, extras, trial note), the admin Sign-up interest page,
// 390 px. Normal API with sample data. Usage: node tests/e2e/interest.mjs <outDir>
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const admin = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/become-an-agent', { waitUntil: 'networkidle2' }); await wait(1200)
check('sign-up: interest questions, no buy / sell question', !!(await p.$('[data-signup-interest]')) && (await p.$$('[data-interest-wants]')).length === 0)
await p.click('[data-interest-more]'); await wait(300)
check('…plans and needs (no product choice while only Events is on)', (await p.$$('[data-interest-product]')).length === 0 && (await p.$$('[data-interest-plan]')).length === 6 && (await p.$$('[data-interest-need]')).length > 3)
await p.click('[data-interest-plan=Premium]'); await wait(200)
check('…free trial note for a trial plan', !!(await p.$('[data-interest-trial]')))
await (await p.$('[data-signup-interest]')).screenshot({ path: `${out}/interest-signup.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await wait(500)
check('sign-up fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
await p.setViewport({ width: 1440, height: 900 })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin/signup-interest', { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: Sign-up interest page with tiles and rows', !!(await p.$('[data-admin-interest]')) && (await p.$$('[data-interest-tile]')).length === 5)
await p.click('[data-interest-settings-open]'); await wait(300)
check('admin: settings (trial days)', !!(await p.$('[data-interest-trial-days]')))
await p.screenshot({ path: `${out}/interest-admin.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await wait(500)
check('admin page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
