// CRM usage pricing screens (28 Nov 2026): Admin → CRM usage & data → Usage pricing (settings + agencies), the agency's "CRM usage & cost" card on
// the CRM dashboard and Wallet & Services (shown only while pricing is on). Usage: node tests/e2e/crmbilling.mjs [outDir]  (normal API, sample data)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => null)
const tok = async (id, pw = 'Demo@1234') => (await j('POST', '/auth/login', null, { identifier: id, password: pw })).token
const admin = await tok('admin@marketplace4travel.com', 'Admin@1234'); const agent = await tok('test.premiumplusapi@test.m4t')
const s0 = (await j('GET', '/admin/crm-billing', admin)).settings
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
const as = async (t, url) => { await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.crm.view', 'dashboard') }, t); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(2200) }

await as(admin, '/admin/crm?tab=pricing')
check('admin: Usage pricing tab with the four kinds', !!(await p.$('[data-admin-crm-pricing]')) && (await p.$$('[data-price]')).length === 4)
await p.screenshot({ path: `${out}/crmbill-admin.png`, fullPage: true })

await as(agent, '/app/crm')
check('agency: no cost card while pricing is off', s0.enabled || !(await p.$('[data-crm-cost-card]')))
await j('PUT', '/admin/crm-billing', admin, { ...s0, enabled: true })
await as(agent, '/app/crm')
check('agency: "CRM usage & cost" on the CRM dashboard', !!(await p.$('[data-crm-cost-card]')) && (await p.$$('[data-crm-cost]')).length === 4)
await p.screenshot({ path: `${out}/crmbill-agency.png` })
await as(agent, '/app/price-service')
check('agency: the card on Wallet & Services too', !!(await p.$('[data-crm-cost-card]')))
await p.setViewport({ width: 390, height: 844, isMobile: true })
await as(agent, '/app/crm')
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await j('PUT', '/admin/crm-billing', admin, s0)
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
