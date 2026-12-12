// CRM Archive tab, "Move to archive" / "Restore", the Clean-up window (owner, 25 Nov 2026), and the buttons in the Buy / Sell colour
// (main buttons and the selected tile follow the page colour; Settings → Appearance → "Buttons in these colours" Off brings purple back).
// Run on a normally started API with sample data. Usage: node tests/e2e/crmarchive.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })).json()).token
const tok = await login('test.premiumplusapi@test.m4t')
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }
// a won lead to archive
const made = await (await fetch(B + '/api/crm/leads', { method: 'POST', headers: H, body: JSON.stringify({ title: 'E2E archive lead', contactName: 'Arun', contactPhone: '+91 90000 22222', source: 'Phone', currency: 'INR', priority: 2, tags: [] }) })).json()
const id = made.lead.id
await fetch(B + `/api/crm/leads/${id}/stage`, { method: 'POST', headers: H, body: JSON.stringify({ stage: 'Won' }) })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top'); localStorage.removeItem('m4t.appearance') }, tok)
await p.goto(`${B}/app/crm?lead=${id}`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.click('[data-crm-archive]'); await wait(1200)
check('a won lead: "Move to archive" works', await p.evaluate(() => !!document.querySelector('[data-crm-restore]')))
await p.keyboard.press('Escape'); await wait(300)
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Archive')?.click()); await wait(1200)
check('Archive tab lists it', await p.evaluate(() => !!document.querySelector('[data-crm-archive-note]') && document.querySelector('main table')?.textContent.includes('E2E archive lead')))
await p.screenshot({ path: `${out}/crm-archive.png` })
await p.click('[data-crm-cleanup]'); await wait(800)
check('Clean-up window: archive after / delete after', await p.evaluate(() => { const f = document.querySelector('[data-crm-cleanup-form]'); return !!f && /archive after/i.test(f.textContent) && /Delete closed leads/i.test(f.textContent) }))
await p.screenshot({ path: `${out}/crm-cleanup.png` })
await p.keyboard.press('Escape')

// Buttons in the page colour
const bg = (sel) => p.evaluate((s) => { const el = typeof s === 'string' ? document.querySelector(s) : null; return el ? getComputedStyle(el).backgroundColor : null }, sel)
await p.goto(`${B}/app/inventory`, { waitUntil: 'networkidle2' }); await wait(1000)
const add = await p.evaluate(() => { const b = [...document.querySelectorAll('main a, main button')].find((x) => /Add inventory/.test(x.textContent)); return b ? getComputedStyle(b).backgroundColor : null })
check('Sell screen: "Add inventory" is green', add === 'rgb(5, 150, 105)', add)
await p.goto(`${B}/app/search`, { waitUntil: 'networkidle2' }); await wait(1000)
const srch = await p.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Search'); return b ? getComputedStyle(b).backgroundColor : null })
check('Buy screen: "Search" is blue', srch === 'rgb(2, 132, 199)', srch)
await p.screenshot({ path: `${out}/buttons-buy.png` })
await p.goto(`${B}/app`, { waitUntil: 'networkidle2' }); await wait(800)
const dash = await p.evaluate(() => { const b = [...document.querySelectorAll('main .hx-btn.bg-brand')][0]; return b ? getComputedStyle(b).backgroundColor : 'none' })
check('mixed screen (dashboard): buttons keep the main colour', dash === 'none' || dash === 'rgb(92, 45, 145)', dash)
await p.evaluate(() => localStorage.setItem('m4t.appearance', JSON.stringify({ sideButtons: 'off' })))
await p.goto(`${B}/app/search`, { waitUntil: 'networkidle2' }); await wait(1000)
const off = await p.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Search'); return b ? getComputedStyle(b).backgroundColor : null })
check('Appearance → Buttons in these colours: Off = purple again', off === 'rgb(92, 45, 145)', off)
await p.evaluate(() => localStorage.removeItem('m4t.appearance'))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
