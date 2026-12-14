// Child tickets + group entry on screen (13 Dec 2026): the booking window's Adult / Child switch on a chosen seat (the price drops), the
// child-price line on the event page, the group ticket card + CHILD badge on the booking's tickets, the public group ticket page, and the
// gate: a group code lists who to tick, part of the group is admitted, a late child shows CHILD; designer fields; 390 px.
// Normal API with sample data (Development), frontend built. Usage: node tests/e2e/childgate.mjs <outDir> [base]
import puppeteer from 'puppeteer-core'
import * as ev from './_evkit.mjs'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return [r.status, x ? JSON.parse(x) : null] }
const login = async (i) => (await call('POST', '/auth/login', null, { identifier: i, password: 'Demo@1234' }))[1].token
const seller = await login('networkapi@eventgaruda.com'), buyer = await login('starter@eventgaruda.com')

const info = ev.eventInfo({ price: 1000 })
info.sections[0].childPrice = 800; info.sections[1].childPrice = 500; info.entry = 'Both'; info.childAge = 12
const listing = await ev.create(seller, `TEST - Family gate show ${Date.now() % 1e6}`, { event: info })
check('family event created', !!listing?.id, listing)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'side'); if (t) localStorage.setItem('m4t.token', t) }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
const total = () => p.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); return Number((d?.querySelector('[data-footer-total]')?.textContent ?? '').replace(/[^\d.]/g, '')) || 0 })

// ---- event page + booking window ----
await go(`/app/marketplace/${listing.id}`, buyer)
check('event page shows the child price per section', await p.$$eval('[data-child-price-view]', (x) => x.length === 2 && x[0].textContent.includes('Child (under 12)')))
await go(`/app/marketplace/${listing.id}?book=1`, buyer)
const seatIds = await p.evaluate(() => [...[...document.querySelectorAll('[role=dialog]')].pop().querySelectorAll('button[data-seat]:not([disabled])')].slice(0, 2).map((b) => b.getAttribute('data-seat')))
for (const id of seatIds) { await p.evaluate((x) => [...document.querySelectorAll('[role=dialog]')].pop().querySelector(`button[data-seat="${x}"]`)?.click(), id); await wait(700) }
await wait(1000)
const adultTotal = await total()
check('two seats chosen, each with an Adult / Child switch', (await p.$$('[data-child-toggle]')).length === 2 && adultTotal > 0, { adultTotal })
await p.click('[data-child-toggle]'); await wait(1500)
const childTotal = await total()
check('switching one to Child lowers the total (1,530 + 816 vs 3,060)', childTotal > 0 && Math.abs(childTotal / adultTotal - (1500 + 800) / 3000) < 0.01, { adultTotal, childTotal })
check('the note explains child tickets', await p.$eval('[data-child-note]', (x) => x.textContent.includes('under 12')).catch(() => false))
await p.screenshot({ path: `${out}/child-book.png` })

// Place the booking through the API with the same choice (the window's submit is covered by other suites).
const [r1, day] = await ev.rate(buyer, listing.id, 1)
const seats = await (async () => { const [, t] = await call('GET', `/marketplace/${listing.id}/event-seats?show=${r1.event.showId}`, buyer); return ['A-D1', 'A-D2', 'A-D3'].filter((s) => !t.taken.includes(s)) })()
const [st, bk] = await call('POST', '/bookings', buyer, { inventoryId: listing.id, quantity: 3, travelDate: day, customerName: 'Ravi Family', customerPhone: '9000000084', notes: null, payDirect: false,
  travellers: [{ name: 'Ravi' }, { name: 'Meera' }, { name: 'Anu' }], rate: { optionId: 'event', guided: false, extras: [], event: { showId: r1.event.showId, seats, standing: {}, childSeats: [seats[2]] } } })
check('family booking confirmed', st < 300 && bk.status === 'Confirmed', [st, bk?.message ?? bk?.status])
const [, tix] = await call('GET', `/events/bookings/${bk.id}/tickets`, buyer)
const group = tix[0].groupCode

await go(`/app/trips?booking=${bk.id}`, buyer)
await wait(1500)
check('booking window: group ticket card and a CHILD badge', await p.evaluate(() => !!document.querySelector('[data-group-ticket]') && !!document.querySelector('[data-ticket-child]')))
await p.screenshot({ path: `${out}/child-tickets.png` })

await go(`/ticket/${group}`)
check('public group ticket page: 3 people, 1 child, valid', await p.evaluate(() => { const x = document.querySelector('[data-group-ticket-page]'); return !!x && x.textContent.includes('3 people') && x.textContent.includes('Child (under 12)') && x.textContent.includes('VALID') }))
await p.screenshot({ path: `${out}/child-group-page.png`, fullPage: true })

// ---- the gate ----
await go('/app/events/checkin', seller)
await p.select('select', String(listing.id)); await wait(1200)
await p.type('input[aria-label="Ticket code"]', group); await p.keyboard.press('Enter'); await wait(1500)
check('group code scanned: GROUP with 3 to tick, all ticked', await p.evaluate(() => document.querySelector('[data-checkin-result]')?.getAttribute('data-checkin-result') === 'choose' && document.querySelectorAll('[data-checkin-tick]:checked').length === 3))
check('the gate box keeps the focus for the next scan', await p.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Ticket code'))
// the child (last) arrives late: untick it
await p.evaluate(() => { const t = [...document.querySelectorAll('[data-checkin-tick]')].pop(); t.click() }); await wait(300)
await p.screenshot({ path: `${out}/child-gate-choose.png` })
await p.click('[data-checkin-admit]'); await wait(1500)
check('2 admitted, 1 still to come', await p.evaluate(() => { const r = document.querySelector('[data-checkin-result]'); return r?.getAttribute('data-checkin-result') === 'admit' && r.textContent.includes('ADMIT 2') && r.textContent.includes('1 still to come') }))
await p.type('input[aria-label="Ticket code"]', tix.find((t) => t.child).code); await p.keyboard.press('Enter'); await wait(1500)
check('the late child: ADMIT with a big CHILD (under 12)', await p.evaluate(() => document.querySelector('[data-checkin-result]')?.getAttribute('data-checkin-result') === 'admit' && document.querySelector('[data-checkin-child]')?.textContent.includes('Child (under 12)')))
check('attendance shows adults and children apart', await p.$eval('[data-show-children]', (x) => x.textContent.includes('children 1 / 1')).catch(() => false))
await p.screenshot({ path: `${out}/child-gate-admit.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await wait(600)
check('gate page fits a 390 px phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
await p.setViewport({ width: 1440, height: 900 })

// ---- designer ----
await go('/app/inventory/new', seller)
await p.evaluate(() => { const c = document.querySelector('[data-tour="inv-event"] input[type=checkbox]'); if (c && !c.checked) c.click() }); await wait(1000)
check('designer: child price per section, child age and entry at the gate', await p.evaluate(() => !!document.querySelector('[data-child-price]') && !!document.querySelector('[data-child-age]') && !!document.querySelector('[data-entry-mode]')))

check('no page errors', errs.length === 0, errs)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
