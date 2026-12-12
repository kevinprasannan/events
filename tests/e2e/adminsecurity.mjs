// Admin login security in the browser (VAPT, 25 Nov 2026): with two-step login on, the login window asks for the code after the password;
// Admin Team shows "Login security"; an admin idle for 30 minutes is logged out. Uses the second Super admin (prasannan@…) so the code
// limit of the main admin account is not touched. Run on a normally started API (Development: master code 123456).
// Usage: node tests/e2e/adminsecurity.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ID = 'prasannan@shreyastechsolutions.com', PW = 'password@123'
const post = async (path, body, tok) => (await fetch(B + '/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(body ?? {}) })).json()
const tok = (await post('/auth/login', { identifier: ID, password: PW })).token
await post('/admin/security/2fa/code', {}, tok)
const on = await post('/admin/security/2fa', { enable: true, code: '123456' }, tok)
check('two-step login switched on (with a code)', on.twoFactor === true, on)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/', { waitUntil: 'networkidle2' })
await p.evaluate(() => [...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === 'Login / Partner Signup')?.click()); await wait(800)
await p.type('input[autocomplete="username"]', ID); await p.type('input[type="password"]', PW)
await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button[type=submit]')][0]?.click()); await wait(1500)
check('after the password the window asks for the code', await p.evaluate(() => !!document.querySelector('[data-two-step]') && /sent a login code/.test(document.querySelector('[data-two-step]').textContent)))
await p.screenshot({ path: `${out}/admin-2fa-code.png` })
await p.type('[data-two-step] input', '123456')
await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button[type=submit]')][0]?.click()); await wait(2500)
check('the code logs the admin in', /\/admin/.test(p.url()), p.url())
await p.goto(B + '/admin/team', { waitUntil: 'networkidle2' }); await wait(1200)
check('Admin Team shows Login security: two-step On, 2-hour sessions, 30-minute idle', await p.evaluate(() => { const t = document.querySelector('[data-login-security]')?.textContent ?? ''; return /On/.test(t) && /2 hours/.test(t) && /30 minutes/.test(t) }))
await p.screenshot({ path: `${out}/admin-login-security.png` })
// idle: pretend the last activity was 31 minutes ago; the check runs every 30 s
await p.evaluate(() => localStorage.setItem('m4t.lastActive', String(Date.now() - 31 * 60_000)))
await wait(33_000)
const after = await p.evaluate(() => ({ url: location.pathname, token: localStorage.getItem('m4t.token'), text: document.body.innerText }))
check('idle 30 minutes: logged out with a notice', !after.token && /logged out after 30 minutes/i.test(after.text), { url: after.url, token: !!after.token })
check('no page errors', errors.length === 0, errors)
await br.close()

const tok2 = (await post('/auth/login', { identifier: ID, password: PW })).challenge
const t3 = (await post('/auth/login/2fa', { challenge: tok2, code: '123456' })).token
await post('/admin/security/2fa/code', {}, t3)
const off = await post('/admin/security/2fa', { enable: false, code: '123456' }, t3)
check('switched off again', off.twoFactor === false, off)
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
