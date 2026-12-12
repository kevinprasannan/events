// Celebrations (owner, 27 Nov 2026). Checks: an admin sees ONE celebration with the kingdom scene (new supplier) and every reason listed; closing
// it marks it seen (no pop-up again); the 🎉 header button replays it; an agency gets its own (sales) celebration; the settings page plays each scene;
// phone width; no page errors. Run on a normally started API with sample data (fresh database). Usage: node tests/e2e/celebrate.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => null)
const admin = (await j('POST', '/auth/login', null, { identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' })).token
const agent = (await j('POST', '/auth/login', null, { identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' })).token
const s0 = (await j('GET', '/admin/celebrations', admin)).settings
await j('PUT', '/admin/celebrations', admin, { ...s0, bigAmounts: { INR: 1000, AED: 50, USD: 20 } })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
const as = async (t, url) => {
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((tk) => { localStorage.clear(); localStorage.setItem('m4t.token', tk); localStorage.setItem('m4t.cele.force', '1') }, t)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(3200)
}
await as(admin, '/admin')
check('admin: one celebration pops up with the kingdom', (await p.$$('[data-celebration]')).length === 1 && (await p.$eval('[data-celebration]', (e) => e.dataset.celebration)) === 'newSupplier')
const items = await p.$$eval('[data-celebration-list] li', (els) => els.length)
check('every reason listed under it (new region + sales)', items >= 2, items)
await p.screenshot({ path: `${out}/cele-kingdom.png` })
await p.click('[data-celebration-close]'); await wait(500)
await p.reload({ waitUntil: 'networkidle2' }); await wait(3000)
check('seen: no pop-up again', !(await p.$('[data-celebration]')))
check('🎉 button in the header with a count', !!(await p.$('[data-celebrations-button]')))
await p.evaluate(() => document.querySelector('[data-celebrations-button]')?.click()); await wait(800)
check('🎉 replays the celebration', !!(await p.$('[data-celebration]')))
await p.click('[data-celebration-close]'); await wait(300)

await as(agent, '/app')
const kind = await p.$eval('[data-celebration]', (e) => e.dataset.celebration).catch(() => null)
check('agency: its own celebration (sales: fireworks)', kind != null && kind !== 'newSupplier', kind)
await p.screenshot({ path: `${out}/cele-agency.png` })
await p.click('[data-celebration-close]').catch(() => {})

await as(admin, '/admin/celebrations')
await p.click('[data-celebration-close]').catch(() => {}); await wait(300)
for (const d of ['gate', 'both']) {
  await p.click(`[data-cele-demo="${d}"]`); await wait(2600)
  check(`settings: "${d}" plays`, !!(await p.$('[data-celebration]')))
  await p.screenshot({ path: `${out}/cele-${d}.png` })
  await p.click('[data-celebration-close]'); await wait(300)
}
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + '/admin/celebrations', { waitUntil: 'networkidle2' }); await wait(2500)
await p.evaluate(() => document.querySelector('[data-celebration-close]')?.click()); await wait(300)
await p.evaluate(() => document.querySelector('[data-cele-demo="kingdom"]')?.click()); await wait(2600)
check('phone: the kingdom plays', !!(await p.$('[data-celebration="newSupplier"]')))
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await p.screenshot({ path: `${out}/cele-phone.png` })
await j('PUT', '/admin/celebrations', admin, s0)
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
