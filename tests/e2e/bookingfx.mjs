// Equal amount at buying time (2 Dec 2026): the booking window shows the total in the buyer's currency at the platform ROE kept when it was
// booked ("≈ AED … at booking · ROE … · date") with the disclaimer. Desert Rose (AED) opens a booking it bought in INR.
// Usage: node tests/e2e/bookingfx.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'desert@eventgaruda.com', password: 'Demo@1234' }) })).json()
const list = await (await fetch(`${base}/api/bookings?page=1&pageSize=100&tab=all`, { headers: { Authorization: `Bearer ${login.token}` } })).json()
const bk = list.items.find((b) => b.currency !== 'AED' && b.fxAtBooking)
check('an INR booking bought by the AED agency has the equal amount', !!bk, list.items.map((b) => [b.reference, b.currency, b.fxAtBooking]))
if (bk) {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
    const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
    await p.goto(base, { waitUntil: 'domcontentloaded' })
    await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, login.token)
    await p.goto(`${base}/app/trips?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
    const r = await p.evaluate(() => { const el = document.querySelector('[data-booking-fx]'); return el ? { text: el.innerText, wide: document.documentElement.scrollWidth > innerWidth + 1 } : null })
    check(`${tag}: equal amount box shown`, !!r, r)
    check(`${tag}: says "at booking" with the ROE and the AED amount`, !!r && /≈\s*AED/.test(r.text) && /at (booking|the first rate kept after booking)/.test(r.text) && /ROE 1 AED =/.test(r.text), r?.text)
    check(`${tag}: disclaimer`, !!r && /(supplier's currency|Priced and paid in INR)/.test(r.text), r?.text)
    check(`${tag}: no sideways scroll`, !!r && !r.wide, r)
    await p.evaluate(() => document.querySelector('[data-booking-fx]')?.scrollIntoView({ block: 'center' })); await wait(300)
    await p.screenshot({ path: `${out}/bookingfx-${tag}.png` })
    check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
    await p.close()
  }
  await br.close()
}
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
