// Admin → Live Monitor (renamed from "Eagle view", 23 Nov 2026): menu name, page title, phone tab, old address redirects.
// Usage: node tests/e2e/livemonitor.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const t = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
await p.goto(B + '/admin', { waitUntil: 'networkidle2' }); await wait(800)
check('menu says Live Monitor, not Eagle', await p.evaluate(() => { const t = document.querySelector('aside, nav')?.textContent ?? document.body.textContent; return document.body.textContent.includes('Live Monitor') && !document.body.textContent.includes('Eagle') }))
await p.goto(B + '/admin/live-monitor', { waitUntil: 'networkidle2' }); await wait(1200)
check('page title Live Monitor', (await p.$eval('main h1', (h) => h.textContent)).includes('Live Monitor'))
await p.screenshot({ path: `${out}/live-monitor.png` })
await p.goto(B + '/admin/eagle', { waitUntil: 'networkidle2' }); await wait(800)
check('old /admin/eagle opens Live Monitor', p.url().endsWith('/admin/live-monitor'), p.url())
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(B + '/admin', { waitUntil: 'networkidle2' }); await wait(800)
check('phone tab says Live', await p.evaluate(() => [...document.querySelectorAll('a[href="/admin/live-monitor"]')].some((a) => a.textContent.trim() === 'Live')))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
