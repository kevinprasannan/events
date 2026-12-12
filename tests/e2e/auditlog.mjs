// Audit log rebuilt (28 Nov 2026: "audit log not good"): tiles on top, emails / notifications out of "All", day groups, click a row = details,
// click a person = only theirs (in the address), period buttons, phone fits, agency Activity page too. Usage: node tests/e2e/auditlog.mjs <outDir>
// (BASE=http://localhost:5174 for the dev site; the API on 5082)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', API = process.env.API || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw) => (await (await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const agency = await login('test.premiumplusapi@test.m4t', 'Demo@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
const as = async (t, url) => { await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1800) }
await as(admin, '/admin/audit')
check('summary tiles on top', (await p.$$('[data-audit-tile]')).length === 8)
check('day headings (Today / Yesterday / date)', await p.evaluate(() => document.querySelectorAll('[data-audit-list] h3').length >= 1))
check('"All" leaves emails / notifications out', await p.evaluate(() => ![...document.querySelectorAll('[data-audit-row]')].some((r) => /^Email (sent|failed)|Notification created/.test(r.textContent.replace(/^\d\d:\d\d/, '').trim()))) && !!(await p.$('[data-audit-noise]')))
await p.screenshot({ path: `${out}/audit-new.png` })
await p.click('[data-audit-cat="Notification"]'); await wait(1200)
check('"Emails & notifications" shows them', await p.evaluate(() => [...document.querySelectorAll('[data-audit-row]')].some((r) => /Email|Notification/.test(r.textContent))))
await p.click('[data-audit-range="today"]'); await wait(1000)
check('period in the address', p.url().includes('range=today'))
await p.goto(B + '/admin/audit?range=30d', { waitUntil: 'networkidle2' }); await wait(1500)
const first = await p.$('[data-audit-open]')
await first.click(); await wait(800)
check('click a row = details panel', !!(await p.$('[data-audit-detail]')))
await p.screenshot({ path: `${out}/audit-detail.png` })
await p.keyboard.press('Escape'); await wait(400)
const actor = await p.$('[data-audit-actor]')
if (actor) { await actor.click(); await wait(1200) }
check('click a person = only theirs (chip + address)', !!actor && p.url().includes('actor=') && !!(await p.$('[data-audit-chips]')))
await p.click('[data-audit-tile="Critical"]'); await wait(1000)
check('Critical tile filters', p.url().includes('sev=Critical'))
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.goto(B + '/admin/audit', { waitUntil: 'networkidle2' }); await wait(1500)
const w = await p.evaluate(() => document.documentElement.scrollWidth)
check('390 px: fits', w <= 392, w)
await p.screenshot({ path: `${out}/audit-new-phone.png` })
await p.setViewport({ width: 1440, height: 900 })
// ---- agency filter, IP place + warning signs, suspicious, logouts (28 Nov 2026: "filter by agency ... IP ... suspect or disconnected, different IP") ----
// (run `python tests/api/auditsample.py` first on a local dev database: two logins from a known Indian IP, then one from a new German data-centre IP)
const basic = await login('test.basic@test.m4t', 'Demo@1234')
await fetch(API + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + basic }, body: JSON.stringify({ reason: 'idle' }) })
await as(admin, '/admin/audit?range=today')
await p.type('[data-audit-agency-input]', 'Test Agency - Basic'); await wait(1500)
const pickId = await p.evaluate(() => [...document.querySelectorAll('[data-audit-agency-pick]')].find((b) => b.querySelector('b')?.textContent === 'Test Agency - Basic')?.getAttribute('data-audit-agency-pick'))
const pick = pickId ? await p.$(`[data-audit-agency-pick="${pickId}"]`) : null
if (pick) { await pick.click(); await wait(1500) }
check('agency filter: type, pick, only that agency (in the address)', !!pick && p.url().includes('user='))
check('IP shown with the place', await p.evaluate(() => [...document.querySelectorAll('[data-audit-ip]')].some((x) => /Frankfurt, Germany/.test(x.textContent))))
check('warning signs on the login from a new IP: New IP, New country, VPN / data centre', await p.evaluate(() => {
  const row = [...document.querySelectorAll('[data-audit-row]')].find((x) => /185\.220\.101\.5/.test(x.textContent))
  return !!row && ['New IP', 'New country', 'VPN / data centre'].every((f) => row.querySelector(`[data-audit-flag="${f}"]`))
}))
check('the known IP is not "New IP" the second time', await p.evaluate(() => [...document.querySelectorAll('[data-audit-row]')].filter((x) => /49\.37\.10\.1/.test(x.textContent)).some((x) => !x.querySelector('[data-audit-flag="New IP"]'))))
await p.screenshot({ path: `${out}/audit-ip.png` })
await p.click('[data-audit-tile="Suspicious"]'); await wait(1200)
check('Suspicious tile: flag in the address, the new-IP login listed', p.url().includes('flag=suspicious') && await p.evaluate(() => /185\.220\.101\.5/.test(document.querySelector('[data-audit-list]')?.textContent ?? '')))
await p.click('[data-audit-tile="Logged out"]'); await wait(1200)
check('Logged out tile: the idle logout with its sign', await p.evaluate(() => /30 minutes idle/.test(document.querySelector('[data-audit-list]')?.textContent ?? '') && !!document.querySelector('[data-audit-flag="Idle logout"]')))
await as(agency, '/app/activity')
check('agency Activity page uses the same view', !!(await p.$('[data-audit]')) && (await p.$$('[data-audit-tile]')).length === 8 && !(await p.$('[data-audit-agency]')))
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
