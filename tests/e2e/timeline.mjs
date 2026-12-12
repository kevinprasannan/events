// Booking timeline (2 Dec 2026): a request from Test Agency - Premium Plus to one of Test Agency - Premium Plus API's request-only "ALL - …"
// listings, acknowledged and countered by the seller; the booking window on My Trips shows the timeline (steps, who, when) and what it waits
// for now (the buyer's turn on the counter offer). Desktop + phone; the booking is cancelled at the end.
// Usage: node tests/e2e/timeline.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const txt = await r.text(); return [r.status, txt ? JSON.parse(txt) : null] }
const login = async (i) => (await call('POST', '/auth/login', null, { identifier: i, password: 'Demo@1234' }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.premiumplus@test.m4t')
const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)
const mine = (await call('GET', '/inventory', seller))[1].filter((i) => i.status === 'Active' && i.title.startsWith('ALL') && ['RequestOnly', 'Offline'].includes(i.bookingMode) && !i.useRateCalendar
  && ['Visa', 'Holidays', 'Activity', 'Sightseeing', 'Helicopter', 'Hotel', 'Airline'].includes(i.category))
let bk = null
for (const f of mine) {
  const d = f.startDate && f.startDate.slice(0, 10) > day ? f.startDate.slice(0, 10) : day
  const [st, r] = await call('POST', '/bookings', buyer, { inventoryId: f.id, quantity: 1, travelDate: d, customerName: 'Timeline Screen', customerPhone: '+919000000932', payDirect: true, travellers: [{ name: 'Timeline Screen', age: 30, gender: 'Male' }], rate: null })
  if (st === 200 && r.status === 'Pending') { bk = r; break }
}
check('a request to show', !!bk)
if (bk) {
  await call('POST', `/bookings/${bk.id}/acknowledge`, seller)
  await call('POST', `/bookings/${bk.id}/counter`, seller, { unitPrice: Math.round(bk.unitPrice * 0.95), note: 'Best I can do' })
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
    const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
    await p.goto(base, { waitUntil: 'domcontentloaded' })
    await p.evaluate((t) => localStorage.setItem('m4t.token', t), buyer)
    await p.goto(`${base}/app/trips?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
    const r = await p.evaluate(() => {
      const el = document.querySelector('[data-booking-timeline]')
      return el ? { steps: el.querySelectorAll('[data-tl-steps] > li').length, next: el.querySelector('[data-tl-next]')?.textContent ?? '', text: el.textContent, wide: document.documentElement.scrollWidth > innerWidth + 1 } : null
    })
    check(`${tag}: timeline shown`, !!r, r)
    check(`${tag}: request, acknowledged, counter offer`, !!r && r.steps >= 3 && /Booking request sent/.test(r.text) && /acknowledged/.test(r.text) && /Counter offer/.test(r.text), r?.text)
    check(`${tag}: what's next: your turn on the counter offer`, !!r && /counter offer/i.test(r.next) && /your turn/.test(r.next), r?.next)
    check(`${tag}: seller answered in …`, !!r && /Seller answered in/.test(r.text), r?.text)
    check(`${tag}: no sideways scroll`, !!r && !r.wide, r)
    await p.evaluate(() => document.querySelector('[data-booking-timeline]')?.scrollIntoView({ block: 'start' })); await wait(300)
    await p.screenshot({ path: `${out}/timeline-${tag}.png` })
    check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
    await p.close()
  }
  await br.close()
  await call('POST', `/bookings/${bk.id}/counter/decline`, buyer, {})
}
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
