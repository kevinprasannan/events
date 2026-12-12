// Transfer limits (2 Dec 2026) on screen: Admin → Transfers has the Limits card; in Search → Transfers a trip over the warning
// distance shows the amber note as soon as pickup and drop are typed and again with the results; a blocked trip shows the red note.
// Normal API with demo data. Usage: node tests/e2e/transferlimits.mjs <outDir> [base]   (puts the settings back)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const H = { 'Content-Type': 'application/json' }
const login = async (i, p) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), globe = await login('globe@demo.m4t', 'Demo@1234')
const A = { ...H, Authorization: 'Bearer ' + admin }
const original = await (await fetch(B + '/api/admin/transfer-limits', { headers: A })).json()
const put = (x) => fetch(B + '/api/admin/transfer-limits', { method: 'PUT', headers: A, body: JSON.stringify({ ...original, countries: {}, vehicles: {}, ...x }) })
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const errs = []
try {
  await put({ enabled: true, warnKm: 20, blockKm: 1000 })
  const p = await br.newPage(); p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: 1440, height: 900 })
  await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
  await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.searchTab', 'Car') }, globe)
  await p.goto(B + '/app/search', { waitUntil: 'networkidle2' }); await wait(1500)
  const [tab] = await p.$$('xpath/.//button[normalize-space(.)="Transfers"] | .//*[@role="tab" and normalize-space(.)="Transfers"]')
  if (tab) { await tab.click(); await wait(1500) }
  const from = await p.$('input[placeholder="Airport, station, hotel area or city"]'), to = await p.$('input[placeholder="Where to"]')
  check('transfer form is there', from && to)
  await from.type('Goa Mopa Airport (GOX)'); await p.keyboard.press('Escape')
  await to.type('Calangute'); await p.keyboard.press('Escape'); await wait(2500)
  const live = await p.$eval('[data-transfer-limit]', (e) => ({ level: e.getAttribute('data-transfer-limit'), text: e.textContent })).catch(() => null)
  check('amber note as soon as pickup and drop are in (before searching)', live?.level === 'warn' && /long trip/i.test(live.text), live)
  const [go] = await p.$$('xpath/.//form//button[@type="submit" and normalize-space(.)="Search"]')
  await go.click(); await wait(4000)
  const notes = await p.$$eval('[data-transfer-limit]', (es) => es.map((e) => e.getAttribute('data-transfer-limit')))
  check('the note is with the results too', notes.filter((x) => x === 'warn').length >= 2, notes)
  await p.screenshot({ path: `${out}/transferlimits-warn.png` })
  await put({ enabled: true, warnKm: 0, blockKm: 25 })
  await p.reload({ waitUntil: 'networkidle2' }); await wait(1500)
  const [tab2] = await p.$$('xpath/.//button[normalize-space(.)="Transfers"] | .//*[@role="tab" and normalize-space(.)="Transfers"]')
  if (tab2) { await tab2.click(); await wait(1200) }
  await (await p.$('input[placeholder="Airport, station, hotel area or city"]')).type('Goa Mopa Airport (GOX)'); await p.keyboard.press('Escape')
  await (await p.$('input[placeholder="Where to"]')).type('Calangute'); await p.keyboard.press('Escape'); await wait(2500)
  const blk = await p.$eval('[data-transfer-limit]', (e) => ({ level: e.getAttribute('data-transfer-limit'), text: e.textContent })).catch(() => null)
  check('red note for a blocked trip', blk?.level === 'block' && /not allowed/i.test(blk.text), blk)
  await p.screenshot({ path: `${out}/transferlimits-block.png` })

  const a = await br.newPage(); a.on('pageerror', (e) => errs.push(e.message))
  await a.setViewport({ width: 1440, height: 900 })
  await a.goto(B + '/', { waitUntil: 'domcontentloaded' })
  await a.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
  await a.goto(B + '/admin/transfers', { waitUntil: 'networkidle2' }); await wait(1500)
  const card = await a.$('[data-limits-card]')
  check('Admin → Transfers has the Limits card', !!card)
  if (card) { await card.scrollIntoView(); await a.screenshot({ path: `${out}/transferlimits-admin.png` }) }
  const m = await br.newPage(); await m.setViewport({ width: 390, height: 844, isMobile: true })
  await m.goto(B + '/', { waitUntil: 'domcontentloaded' }); await m.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
  await m.goto(B + '/admin/transfers', { waitUntil: 'networkidle2' }); await wait(1500)
  const wide = await m.evaluate(() => document.documentElement.scrollWidth)
  check('admin page fits a phone (390 px)', wide <= 392, wide)
} finally {
  await fetch(B + '/api/admin/transfer-limits', { method: 'PUT', headers: A, body: JSON.stringify(original) })
  await br.close()
}
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
