// Customer look-up in the booking form (23 Nov 2026). Run after tests/api/custcheck.py on the same data (Globe has customer Ravi Menon, 98450 11223).
// Usage: node tests/e2e/customer.mjs [outDir]
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) } }); return r.json().catch(() => null) }
const tok = async (i) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const globe = await tok('globe@demo.m4t'); const coastal = await tok('coastal@demo.m4t')
const inv = (await api('GET', '/inventory', coastal)).find((i) => i.status === 'Active' && !i.useRateCalendar && i.category === 'Holidays')

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage(); const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewport({ width: 1440, height: 900 })
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, globe)
await page.goto(`${BASE}/app/marketplace/${inv.id}?book=1`, { waitUntil: 'networkidle2' }); await wait(1200)
const phone = await page.evaluateHandle(() => [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Customer mobile'))?.control)
check('booking form has the phone look-up', !!(await phone.evaluate((e) => !!e)))
await phone.asElement().type('9845011223'); await wait(1200)
const hit = await page.$$eval('[role=listbox] button', (bs) => bs.map((b) => b.textContent))
check('typing part of the phone suggests the customer', hit.some((t) => t.includes('Ravi Menon')), hit)
const btn = (await page.$$('[role=listbox] button'))[0]; if (btn) await btn.click(); await wait(500)
const vals = await page.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value))
check('picking fills name, phone and email', vals.includes('Ravi Menon') && (vals.includes('9845011223') || vals.includes('+91 98450 11223')) && vals.includes('ravi.menon@example.com'), vals.filter(Boolean).slice(0, 8))
check('offers the travellers of the last booking', await page.evaluate(() => document.body.textContent.includes('Use the travellers from their last booking')))
for (const b of await page.$$('button')) if ((await b.evaluate((e) => e.textContent)).includes('Use the travellers from their last booking')) { await b.click(); break }
await wait(400)
check('travellers filled', (await page.evaluate(() => [...document.querySelectorAll('input')].filter((i) => i.value === 'Ravi Menon').length)) >= 2)
await page.screenshot({ path: `${out}/customer-lookup.png` })
check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
