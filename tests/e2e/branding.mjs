// Logo choices (owner, 25 Nov 2026: "add this logo in settings, we will put 5 logos when we demo, they will choose the good one; add the old
// logo also"): Admin → Settings → Logo lists the new and classic logos, "Use this" changes every page, uploads up to 5, remove.
// Run on a normally started API. Usage: node tests/e2e/branding.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const admin = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@eventgaruda.com', password: 'Admin@1234' }) })).json()).token
const ag = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'coastal@eventgaruda.com', password: 'Demo@1234' }) })).json()).token
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }
check('agencies cannot change the logo', (await fetch(B + '/api/admin/brand/active', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ag }, body: JSON.stringify({ id: 'classic' }) })).status === 403)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin/settings', { waitUntil: 'networkidle2' }); await wait(800)
check('All settings has the Logo card', !!(await p.$('[data-hub-item="Logo"]')))
await p.click('[data-hub-item="Logo"]'); await wait(1000)
check('Logo page: new and classic logos, the new one in use', !!(await p.$('[data-brand-logo="mp4-orbit"]')) && !!(await p.$('[data-brand-logo="classic"]')) && /In use/.test(await p.evaluate(() => document.querySelector('[data-brand-logo="mp4-orbit"]').textContent)))
await p.screenshot({ path: `${out}/brand-page.png`, fullPage: true })
await p.click('[data-brand-logo="classic"] [data-brand-use]'); await wait(1200)
const src = () => p.evaluate(() => document.querySelector('aside img[alt="MarketPlace4Travel"]')?.getAttribute('src'))
check('"Use this" on Classic: the menu logo changes at once', (await src()) === '/logo-old.png', await src())
const page2 = await br.newPage(); await page2.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(800)
check('the public website shows the classic logo', await page2.evaluate(() => document.querySelector('header img[alt="MarketPlace4Travel"]')?.getAttribute('src')) === '/logo-old.png')
await page2.close()
// Upload a logo (the favicon as a stand-in picture), then remove it.
const input = await p.$('[data-brand-add] input[type=file]')
await input.uploadFile('client/public/favicon.png'); await p.type('[data-brand-add] input:not([type=file])', 'Test upload'); await p.click('[data-brand-add] button[type=submit]'); await wait(1500)
const ids = await p.evaluate(() => [...document.querySelectorAll('[data-brand-logo]')].map((x) => x.getAttribute('data-brand-logo')))
check('an uploaded logo is added (3 of 5)', ids.length === 3, ids)
const up = ids.find((x) => x !== 'mp4-orbit' && x !== 'classic')
const v = await (await fetch(B + `/api/admin/brand/logos/${up}`, { method: 'DELETE', headers: H })).json()
check('an uploaded logo can be removed', v.logos.length === 2, v.logos?.length)
check('the logo in use cannot be removed (built in)', (await fetch(B + '/api/admin/brand/logos/classic', { method: 'DELETE', headers: H })).status === 400)
await fetch(B + '/api/admin/brand/active', { method: 'PUT', headers: H, body: JSON.stringify({ id: 'mp4-orbit' }) })
check('back to the new logo', (await (await fetch(B + '/api/public/brand')).json()).logoUrl.startsWith('/logo.png'))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
