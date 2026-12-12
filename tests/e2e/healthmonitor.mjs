// Health monitor (owner, 25 Nov 2026: "need health monitor, server and service performance") and the "Product health" → "Content health"
// rename. Admin → Overview → Health monitor: server tiles, services, charts, endpoints, alert limits. Run on a normally started API.
// Usage: node tests/e2e/healthmonitor.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), ag = await login('coastal@demo.m4t', 'Demo@1234')
// Some traffic so the endpoint tables fill.
for (let i = 0; i < 5; i++) await fetch(B + '/api/marketplace', { headers: { Authorization: 'Bearer ' + ag } })
const r = await fetch(B + '/api/admin/health', { headers: { Authorization: 'Bearer ' + admin } }); const v = await r.json()
check('API: tiles (CPU, memory, disk, requests, speed, errors, database, uptime)', r.status === 200 && ['cpu', 'memory', 'disk', 'requests', 'speed', 'errors', 'db', 'uptime'].every((k) => v.tiles.some((t) => t.key === k)), v.tiles?.map((t) => t.key))
check('API: services (email, WhatsApp, AI, gateway, payments, maps, jobs)', v.services?.length >= 7, v.services?.map((s) => s.name))
check('API: requests are timed per endpoint (route pattern, not ids)', v.busiest?.some((e) => e.endpoint.includes('/api/marketplace')), v.busiest?.map((e) => e.endpoint))
check('API: database answers', v.tiles.find((t) => t.key === 'db')?.state !== 'bad', v.tiles.find((t) => t.key === 'db'))
check('agencies cannot open it', (await fetch(B + '/api/admin/health', { headers: { Authorization: 'Bearer ' + ag } })).status === 403)
const lim = { ...v.limits, cpuPercent: 90 }
check('alert limits can be saved', (await fetch(B + '/api/admin/health/limits', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify(lim) })).status === 200)
await fetch(B + '/api/admin/health/limits', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify(v.limits) })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin', { waitUntil: 'networkidle2' }); await wait(800)
check('menu: Health monitor under Overview, "Content health" (was Product health)', await p.evaluate(() => { const a = [...document.querySelectorAll('aside a')]; return a.some((x) => x.getAttribute('href') === '/admin/health' && /Health monitor/.test(x.textContent)) && a.some((x) => /Content health/.test(x.textContent)) && !a.some((x) => /Product health/.test(x.textContent)) }))
await p.goto(B + '/admin/health', { waitUntil: 'networkidle2' }); await wait(1500)
check('page: overall state, 8 tiles, services, charts, endpoint tables, limits', await p.evaluate(() => !!document.querySelector('[data-health-overall]') && document.querySelectorAll('[data-health-tile]').length === 8 && !!document.querySelector('[data-health-services]') && !!document.querySelector('[data-health-charts]') && !!document.querySelector('[data-health-limits]')))
check('buttons to Servers & load and All settings', !!(await p.$('[data-health-link="servers"][href="/admin/servers"]')) && !!(await p.$('[data-health-link="settings"][href="/admin/settings"]')))
await p.screenshot({ path: `${out}/health-monitor.png`, fullPage: true })
await p.goto(B + '/admin/content-health', { waitUntil: 'networkidle2' }); await wait(800)
check('/admin/content-health opens "Content health"', await p.evaluate(() => /Content health/.test(document.querySelector('h1')?.textContent ?? '')))
await p.setViewport({ width: 390, height: 800, isMobile: true }); await p.goto(B + '/admin/health', { waitUntil: 'networkidle2' }); await wait(1000)
check('phone: fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
