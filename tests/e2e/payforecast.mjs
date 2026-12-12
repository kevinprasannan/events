// Payments follow-up → Forecast (3 Dec 2026): the List / Forecast switch, tiles, weekly bars (click = its items), rows and the agency list,
// for the seller (To collect) and the buyer (To pay). Desktop + phone. Normal API with sample data.
// Usage: node tests/e2e/payforecast.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i) => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t')
const call = async (m, path, t, b) => { const r = await fetch(`${base}/api${path}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return x ? JSON.parse(x) : null }
// Setup: "pay within 15 days" + one credit booking, so the seller has money coming in (cancelled and put back at the end).
const conn = (await call('GET', '/connections?role=buyers', seller)).find((c) => c.buyer.agencyName === 'Test Agency - Basic' && c.status === 'Accepted')
const orig = await call('GET', `/agency-accounts/${conn.id}`, seller)
await call('PUT', `/agency-accounts/${conn.id}/settings`, seller, { payMode: 'Credit', creditLimit: orig.creditLimit, terms: { ...orig.terms, kind: 'Booking', days: 15, from: 'Booked' } })
const L = (await call('GET', '/inventory', seller)).filter((i) => i.status === 'Active' && i.category === 'Hotel' && i.currency === 'INR' && !i.useRateCalendar && i.title.startsWith('ALL'))[0]
const bk = await call('POST', '/bookings', buyer, { inventoryId: L.id, quantity: 1, travelDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), nights: 1, customerName: 'Forecast E2E', customerPhone: '+919000000965', travellers: [{ name: 'Forecast E2E', age: 30, gender: 'Male' }], rate: null })
if (bk.status === 'Pending') await call('POST', `/bookings/${bk.id}/confirm`, seller, {})
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  await go('/app/payments', seller)
  check(`${tag}: List / Forecast switch`, !!(await p.$('[data-pay-view-btn="forecast"]')))
  await p.click('[data-pay-view-btn="forecast"]'); await wait(1500)
  const fc = await p.$('[data-pay-forecast]:not([data-pay-forecast="empty"])')
  check(`${tag}: seller forecast opens`, !!fc && p.url().includes('view=forecast'), p.url())
  if (fc) {
    check(`${tag}: tiles + 11 weekly bars`, !!(await p.$('[data-fc-tiles]')) && (await p.$$('[data-fc-bar]')).length === 11)
    const withMoney = await p.evaluate(() => [...document.querySelectorAll('[data-fc-bar]')].find((b) => b.querySelector('span.rounded-t')?.style.height && b.querySelector('span.rounded-t').style.height !== '0%')?.getAttribute('data-fc-bar'))
    if (withMoney) {
      await p.click(`[data-fc-bar="${withMoney}"]`); await wait(400)
      check(`${tag}: clicking a bar lists its items`, (await p.$$('[data-fc-row]')).length > 0)
    }
    check(`${tag}: agency list with payment habit`, !!(await p.$('[data-fc-agencies]')))
    check(`${tag}: no sideways scroll (seller)`, !(await wide()))
    await p.screenshot({ path: `${out}/fc-seller-${tag}.png`, fullPage: w > 500 })
  }
  await go('/app/payments?tab=pay&view=forecast', buyer)
  check(`${tag}: buyer's To pay forecast`, !!(await p.waitForSelector('[data-pay-forecast]:not([data-pay-forecast="empty"])', { timeout: 8000 }).catch(() => null)))
  check(`${tag}: no sideways scroll (buyer)`, !(await wide()))
  await p.screenshot({ path: `${out}/fc-buyer-${tag}.png` })
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
await call('POST', `/bookings/${bk.id}/cancel`, seller, { reason: 'forecast e2e done' })
await call('PUT', `/agency-accounts/${conn.id}/settings`, seller, { payMode: orig.payMode, terms: orig.terms, creditLimit: orig.creditLimit })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
