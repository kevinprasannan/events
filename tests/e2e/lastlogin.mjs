// Last login line (30 Nov 2026): after a login the first page shows "Last login: … · N failed login attempts since · Not you? Change your
// password"; once seen it doesn't come back for that login; admins too; 390 px. Normal API with sample data.
// Usage: node tests/e2e/lastlogin.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw = 'Demo@1234') => { const r = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) }); return (await r.json()).token }
await login('buyer@eventgaruda.com')
await login('buyer@eventgaruda.com', 'Wrong@1234')
const tok = await login('buyer@eventgaruda.com')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((x) => localStorage.setItem('m4t.token', x), tok)
await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(1500)
const kind = await p.$eval('[data-last-login]', (x) => x.getAttribute('data-last-login')).catch(() => null)
check('after login: last login line with the failed attempt', kind === 'warn', kind)
check('says when, failed attempts and "Not you?"', await p.evaluate(() => { const t = document.querySelector('[data-last-login]')?.textContent ?? ''; return /Last login:/.test(t) && /1 failed login attempt since/.test(t) && /Not you\? Change your password/.test(t) }))
await p.screenshot({ path: `${out}/lastlogin.png` })
await p.goto(B + '/app/trips', { waitUntil: 'networkidle2' }); await wait(1200)
check('shown once per login', !(await p.$('[data-last-login]')))
const adm = await login('admin@eventgaruda.com', 'Admin@1234')
const adm2 = await login('admin@eventgaruda.com', 'Admin@1234')
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.evaluate((x) => localStorage.setItem('m4t.token', x), adm2)
await p.goto(B + '/admin', { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: last login line', (await p.$eval('[data-last-login]', (x) => x.getAttribute('data-last-login')).catch(() => null)) === 'ok')
const w = await p.evaluate(() => document.documentElement.scrollWidth)
check('390 px fits', w <= 392, w)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
