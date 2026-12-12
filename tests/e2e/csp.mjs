// Content-Security-Policy (VAPT / PCI DSS 6.4.3, 25 Nov 2026): with the policy on, the main pages work and nothing is blocked
// (scripts, styles, fonts, map tiles, payment window). Run on an API started with Security__Csp=true (on by default outside Development).
// Usage: node tests/e2e/csp.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token

const head = await fetch(B + '/')
const csp = head.headers.get('content-security-policy') ?? ''
check('the policy is sent on pages', /script-src 'self'/.test(csp) && /object-src 'none'/.test(csp) && /frame-ancestors 'self'/.test(csp), csp.slice(0, 120))
check('no inline or eval scripts allowed', !/script-src[^;]*'unsafe-(inline|eval)'/.test(csp), csp)
check('Permissions-Policy is sent', !!head.headers.get('permissions-policy'), head.headers.get('permissions-policy'))
check('no "Server: Kestrel"', !/kestrel/i.test(head.headers.get('server') ?? ''), head.headers.get('server'))
const up = await fetch(B + '/uploads/x.png')
check('uploads keep their own sandbox policy', /sandbox/.test(up.headers.get('content-security-policy') ?? ''), up.headers.get('content-security-policy'))

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage()
const blocked = []; const errors = []
p.on('console', (m) => { const t = m.text(); if (/Content Security Policy|Refused to/i.test(t)) blocked.push(`${p.url()} :: ${t.slice(0, 220)}`) })
p.on('pageerror', (e) => errors.push(`${p.url()} :: ${e.message}`))
await p.setViewport({ width: 1366, height: 900 })
const visit = async (url, ms = 1500) => { await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(ms) }
for (const u of ['/', '/about', '/contact', '/become-an-agent', '/search', '/flights', '/p/wanderlust']) await visit(u)
const agent = await login('test.premiumplusapi@test.m4t')
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.appearance', JSON.stringify({ font: 'poppins' })) }, agent)
const inv = await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + agent } })).json()
const holiday = inv.find((i) => i.category === 'Holidays' && i.title.startsWith('ALL'))
for (const u of ['/app', '/app/marketplace', '/app/search', '/app/crm', '/app/sales', '/app/appearance', `/app/marketplace/${holiday?.id}`, '/app/tours']) await visit(u, 2000)
check('the chosen Google font loads', await p.evaluate(() => document.fonts.check('16px Poppins')))
await p.screenshot({ path: `${out}/csp-listing.png` })
// the welcome tour (Driver.js) runs under the policy
await p.goto(B + '/app/tours', { waitUntil: 'networkidle2' }); await wait(800)
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /Start|Take|Show/.test(b.textContent))?.click()); await wait(1200)
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
await p.evaluate((t) => localStorage.setItem('m4t.token', t), admin)
for (const u of ['/admin', '/admin/inventory-map', '/admin/network', '/admin/website', '/admin/mail-in']) await visit(u, 2000)
check('nothing blocked by the policy on any page', blocked.length === 0, blocked.slice(0, 6))
check('no page errors', errors.length === 0, errors.slice(0, 4))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
