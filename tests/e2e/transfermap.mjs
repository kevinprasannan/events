// Car / transfer search with the map (23 Nov 2026): pick the drop on the map, search, see the route map, km and approximate fares.
// Agent portal, public search, phone width. Usage: node tests/e2e/transfermap.mjs [outDir]
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const globe = await tok('globe@demo.m4t')

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage(); const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewport({ width: 1440, height: 1000 })
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, globe)

const field = (label) => page.evaluateHandle((l) => [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(l))?.control ?? [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(l))?.querySelector('input'), label)
async function runSearch(tag) {
  const p = (await field('Pickup')).asElement()
  await p.click({ clickCount: 3 }); await p.type('Goa Mopa Airport (GOX)'); await page.keyboard.press('Escape'); await wait(300)
  // Drop: picked on the map (Calangute area).
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Pick drop on map')).click()); await wait(1500)
  const box = await (await page.$('[data-map-picker]')).boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(400)
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('Use this point')).click()); await wait(1500)
  const drop = await page.evaluate(() => [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith('Drop'))?.parentElement?.querySelector('input')?.value ?? '')
  check(`${tag}: the picked point fills the drop`, /Pinned|,/.test(drop) && !drop.includes('@'), drop)
  await page.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].find((b) => b.textContent.includes('Search')).click()); await wait(3500)
  const r = await page.evaluate(() => ({ km: document.querySelector('[data-trip-km]')?.textContent ?? '', approx: document.querySelectorAll('[data-approx] li').length, map: document.querySelector('[data-route-map]')?.getAttribute('data-route-map'), markers: document.querySelectorAll('[data-route-map] .leaflet-marker-icon').length }))
  check(`${tag}: km and time shown`, /about \d+ km/.test(r.km), r)
  check(`${tag}: approximate fares per vehicle type`, r.approx >= 3, r)
  check(`${tag}: route map with pickup and drop`, r.map === 'google' || r.markers === 2, r)
}

await page.goto(BASE + '/app/search?cat=Transfer', { waitUntil: 'networkidle2' }); await wait(1000)
await runSearch('agent')
await page.screenshot({ path: `${out}/transfer-map-agent.png` })

// Public search (logged out)
await page.evaluate(() => localStorage.removeItem('m4t.token'))
await page.goto(BASE + '/search?cat=Transfer', { waitUntil: 'networkidle2' }); await wait(1000)
await runSearch('public')
await page.screenshot({ path: `${out}/transfer-map-public.png` })

// Phone
await page.evaluate((t) => localStorage.setItem('m4t.token', t), globe)
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await page.goto(BASE + '/app/search?cat=Transfer', { waitUntil: 'networkidle2' }); await wait(1000)
await runSearch('phone')
check('phone: page not wider than the screen', await page.evaluate(() => document.documentElement.scrollWidth <= 390), await page.evaluate(() => document.documentElement.scrollWidth))
await page.screenshot({ path: `${out}/transfer-map-phone.png`, fullPage: true })
check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
