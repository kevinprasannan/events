// Own stock on Buy (owner, 24 Nov 2026: "why my stock not able issue / show on buy in marketplace"; "if I put my inventory because I'm
// seller I can book a ticket for myself or my walk-in customer"): the Marketplace and Search also list the agency's own active stock
// ("Your listing" / "Your stock", "★ My own stock" in the supplier filter); booking it is in-house: confirmed at once, no payment.
// Outside callers without the portal's flag see no change. Run on a normally started API with sample data.
// Usage: node tests/e2e/ownstock.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json())
const { token: seller, user } = await login('test.premiumplusapi@test.m4t')
const get = async (path, own) => (await fetch(B + '/api' + path, { headers: { Authorization: 'Bearer ' + seller, ...(own ? { 'X-M4T-Own': '1' } : {}) } })).json()

const plain = await get('/marketplace?page=1&pageSize=60', false)
const withOwn = await get('/marketplace?page=1&pageSize=60', true)
const ownPlain = (plain.items ?? []).filter((i) => i.seller.id === user.id).length
const ownShown = (withOwn.items ?? []).filter((i) => i.seller.id === user.id && i.access === 'own').length
check('API without the flag: own stock not listed (no change for outside callers)', ownPlain === 0, ownPlain)
check('with the flag: own stock listed as "own"', ownShown > 0, ownShown)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)

await p.goto(`${B}/app/marketplace`, { waitUntil: 'networkidle2' }); await wait(1500)
const own = await p.evaluate(() => [...document.querySelectorAll('[data-supplier-filter] option')].find((o) => o.textContent.includes('My own stock'))?.value)
check('Marketplace supplier filter has "★ My own stock"', !!own, own)
await p.select('[data-supplier-filter]', own); await wait(1500)
const cards = await p.evaluate(() => ({ n: document.querySelectorAll('main a.card').length, yours: [...document.querySelectorAll('main a.card')].filter((c) => c.textContent.includes('Your listing')).length }))
check('Marketplace shows my own listings, tagged "Your listing"', cards.n > 0 && cards.yours === cards.n, cards)
await p.screenshot({ path: `${out}/own-market.png` })

await p.goto(`${B}/app/search?cat=Helicopter`, { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => { for (const sel of document.querySelectorAll('main form select')) { const o = [...sel.options].find((x) => /Kodaikanal/.test(x.textContent)) ?? [...sel.options].find((x) => x.value); if (o) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) } } }); await wait(500)
await p.evaluate(() => { for (const sel of document.querySelectorAll('main form select')) { if (!sel.value) { const o = [...sel.options].find((x) => x.value); if (o) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) } } } }); await wait(300)
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /^Search/.test(b.textContent.trim()))?.click()); await wait(2500)
const sr = await p.evaluate(() => ({ text: document.querySelector('main')?.innerText ?? '', opts: [...document.querySelectorAll('[data-supplier-filter] option')].map((o) => o.textContent) }))
check('Search shows my own helicopter as "Your stock"', /Your stock/.test(sr.text), sr.opts)
check('...and the supplier filter marks it as my own stock', sr.opts.some((o) => o.includes('(my own stock)')), sr.opts)
await p.screenshot({ path: `${out}/own-search.png` })
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Select')?.click()); await wait(1800)
const form = await p.evaluate(() => { const d = document.querySelector('[role="dialog"]'); return { open: !!d, url: location.pathname, text: (d?.innerText ?? document.querySelector('main')?.innerText ?? '').slice(0, 300) } })
check('Select opens the booking form for my own stock', form.open || /marketplace\/\d+/.test(form.url), form)
await p.screenshot({ path: `${out}/own-book.png` })

// Book my own listing for a walk-in customer: in-house, confirmed at once, nothing to pay
const heli = (withOwn.items ?? []).find((i) => i.access === 'own' && i.category === 'Helicopter') ?? (await get('/inventory')).find((i) => i.category === 'Helicopter')
const r = await fetch(B + '/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + seller, 'X-M4T-Own': '1' },
  body: JSON.stringify({ inventoryId: heli.id, quantity: 1, travelDate: (heli.startDate ?? '').slice(0, 10) || null, travellers: [{ name: 'Walk-in Guest', age: 35 }], customerName: 'Walk-in Guest', customerPhone: '+91 90000 00009', notes: null }) })
const b = await r.json()
check('booking my own stock for a walk-in customer: confirmed at once, nothing to pay', r.status === 200 && b.status === 'Confirmed' && b.paymentMethod === 'InHouse', [r.status, b.status, b.paymentMethod, b.message])
// Flight: the seller books its own SQ 511 from flight search (the case reported on 24 Nov 2026)
await p.goto(`${B}/app/search?cat=Airline`, { waitUntil: 'networkidle2' }); await wait(1200)
const sq = (await get('/inventory')).find((i) => i.category === 'Airline' && /SQ 511/.test(i.title))
const fr = await fetch(B + '/api/flights/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + seller, 'X-M4T-Own': '1' },
  body: JSON.stringify({ tripType: 'OneWay', legs: [{ from: 'BLR', to: 'SIN', date: '2026-12-19' }], adults: 1, children: 0, infants: 0, cabin: null }) }).then((r) => r.json())
const offer = fr.legs?.[0]?.flights?.flatMap((f) => f.offers).find((o) => o.offerId === `inv:${sq.id}`)
check('flight search: my own SQ 511 is "Your stock"', offer?.how === 'Own', offer)
const fb = await fetch(B + '/api/flights/book', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + seller, 'X-M4T-Own': '1' },
  body: JSON.stringify({ legs: [{ offerId: offer?.offerId, date: '2026-12-19' }], adults: 1, children: 0, infants: 0, payOnCredit: false, travellers: [{ name: 'Walk-in Guest', age: 35 }], customerName: 'Walk-in Guest', customerPhone: '+91 90000 00009', notes: null }) })
const fbr = await fb.json()
check('flight: the seller books its own fare, confirmed at once', fb.status === 200 && fbr[0]?.status === 'Confirmed', [fb.status, fbr])
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
