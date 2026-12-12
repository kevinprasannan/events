// Agency websites · Model 2 · Studio (owner, 27 Nov 2026: "agency website also need studio model"). Checks: Classic by default; the admin
// default "Agency websites design" = Model 2 turns agency websites Studio (floating header in the agency colour, rounded banner / cards, pill
// buttons); an agency's own choice ("Website design" on its Appearance page) wins over the default; phone width; no page errors.
// Run on a normally started API with sample data (Wanderlust's site /p/wanderlust). Usage: node tests/e2e/sitestudio.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json()
const admin = (await j('POST', '/auth/login', null, { identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' })).token
const agent = (await j('POST', '/auth/login', null, { identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' })).token
const ui = await j('GET', '/ui', admin)
const look = async (slug) => (await j('GET', `/ui/trip-template/site/${slug}`)).model
check('Classic by default', (await look('wanderlust')) === '1')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const visit = async (url, w = 1366) => { await p.setViewport({ width: w, height: 900, isMobile: w < 500 }); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500) }
await visit('/p/wanderlust')
check('site: classic look', await p.$eval('.m4t-site', (e) => e.dataset.look) === 'classic')
await p.screenshot({ path: `${out}/site-m1.png` })

await j('PUT', '/ui', admin, { ...ui, siteModel: '2' })
check('admin default → Model 2', (await look('wanderlust')) === '2')
for (const [name, url] of [['home', '/p/wanderlust'], ['item', '/p/wanderlust/item/61'], ['enquiry', '/p/wanderlust/enquiry'], ['login', '/p/wanderlust/login']]) {
  await visit(url)
  const v = await p.evaluate(() => {
    const root = document.querySelector('.m4t-site'); const bar = document.querySelector('.m4t-site > header > div')
    return { look: root?.dataset.look, bar: bar ? getComputedStyle(bar).borderRadius : '' }
  })
  check(`site · ${name}: Studio (floating header)`, v.look === 'studio' && parseFloat(v.bar) >= 20, v)
  await p.screenshot({ path: `${out}/site-m2-${name}.png` })
}
await visit('/p/wanderlust', 390)
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await p.screenshot({ path: `${out}/site-m2-phone.png` })

// an agency's own choice
const mine = await j('GET', '/ui/site-model/mine', agent)
check('agency sees the platform default', mine.model == null && mine.default === '2', mine)
const set = await j('PUT', '/ui/site-model/mine', agent, { model: '1', default: '2' })
check('agency picks Classic for its own site', set.model === '1', set)
await j('PUT', '/ui/site-model/mine', agent, { model: null, default: '2' })
// Appearance page shows the row
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' }); await p.evaluate((t) => localStorage.setItem('m4t.token', t), agent)
await p.goto(B + '/app/appearance', { waitUntil: 'networkidle2' }); await wait(1200)
check('Appearance: "Website design" for the agency', !!(await p.$('[data-site-model]')))

await j('PUT', '/ui', admin, { ...ui, siteModel: '1' })
check('back to Classic', (await look('wanderlust')) === '1')
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
