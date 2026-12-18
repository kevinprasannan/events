// Seat price by row + start time on Basics (18 Dec 2026). Add an event: Basics asks Start time / Gates open when there is no seating plan
// and points to the shows when there is one; the seating designer has "Price by row" (a box per row + "Set these rows"). An event with row
// prices shows a price range on its page, "Rows A–B ₹2,500" in the section table and each seat's own price on the seat map.
// Run on a normally started API with sample data. Usage: node tests/e2e/rowprices.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'networkapi@eventgaruda.com', password: 'Demo@1234' }) })).json()
const token = login.token, me = login.user?.id
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
// An event with rows A–B at 2,500 (section 1,500).
const day = new Date(Date.now() + 50 * 864e5).toISOString().slice(0, 10)
const created = await (await fetch(B + '/api/inventory', { method: 'POST', headers: H, body: JSON.stringify({
  category: 'Event', title: 'TEST - row price screens', description: 'Test', origin: 'Chennai', destination: 'Test Hall', startDate: null, endDate: null,
  totalQuantity: 1, unit: 'ticket', currency: 'INR', netPrice: 0, visibility: 'Marketplace', bookingMode: 'Online', apiDistribution: false,
  attributes: {}, images: [], gstPercent: 0, useRateCalendar: false,
  event: { eventType: 'Concert', venueName: 'Test Hall', city: 'Chennai', venueKind: 'Hall', maxPerOrder: 10, holdMinutes: 10,
    sections: [{ id: 'A', name: 'Stalls', kind: 'Seated', x: 10, y: 10, w: 80, h: 40, price: 1500, rows: 4, seatsPerRow: 8, rowPrices: { A: 2500, B: 2500 } }],
    shows: [{ id: '', start: `${day}T19:00` }] } }) })).json()
check('test event saved', !!created.id, created)
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, token)
  await p.goto(B + '/app/inventory/new', { waitUntil: 'networkidle2' }); await wait(1500)
  check('Basics: Start time and Gates open (no seating plan)', !!(await p.$('[data-event-start-time]')) && !!(await p.$('[data-event-gates]')))
  await p.click('[data-tour="inv-event"] input[type=checkbox]'); await wait(600)
  check('with a seating plan: Basics points to the shows instead', !(await p.$('[data-event-start-time]')) && !!(await p.$('[data-times-in-shows]')))
  const ed = await p.$('[data-row-price-editor]')
  check('designer has "Price by row"', !!ed)
  if (ed) {
    await p.click('[data-row-price-editor] > button'); await wait(300)
    await p.type('[data-row-amount]', '2800')
    await p.click('[data-row-apply]'); await wait(300)
    const vals = await p.$$eval('[data-row-price]', (is) => is.map((i) => [i.dataset.rowPrice, i.value]))
    check('"Set these rows" fills rows A–C', vals.slice(0, 3).every(([, v]) => v === '2800') && vals.slice(3).every(([, v]) => v === ''), vals)
  }
  await p.screenshot({ path: `${out}/rowprices-designer.png` })
  // The buyer side: the main-site store page of the test event.
  await p.goto(`${B}/events/eg-${me}/item/${created.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
  const tp = await p.$eval('[data-ticket-prices]', (e) => e.textContent).catch(() => '')
  check('event page shows the price range ₹1,500–₹2,500', /1,500.*2,500/.test(tp), tp)
  const choose = await p.$('[data-choose-seats]')
  if (choose) { await choose.click(); await wait(1500) }
  const guide = await p.$eval('[data-row-prices]', (e) => e.textContent).catch(() => '')
  check('section table says "Rows A–B ₹2,500"', /Rows A–B/.test(guide) && /2,500/.test(guide), guide)
  const tA = await p.$eval('[data-seat="A-A1"]', (e) => e.getAttribute('title')).catch(() => '')
  const tC = await p.$eval('[data-seat="A-C1"]', (e) => e.getAttribute('title')).catch(() => '')
  check('seat titles carry their row price', /2,500/.test(tA) && /1,500/.test(tC), [tA, tC])
  if (tA) { await p.click('[data-seat="A-A1"]'); await wait(400) }
  const chip = await p.$eval('[data-picked-seat="A-A1"]', (e) => e.textContent).catch(() => '')
  check('picked seat shows its price', /2,500/.test(chip), chip)
  await p.screenshot({ path: `${out}/rowprices-booking.png` })
  check('no page errors', errors.length === 0, errors)
} finally {
  await br.close()
  if (created.id) await fetch(`${B}/api/inventory/${created.id}`, { method: 'DELETE', headers: H })
}
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
