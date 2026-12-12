// Products in the order the market needs them (owner, 25 Nov 2026: "rearrange product order, market needs, on all the areas"): the Search
// tabs, the Marketplace product filter, the listing form and admin's "What the public sees" follow Flights, Hotels, Holidays, (Transfers),
// Visa, Activities, Sightseeing, Insurance, Car, Bus, Rail, Cruise, Events, MICE, Charter, Helicopter; Airport services (26 Nov 2026) right after
// Holidays (tab between Holidays and Transfers). Run on a normally started API.
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const ORDER = ['Airline', 'Hotel', 'Holidays', 'AirportService', 'Visa', 'Activity', 'Sightseeing', 'Insurance', 'Car', 'Bus', 'Rail', 'Cruise', 'Event', 'Mice', 'Charter', 'Helicopter']
const inOrder = (list) => { const idx = list.map((k) => ORDER.indexOf(k)).filter((i) => i >= 0); return idx.length >= 10 && idx.every((v, i) => i === 0 || v > idx[i - 1]) }
const seller = await login('test.premiumplusapi@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const pv = await (await fetch(B + '/api/admin/public-view', { headers: { Authorization: 'Bearer ' + admin } })).json().catch(() => null)
if (pv?.categories) check('server: "What the public sees" in market order', inOrder(pv.categories.map((c) => c.category)), pv.categories.map((c) => c.category))

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage()
const as = async (url) => {
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, seller)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
await as('/app/search?cat=Airline')
const tabs = await p.evaluate(() => [...document.querySelectorAll('[role=tab], button')].map((b) => b.textContent.trim()).filter((t) => ['Flights', 'Hotels', 'Holidays', 'Airport services', 'Transfers', 'Visa', 'Activities', 'Sightseeing', 'Insurance', 'Car', 'Bus', 'Rail', 'Cruise', 'Events', 'MICE', 'Charter', 'Helicopter'].includes(t)))
const want = ['Flights', 'Hotels', 'Holidays', 'Airport services', 'Transfers', 'Visa', 'Activities', 'Sightseeing', 'Insurance', 'Car', 'Bus', 'Rail', 'Cruise', 'Events', 'MICE', 'Charter', 'Helicopter']
check('Search tabs: Flights, Hotels, Holidays, Airport services, Transfers, Visa ... MICE, Charter, Helicopter', JSON.stringify(tabs.slice(0, 17)) === JSON.stringify(want), tabs)
await as('/app/inventory/new')
const opts = await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'Mice')); return s ? [...s.options].map((o) => o.value).filter(Boolean) : [] })
const tiles = opts.length ? opts : await p.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()))
check('listing form: products in market order', inOrder(opts.length ? opts : tiles.map((t) => ({ Airline: 'Airline', Hotel: 'Hotel', Holidays: 'Holidays', Visa: 'Visa', 'Airport services': 'AirportService', Activity: 'Activity', Sightseeing: 'Sightseeing', Insurance: 'Insurance', Car: 'Car', Bus: 'Bus', Rail: 'Rail', Cruise: 'Cruise', Events: 'Event', MICE: 'Mice', Charter: 'Charter', Helicopter: 'Helicopter' })[t]).filter(Boolean)), opts.length ? opts : tiles.slice(0, 40))
await as('/app/marketplace')
const mk = await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'Charter')); return s ? [...s.options].map((o) => o.value).filter(Boolean) : [...document.querySelectorAll('button, a')].map((b) => b.textContent.trim()) })
check('Marketplace product filter in market order', inOrder(mk.map((t) => ({ Airline: 'Airline', Hotel: 'Hotel', Holidays: 'Holidays', Visa: 'Visa', 'Airport services': 'AirportService', Activity: 'Activity', Sightseeing: 'Sightseeing', Insurance: 'Insurance', Car: 'Car', Bus: 'Bus', Rail: 'Rail', Cruise: 'Cruise', Events: 'Event', Event: 'Event', MICE: 'Mice', Mice: 'Mice', Charter: 'Charter', Helicopter: 'Helicopter' })[t]).filter(Boolean)), mk.slice(0, 40))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
