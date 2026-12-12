// Public website · Model 2 · Studio (owner, 27 Nov 2026: "public website also need studio model"). Checks: Classic by default; admin sets
// "Public website design" = Model 2 on Appearance → Default for everyone; visitors (no login) then get the Studio look on every public page
// (floating glass header, rounded banners, pill buttons); phone width; agency websites unchanged; back to Classic; no page errors.
// Run on a normally started API with sample data. Usage: node tests/e2e/publicstudio.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json()
const admin = (await j('POST', '/auth/login', null, { identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' })).token
const ui = await j('GET', '/ui', admin)
check('Classic by default', (await j('GET', '/ui/public')).model === '1')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const visit = async (url, w = 1366) => { await p.setViewport({ width: w, height: 900, isMobile: w < 500 }); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500) }
await visit('/')
check('visitor: classic look', await p.$eval('.m4t-public', (e) => e.dataset.look) === 'classic')
await p.screenshot({ path: `${out}/pub-m1-home.png` })

// admin switches it on the Appearance page
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => localStorage.setItem('m4t.token', t), admin)
await p.goto(B + '/admin/appearance', { waitUntil: 'networkidle2' }); await wait(1200)
await p.click('[data-public-model-option="2"]'); await wait(300)
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Save for everyone'))?.click()); await wait(1500)
check('admin saves "Public website design: Model 2"', (await j('GET', '/ui/public')).model === '2')
await p.evaluate(() => localStorage.removeItem('m4t.token'))

for (const [name, url] of [['home', '/'], ['search', '/search'], ['about', '/about'], ['contact', '/contact'], ['become', '/become-an-agent']]) {
  await visit(url)
  const v = await p.evaluate(() => {
    const root = document.querySelector('.m4t-public'); const bar = document.querySelector('.m4t-public > header.sticky > div')
    const hero = document.querySelector('main section.isolate.overflow-hidden.bg-brand-dark')
    return { look: root?.dataset.look, barRadius: bar ? getComputedStyle(bar).borderRadius : '', blur: bar ? getComputedStyle(bar).backdropFilter : '', hero: hero ? getComputedStyle(hero).borderRadius : null }
  })
  check(`visitor · ${name}: Studio (glass header${v.hero ? ', rounded banner' : ''})`, v.look === 'studio' && parseFloat(v.barRadius) >= 20 && /blur/.test(v.blur) && (v.hero == null || parseFloat(v.hero) >= 24), v)
  await p.screenshot({ path: `${out}/pub-m2-${name}.png` })
}
for (const url of ['/', '/about', '/contact']) {
  await visit(url, 390)
  const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check(`phone ${url}: fits 390 px`, ov <= 1, ov)
}
await p.screenshot({ path: `${out}/pub-m2-phone.png` })
await visit('/p/wanderlust')
check('agency website keeps its own look', !(await p.$('.m4t-public')))

await j('PUT', '/ui', admin, { ...ui, publicModel: '1' })
check('back to Classic', (await j('GET', '/ui/public')).model === '1')
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
