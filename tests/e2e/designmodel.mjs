// Design model 2 · Studio (owner, 27 Nov 2026: "need another model for all the screens with smart animation, not too much; control it from
// Appearance; the current look is model 1"). Checks: Model 1 by default; Settings → Appearance → Design model → Model 2 switches every
// screen (html[data-model="2"]): glass top bar, rounder cards, pill buttons, segmented tabs, pages rising in; agency and admin screens;
// the choice is remembered; phone width; no page errors. Screenshots for a look. Run on a normally started API with sample data.
// Usage: node tests/e2e/designmodel.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366, appearance) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t, a) => { localStorage.setItem('m4t.token', t); if (a !== undefined) { if (a) localStorage.setItem('m4t.appearance', a); else localStorage.removeItem('m4t.appearance') } }, tok, appearance)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const model = () => p.evaluate(() => document.documentElement.dataset.model)

await as(seller, '/app', 1366, null)
check('Model 1 by default', (await model()) === '1')
await p.screenshot({ path: `${out}/m1-dashboard.png` })
await as(seller, '/app/appearance')
await p.click('[data-model-option="2"]'); await wait(800)
check('Appearance → Model 2 switches at once', (await model()) === '2')
await p.screenshot({ path: `${out}/m2-appearance.png`, fullPage: false })

const look = () => p.evaluate(() => {
  const r = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e) : null }
  return {
    header: r('.m4t-app header.sticky')?.backdropFilter ?? '', card: r('.m4t-app .card')?.borderRadius ?? '', btn: r('.m4t-app .hx-btn')?.borderRadius ?? '',
    route: !!document.querySelector('.m2-route'),
  }
})
for (const [name, url] of [['dashboard', '/app'], ['inventory', '/app/inventory'], ['sales', '/app/sales'], ['search', '/app/search?cat=Holidays'], ['crm', '/app/crm'], ['settings', '/app/settings']]) {
  await as(seller, url)
  const l = await look()
  check(`agency · ${name}: Model 2 look`, (await model()) === '2' && /blur\(16px\)/.test(l.header) && (!l.card || parseFloat(l.card) >= 16) && parseFloat(l.btn || '0') > 100 && l.route, l)
  await p.screenshot({ path: `${out}/m2-${name}.png` })
}
// a pop-up
await as(seller, '/app/sales')
const bookingRow = await p.$('table tbody tr, [data-booking-row], .card button')
if (bookingRow) { await bookingRow.click().catch(() => {}); await wait(900); if (await p.$('[role=dialog]')) await p.screenshot({ path: `${out}/m2-modal.png` }) }
// admin
await as(admin, '/admin', 1366, JSON.stringify({ model: '2' }))
check('admin · overview: Model 2', (await model()) === '2')
await p.screenshot({ path: `${out}/m2-admin.png` })
await as(admin, '/admin/users')
await p.screenshot({ path: `${out}/m2-admin-agents.png` })
// side menu layout
await as(seller, '/app', 1366, JSON.stringify({ model: '2', menuLayout: 'side' }))
await p.evaluate(() => localStorage.setItem('m4t.menuLayout', 'side')); await p.reload({ waitUntil: 'networkidle2' }); await wait(1000)
await p.screenshot({ path: `${out}/m2-side.png` })
await p.evaluate(() => localStorage.removeItem('m4t.menuLayout'))
// phone
for (const url of ['/app', '/app/sales', '/app/inventory', '/app/appearance']) {
  await as(seller, url, 390, JSON.stringify({ model: '2' }))
  const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check(`phone ${url}: fits 390 px`, ov <= 1, ov)
}
await p.screenshot({ path: `${out}/m2-phone.png` })
// back to Model 1
await as(seller, '/app/appearance', 1366)
await p.click('[data-model-option="1"]'); await wait(500)
check('back to Model 1', (await model()) === '1')
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
