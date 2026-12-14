// Event page (owner, 24 Nov 2026: "venue and prices showing on event but book map can select, little confusion ... is it need here"):
// the listing page shows ticket prices and one "Choose your seats" / "Choose tickets" / "Choose a show" button, no seat map; the venue map
// shows only in the booking window, where seats / standing places are picked. Run on a normally started API with sample data.
// Usage: node tests/e2e/eventpage.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const buyer = await tok('starter@eventgaruda.com')
const list = await (await fetch(B + '/api/marketplace?category=Event&page=1&pageSize=24', { headers: { Authorization: 'Bearer ' + buyer } })).json()
const items = (list.items ?? list).slice(0, 4)
check('events are on the marketplace', items.length > 0, list)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, buyer)

let n = 0
for (const ev of items) {
  n++
  await p.goto(`${B}/app/marketplace/${ev.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
  const page = await p.evaluate(() => ({
    prices: !!document.querySelector('[data-ticket-prices]'),
    button: document.querySelector('[data-choose-seats]')?.textContent ?? null,
    seats: document.querySelectorAll('main [data-seat]').length,
    stage: /STAGE/.test(document.querySelector('main')?.innerText ?? ''),
  }))
  const t = `"${ev.title}"`
  check(`${t}: ticket prices listed with one Choose button (${page.button})`, page.prices && !!page.button, page)
  check(`${t}: no venue map on the page before booking`, page.seats === 0 && !page.stage, page)
  await p.evaluate(() => document.querySelector('[data-choose-seats]').scrollIntoView({ block: 'center' })); await wait(300)
  await p.screenshot({ path: `${out}/event-${n}-prices.png` })
  await p.click('[data-choose-seats]'); await wait(1500)
  if (page.button?.startsWith('Choose a show')) {
    check(`${t}: several shows, the button goes to the show list`, await p.evaluate(() => { const r = document.getElementById('event-shows').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }))
    await p.evaluate(() => [...document.querySelectorAll('#event-shows button')].find((b) => b.textContent.trim() === 'Book').click()); await wait(1500)
  }
  const booking = await p.evaluate(() => { const d = document.querySelector('[role="dialog"]'); return { dialog: !!d, seats: d?.querySelectorAll('[data-seat]').length ?? 0, standing: /Standing ·/.test(d?.textContent ?? ''), stage: /STAGE/i.test(d?.textContent ?? '') } })
  check(`${t}: Choose opens the booking window with the venue map to pick from`, booking.dialog && booking.stage && (booking.seats > 0 || booking.standing), booking)
  check(`${t}: label fits (seats → "Choose your seats", standing only → "Choose tickets")`, page.button?.startsWith('Choose a show') || (booking.seats > 0 ? page.button === 'Choose your seats' : page.button === 'Choose tickets'), { button: page.button, booking })
  await p.screenshot({ path: `${out}/event-${n}-booking.png` })
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
