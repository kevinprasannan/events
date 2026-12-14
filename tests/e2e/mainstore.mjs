// Main site sells every organiser's events (14 Dec 2026: the customer buys on EventGaruda, the organiser issues the ticket and is paid into
// its own gateway, EventGaruda is the technical partner, no handshakes). A visitor (no login) searches, clicks "Buy tickets", picks seats,
// pays with the organiser's test gateway and gets e-tickets; an organiser without its own gateway is "not on sale online yet".
// Normal API with sample data (the demo organisers get a test gateway). Usage: node tests/e2e/mainstore.mjs <outDir> [base]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 1000 })
const clickText = (sel, text) => p.evaluate((s, t) => { const b = [...document.querySelectorAll(s)].find((x) => x.textContent.trim().includes(t) && !x.disabled); if (b) { b.click(); return true } return false }, sel, text)

// 1. Search: every event, a "Buy tickets" button, no login needed.
const res = await (await fetch(B + '/api/public/search/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()
check('public search lists events with their organiser', res.events.length >= 3 && !res.teaser && res.events.every((e) => e.sellerId), { n: res.events.length, teaser: res.teaser })
await p.goto(B + '/search?cat=Event', { waitUntil: 'networkidle2' }); await wait(1500)
check('search page: Buy tickets, no "Log in to book"', await p.evaluate(() => document.body.innerText.includes('Buy tickets') && !document.body.innerText.includes('Log in to book')))
const seated = res.events.find((e) => e.title.startsWith('The Big Laugh')) ?? res.events[0]
await p.goto(`${B}/events/eg-${seated.sellerId}/item/${seated.inventoryId}?show=${seated.shows[0].showId}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('event page on the main site names the organiser as the issuer', await p.$('[data-issued-by]') != null && await p.$('[data-main-store]') != null)
check('the main site header is still there', await p.evaluate(() => !!document.querySelector('header')))

// 2. Pick two free seats, fill in the guest, book and pay (test gateway).
const seats = await p.$$eval('button[data-seat]:not([disabled])', (b) => b.slice(0, 2).map((x) => x.getAttribute('data-seat')))
for (const s of seats) { await p.click(`button[data-seat="${s}"]`); await wait(250) }
await p.type('input[placeholder^="Guest 1"]', 'Asha Customer')
await p.type('#book-box input[type=email]', 'asha.customer@example.com')
await p.type('#book-box input[type=tel]', '9876543210')
await wait(1500)
const total = await p.evaluate(() => document.querySelector('#book-box')?.innerText.match(/Total\s*([^\n]+)/)?.[1] ?? '')
check('two seats picked and a total shown', seats.length === 2 && total.length > 0, { seats, total })
await p.click('#book-box button[type=submit]'); await wait(2500)
await clickText('button', 'Pay'); await wait(1500)
await clickText('button', '(test)'); await wait(3000)
check('after paying: the booking page', /\/events\/eg-\d+\/booking\/WEB/.test(p.url()), p.url())
await wait(1500)
const tickets = await p.$$eval('a[href^="/ticket/"]', (a) => a.length)
check('e-tickets on the booking page', tickets >= 2, { tickets })
await p.screenshot({ path: `${out}/mainstore-booking.png`, fullPage: true })

// 3. An organiser without its own gateway: not on sale online.
const ref = new URL(p.url()).pathname.split('/').pop()
const order = await (await fetch(`${B}/api/sites/eg-${seated.sellerId}/orders/${ref}?email=asha.customer@example.com`)).json()
check('the order is paid', order.paid === true && order.status === 'Confirmed', { paid: order.paid, status: order.status })
const buyer = await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'buyer@eventgaruda.com', password: 'Demo@1234' }) })).json()
const noGw = await (await fetch(`${B}/api/sites/eg-${buyer.user.id}`)).json().catch(() => ({}))
check('an account without its own gateway: no online payment', noGw.onlinePayment === false, noGw)

check('no page errors', errs.length === 0, errs)
await br.close()
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL OK')
