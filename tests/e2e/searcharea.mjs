// Search area (24 Nov 2026: "in the search all products there, why it's flight search"): search icon in the menu, Search opens on the
// product searched last, no "Airline fare requests" tab without such requests, the old /app/flights opens Search → Flights with its query.
// Usage: node tests/e2e/searcharea.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const t = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'globe@demo.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 800 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.removeItem('m4t.searchTab') }, t)
await p.goto(B + '/app/search', { waitUntil: 'networkidle2' }); await wait(1200)
const sel = () => p.evaluate(() => document.querySelector('[data-search-tabs] [aria-selected=true]')?.textContent.trim())
check('first visit opens on Flights', (await sel()) === 'Flights', await sel())
check('no "Airline fare requests" tab without such requests', await p.evaluate(() => !document.body.textContent.includes('Airline fare requests')))
check('menu "Search" has a search icon, not a plane', await p.evaluate(() => { const a = [...document.querySelectorAll('nav a')].find((x) => x.getAttribute('href') === '/app/search'); return !!a && !a.querySelector('.lucide-plane-takeoff') }))
await p.evaluate(() => [...document.querySelectorAll('[data-search-tabs] button')].find((b) => b.textContent.includes('Hotels')).click()); await wait(800)
await p.goto(B + '/app/search', { waitUntil: 'networkidle2' }); await wait(1000)
check('Search opens on the product searched last (Hotels)', (await sel()) === 'Hotels', await sel())
await p.screenshot({ path: `${out}/searcharea.png` })
const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10)
await p.goto(`${B}/app/flights?trip=OneWay&legs=DEL-BOM-${day}&pax=1-0-0`, { waitUntil: 'networkidle2' }); await wait(1200)
check('old /app/flights opens Search → Flights with the route kept', p.url().includes('/app/search') && p.url().includes('cat=Airline') && p.url().includes('DEL-BOM') && (await sel()) === 'Flights', p.url())
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
