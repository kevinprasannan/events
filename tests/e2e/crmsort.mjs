// CRM email sorting screens (28 Nov 2026): Urgent folder, type filter, priority / type badges on rows, the sorting bar on a lead with "Change".
// Run after tests/api/crmsortcheck.py (it leaves sorted email leads on Coastal). Usage: node tests/e2e/crmsort.mjs [outDir]  (normal API)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'coastal@eventgaruda.com', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.crm.view', 'inbox') }, tok)
await p.goto(B + '/app/crm', { waitUntil: 'networkidle2' }); await wait(1800)
check('Urgent folder with a red count', !!(await p.$('[data-folder="urgent"]')))
await p.click('[data-folder="urgent"]'); await wait(1500)
const first = await p.$eval('[data-inbox-lead]', (e) => e.querySelector('[data-priority]')?.getAttribute('data-priority'))
check('Urgent: Critical first, with its badge', first === '4', first)
check('type chips on the rows', (await p.$$('[data-inbox-lead] [data-intent]')).length > 0)
await p.click('[data-inbox-lead]'); await wait(1800)
check('the lead shows the sorting bar with why', !!(await p.$('[data-reading-pane] [data-triage-bar] [data-triage-reason]')))
await p.screenshot({ path: `${out}/crmsort-urgent.png` })
await p.click('[data-reading-pane] [data-triage-edit]'); await wait(400)
check('"Change" opens type + priority', !!(await p.$('[data-reading-pane] [data-triage-form]')))
await p.click('[data-folder="all"]'); await wait(1200)
await p.click('[data-intent-pick="Cancellation"]'); await wait(1500)
const intents = await p.$$eval('[data-inbox-lead] [data-intent]', (els) => els.map((e) => e.getAttribute('data-intent')))
check('type filter: only cancellations', intents.length > 0 && intents.every((x) => x === 'Cancellation'), intents)
await p.screenshot({ path: `${out}/crmsort-filter.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.reload({ waitUntil: 'networkidle2' }); await wait(1500)
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
