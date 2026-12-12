// All add-ons in one page (29 Nov 2026): agency My add-ons (cards, wallet, menu, All settings card, link from Plans), admin Add-ons overview;
// 390 px. Normal API with sample data. Usage: node tests/e2e/addons.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const ag = await login('test.premiumplusapi@test.m4t')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
const as = async (t, url) => { await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t); await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500) }

await as(ag, '/app/addons')
const cards = await p.$$('[data-addon]')
check('My add-ons: cards for every add-on', cards.length >= 8, cards.length)
check('wallet + cost tiles', !!(await p.$('[data-addons-wallet]')) && !!(await p.$('[data-addons-cost]')))
check('menu link', !!(await p.$('a[href="/app/addons"]')))
await p.screenshot({ path: `${out}/addons-agency.png`, fullPage: true })
await (await p.$('[data-addon="whatsapp"]'))?.click(); await wait(1200)
check('a card opens the add-on\'s own page', p.url().includes('/app/whatsapp'), p.url())
await as(ag, '/app/plans')
check('Plans → See all add-ons', !!(await p.$('[data-all-addons]')))
await as(ag, '/app/settings')
check('agency All settings card', !!(await p.$('a[href="/app/addons"]')))

await as(admin, '/admin/addons')
check('admin overview table', (await p.$$('[data-admin-addon]')).length >= 10)
await p.screenshot({ path: `${out}/addons-admin.png`, fullPage: true })
await as(admin, '/admin/settings')
check('admin All settings card', !!(await p.$('a[href="/admin/addons"]')))

await p.setViewport({ width: 390, height: 844, isMobile: true })
for (const [t, u] of [[ag, '/app/addons'], [admin, '/admin/addons']]) {
  await as(t, u)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`390 px fits: ${u}`, w <= 392, w)
}
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
