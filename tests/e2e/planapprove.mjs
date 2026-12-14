// Admin approves a plan request in the browser (Globe Event Tickets Basic → Premium from the sample activity). Usage: node tests/e2e/planapprove.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []; const posts = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
p.on('response', (r) => { if (r.request().method() === 'POST' && r.url().includes('plan-requests')) posts.push(`${r.status()} ${r.url()}`) })
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin/plan-requests', { waitUntil: 'networkidle2' }); await wait(1200)
const row = await p.evaluate(() => [...document.querySelectorAll('tbody tr')].map((r) => r.textContent).find((t) => t.includes('Globe')))
check('Globe Event Tickets request is listed', !!row, row)
await p.evaluate(() => { const tr = [...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Globe')); [...tr.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Approve').click() })
await wait(800)
check('the approve window opens', await p.evaluate(() => !!document.querySelector('[role=dialog]')))
await p.screenshot({ path: `${out}/plan-approve-modal.png` })
await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button[type=submit]')][0]?.click())
await wait(2000)
check('approve sends the request to the server', posts.length > 0, posts)
const err = await p.evaluate(() => document.querySelector('[role=dialog]')?.textContent ?? null)
check('window closes (approved)', err === null, err)
await p.screenshot({ path: `${out}/plan-approve-after.png` })
console.log('posts', posts, 'errors', errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
