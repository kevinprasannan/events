// Website / API orders in Sales (owner, 8 Dec 2026: "web order not came in sales ... all in one place"): orders of the agency's own stock
// placed on its websites or API are listed in Sales with "Website order · {site}", the price the customer pays and the cost, and are no
// longer in My Trips. Test Agency - Premium Plus API (sample mini-site orders). Desktop + phone.
// Usage: node tests/e2e/salesweborders.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const token = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
const api = async (p) => (await fetch(base + '/api' + p, { headers: { Authorization: 'Bearer ' + token } })).json()
const sales = await api('/bookings?scope=sales'), trips = await api('/bookings?scope=trips')
const web = sales.filter((b) => b.webOrder)
check('API: website orders are in Sales', web.length > 0, sales.length)
check('API: website orders are not in My Trips', !trips.some((b) => web.some((w) => w.id === b.id)))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  await p.goto(base, { waitUntil: 'domcontentloaded' })
  await p.evaluate((t) => localStorage.setItem('m4t.token', t), token)
  await p.goto(`${base}/app/sales?tab=all`, { waitUntil: 'networkidle2' }); await wait(1500)
  if (web[0]) { await p.type('input[placeholder*="Search"]', web[0].reference); await p.keyboard.press('Enter'); await wait(2000) }
  check(`${tag}: Sales rows show "Website order"`, await p.evaluate(() => [...document.querySelectorAll('[data-web-order-chip]')].some((e) => e.offsetParent && /Website order/.test(e.textContent))))
  check(`${tag}: no sideways scroll`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)))
  await p.screenshot({ path: `${out}/sales-web-${tag}.png` })
  if (web[0]) {
    await p.goto(`${base}/app/sales?booking=${web[0].id}`, { waitUntil: 'networkidle2' }); await wait(1500)
    check(`${tag}: booking window shows the order, customer price and margin`, await p.evaluate((ref) => { const t = document.querySelector('[data-web-order]')?.textContent ?? ''; return t.includes(ref) && /margin/.test(t) }, web[0].webOrder.reference))
    await p.screenshot({ path: `${out}/sales-web-open-${tag}.png` })
  }
  check(`${tag}: no page errors`, errs.length === 0, errs)
  await p.close()
}
await br.close()
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK'); process.exit(fails.length ? 1 : 0)
