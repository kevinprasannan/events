// Web application firewall screen (30 Nov 2026): on / off, Off / Monitor / Block per rule, save, what it caught, speed, dry-run test,
// All settings card, 390 px. Normal API (WAF on). Usage: node tests/e2e/waf.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const admin = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
await fetch(B + "/api/marketplace?q=1'%20or%20'1'='1") // something for the list (Monitor)
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message)); autoAccept(p)
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin/waf', { waitUntil: 'networkidle2' }); await wait(1500)
check('screen: on, speed, caught list', await p.$eval('[data-waf-state]', (x) => x.textContent) === 'On' && !!(await p.$('[data-waf-speed]')) && !!(await p.$('[data-waf-events]')))
console.log('     speed shown:', await p.$eval('[data-waf-speed]', (x) => x.textContent))
await p.click('[data-waf-mode="probes-Block"]'); await wait(300)
await p.click('[data-waf-save]'); await wait(1500)
const saved = await (await fetch(B + '/api/admin/waf', { headers: { Authorization: 'Bearer ' + admin } })).json()
check('switch a rule to Block and save', saved.settings.probes === 'Block', saved.settings)
await p.click('[data-waf-test-body]', { clickCount: 3 }); await p.type('[data-waf-test-body]', '<script>alert(1)</script>')
await p.click('[data-waf-test-run]'); await wait(1200)
check('dry-run test says what would match', /Script injection/.test(await p.$eval('[data-waf-test-result]', (x) => x.textContent).catch(() => '')))
await p.screenshot({ path: `${out}/waf.png`, fullPage: true })
await fetch(B + '/api/admin/waf', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify({ ...saved.settings, probes: 'Monitor' }) })
await p.goto(B + '/admin/health', { waitUntil: 'networkidle2' }); await wait(1500)
check('Health monitor: firewall card + link', !!(await p.$('[data-health-waf]')) && !!(await p.$('[data-health-link="waf"]')) && !!(await p.$('[data-health-waf-open]')))
await p.screenshot({ path: `${out}/waf-health.png` })
await p.goto(B + '/admin/live-monitor', { waitUntil: 'networkidle2' }); await wait(1500)
check('Live Monitor: firewall tile opens the WAF', !!(await p.$('a[data-eagle-waf][href="/admin/waf"]')))
await p.screenshot({ path: `${out}/waf-eagle.png` })
await p.goto(B + '/admin/settings', { waitUntil: 'networkidle2' }); await wait(1000)
check('All settings card', !!(await p.$('a[href="/admin/waf"]')))
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + '/admin/waf', { waitUntil: 'networkidle2' }); await wait(1500)
const w = await p.evaluate(() => document.documentElement.scrollWidth)
check('390 px fits', w <= 392, w)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
