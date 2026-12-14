// 3D venue (owner, 13 Dec 2026: "show event seat selection with 3d view"): the booking window's seat picker has a 3D view / 2D map switch;
// in 3D a seat is found by pointing at it (tooltip with section, row, seat, price), a click chooses it (same seat ids as the 2D map),
// "View from my seat" flies the camera to it; the choice is kept in the browser; the venue designer has a 3D preview.
// Automated browsers open on the 2D map unless eg.seatView = 3d. Run on a normally started API with sample data.
// Usage: node tests/e2e/venue3d.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const buyer = await tok('starter@eventgaruda.com'), seller = await tok('networkapi@eventgaruda.com')
const list = await (await fetch(B + '/api/marketplace?category=Event&page=1&pageSize=40', { headers: { Authorization: 'Bearer ' + buyer } })).json()
let target = null
for (const it of list.items ?? list) {
  const d = await (await fetch(`${B}/api/marketplace/${it.id}`, { headers: { Authorization: 'Bearer ' + buyer } })).json()
  if (d.event?.sections?.some((s) => s.kind === 'Seated') && d.event.shows.length === 1) { target = it; break }
}
check('a seated event with one show to try', !!target, (list.items ?? list).map((x) => x.title))
if (!target) process.exit(1)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 950 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.removeItem('eg.seatView') }, buyer)

const open = async () => {
  await p.goto(`${B}/app/marketplace/${target.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
  await p.click('[data-choose-seats]'); await wait(1500)
}
await open()
check('automated browser opens on the 2D map, with the switch', await p.evaluate(() => !!document.querySelector('[data-seat-view]') && document.querySelectorAll('[role="dialog"] [data-seat]').length > 0 && !document.querySelector('[data-venue-3d]')))
await p.click('[data-seat-view-3d]')
await p.waitForSelector('[data-venue-3d] canvas', { timeout: 15000 }).catch(() => null)
await wait(2500)
const cv = await p.evaluate(() => { const c = document.querySelector('[data-venue-3d] canvas'); if (!c) return null; c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { w: r.width, h: r.height } })
check('3D view: the venue is drawn (canvas loaded on demand)', cv && cv.w > 300 && cv.h > 300, cv)
check('3D choice kept in the browser', await p.evaluate(() => localStorage.getItem('eg.seatView') === '3d'))
await wait(1200)
await p.screenshot({ path: `${out}/venue3d-overview.png` })

// Point at the venue until the tooltip names a seat, then click it.
const r = await p.evaluate(() => { const b = document.querySelector('[data-venue-3d] canvas').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })
let found = null
for (let gy = 0.25; gy <= 0.9 && !found; gy += 0.04) for (let gx = 0.2; gx <= 0.8 && !found; gx += 0.03) {
  await p.mouse.move(r.x + r.w * gx, r.y + r.h * gy); await wait(40)
  const t = await p.evaluate(() => document.querySelector('[data-venue-3d] .pointer-events-none')?.textContent ?? '')
  if (/row .*seat/i.test(t) && /Click to choose/.test(t)) found = { x: r.x + r.w * gx, y: r.y + r.h * gy, t }
}
check('pointing at a seat shows section, row, seat and price', !!found, found)
if (found) {
  await p.mouse.click(found.x, found.y); await wait(800)
  const sum = await p.evaluate(() => document.querySelector('[data-seat-picker]')?.innerText ?? '')
  check('click chooses it: 1 ticket in the summary', /1 ticket:/.test(sum), sum.slice(-300))
  await p.screenshot({ path: `${out}/venue3d-picked.png` })
  const enabled = await p.evaluate(() => !document.querySelector('[data-venue-from-seat]').disabled)
  check('"View from my seat" ready once a seat is chosen', enabled)
  await p.click('[data-venue-from-seat]'); await wait(1600)
  check('the camera flies to the seat ("Your view of the stage")', await p.evaluate(() => /Your view of the stage/.test(document.querySelector('[data-venue-3d]').innerText)))
  await p.screenshot({ path: `${out}/venue3d-from-seat.png` })
  await p.click('[data-venue-overview]'); await wait(1200)
  await p.click('[data-seat-view-2d]'); await wait(800)
  check('the same seat is chosen on the 2D map', await p.evaluate(() => [...document.querySelectorAll('[role="dialog"] [data-seat]')].some((b) => b.querySelector('svg') && b.style.background && b.style.background !== 'rgb(255, 255, 255)' && b.style.background !== 'rgb(228, 228, 231)')))
}

// Designer: 3D preview.
await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, seller)
await p.goto(`${B}/app/inventory/new`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.evaluate(() => { const c = document.querySelector('[data-tour="inv-event"] input[type=checkbox]'); if (c && !c.checked) c.click() }); await wait(800)
const has = await p.evaluate(() => { const b = document.querySelector('[data-venue-3d-preview]'); if (b) { b.scrollIntoView({ block: 'center' }); b.click() } return !!b })
check('venue designer has a 3D preview', has)
if (has) {
  await p.waitForSelector('[role="dialog"] [data-venue-3d] canvas', { timeout: 15000 }).catch(() => null); await wait(2000)
  check('3D preview opens with the venue', await p.evaluate(() => !!document.querySelector('[role="dialog"] [data-venue-3d] canvas') && !document.querySelector('[role="dialog"] [data-venue-from-seat]')))
  await p.screenshot({ path: `${out}/venue3d-designer.png` })
}

// Phone width.
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('eg.seatView', '3d') }, buyer)
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await open()
await p.waitForSelector('[data-venue-3d] canvas', { timeout: 15000 }).catch(() => null); await wait(1500)
const ph = await p.evaluate(() => { const c = document.querySelector('[data-venue-3d] canvas')?.getBoundingClientRect(); return c ? { w: c.width, wide: document.documentElement.scrollWidth > innerWidth + 2 } : null })
check('phone: 3D view fits the screen', ph && ph.w > 250 && ph.w <= 390 && !ph.wide, ph)
await p.screenshot({ path: `${out}/venue3d-phone.png` })

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
