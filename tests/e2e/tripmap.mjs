// Trip maps (24 Nov 2026: "when we see any transfer what was the tour plan in map.. cruise or holiday hub based map view"): a holiday's
// stops as numbered hubs, a cruise's ports, a car listing's transfer routes as hub → spokes; desktop + phone.
// Run on a normally started API with sample data (test servers fill themselves). Usage: node tests/e2e/tripmap.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const seller = await tok('test.premiumplusapi@test.m4t')
let inv = []
for (let i = 0; i < 30; i++) { // test servers add the sample listings a few seconds after start
  inv = await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()
  if (inv.some((x) => x.category === 'Cruise') && inv.some((x) => x.title.startsWith('ALL - Chennai cars'))) break
  await wait(3000)
}
const pick = (cat, f = () => true) => inv.find((i) => i.category === cat && f(i))

// The place look-up behind the maps
const loc = await (await fetch(B + '/api/places/locate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: ['Kochi', 'Penang, Malaysia', 'Heathrow (LHR)', 'Nowhereville'] }) })).json()
check('places are located (cities, ports abroad, airports); unknown stays empty', loc[0].lat && loc[1].lat && loc[2].lat && loc[3].lat == null, loc)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)

const visit = async (name, item, kind, minPoints) => {
  if (!item) { check(`${name}: a listing exists`, false, 'none'); return }
  await p.goto(`${B}/app/marketplace/${item.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
  const r = await p.evaluate((k) => {
    const box = document.querySelector(`[data-trip-map="${k}"]`)
    return box ? { pins: box.querySelectorAll('.leaflet-marker-icon').length, lines: box.querySelectorAll('path.leaflet-interactive').length, hubs: box.querySelectorAll('[data-trip-hubs] li').length, text: box.textContent.slice(0, 200) } : null
  }, kind)
  check(`${name} (${item.title}): trip map with ${minPoints}+ points and lines`, r && r.pins >= minPoints && r.lines >= 1, r)
  await p.evaluate((k) => document.querySelector(`[data-trip-map="${k}"]`)?.scrollIntoView({ block: 'center' }), kind); await wait(500)
  await p.screenshot({ path: `${out}/tripmap-${name}.png` })
}
await visit('holiday', pick('Holidays', (i) => i.title.startsWith('ALL - Kerala')), 'route', 3)
await visit('cruise', pick('Cruise'), 'route', 2)
await visit('car', pick('Car', (i) => i.title.startsWith('ALL - Chennai cars')), 'network', 2)

await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(`${B}/app/marketplace/${pick('Cruise').id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('phone: page with the map fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
