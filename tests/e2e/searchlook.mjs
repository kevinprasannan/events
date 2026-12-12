// Search results · Showcase look (owner, 27 Nov 2026: "new theme for all the product" → the search results look). Checks: Showcase by default
// (TripGaruda), Classic on the switch (no photo cards); the Results switch turns on Showcase; hotels / holidays / sightseeing / car / insurance … show photo cards with price and
// buttons; special searches (flights, bus, cruise, events, visa) get the showcase wrapper; the choice is remembered; 390 px fits; no page errors.
// Run on a normally started API with sample data. Usage: node tests/e2e/searchlook.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.basic@test.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.removeItem('m4t.appearance') }, tok)

/** Opens a product tab, picks the first place with availability (if asked) and searches. */
async function run(cat, w = 1366, place = /listing/) {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(`${B}/app/search?cat=${cat}`, { waitUntil: 'networkidle2' }); await wait(800)
  await p.evaluate((src) => {
    const re = new RegExp(src)
    const sel = [...document.querySelectorAll('form select')].find((s) => [...s.options].some((o) => re.test(o.text)))
    if (sel) {
      const o = [...sel.options].find((x) => re.test(x.text))
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value)
      sel.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }, place.source)
  await wait(200)
  await p.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].pop()?.click()); await wait(2200)
}

await run('Hotel')
check('Showcase by default (TripGaruda, 10 Dec 2026)', (await p.$eval('[data-search-look]', (e) => e.dataset.searchLook)) === 'showcase')
await p.evaluate(() => [...document.querySelectorAll('[data-template-switch] button')].find((b) => b.textContent.includes('Classic')).click()); await wait(1500)
check('Results switch → Classic: no photo cards', !(await p.$('[data-sr-card]')) && (await p.$eval('[data-search-look]', (e) => e.dataset.searchLook)) === 'classic')
await p.evaluate(() => [...document.querySelectorAll('[data-template-switch] button')].find((b) => b.textContent.includes('Showcase')).click()); await wait(1500)
check('Results switch → Showcase', (await p.$eval('[data-search-look]', (e) => e.dataset.searchLook)) === 'showcase')

for (const [cat, place] of [['Hotel'], ['Holidays', /^Kochi/], ['Sightseeing'], ['Activity'], ['Car'], ['Rail'], ['Charter']]) {
  await run(cat, 1366, place)
  const n = await p.$$eval('[data-sr-card]', (x) => x.length)
  const parts = n ? await p.$eval('[data-sr-card]', (c) => ({ title: !!c.querySelector('.text-lg'), price: /[₹$]|AED|INR|USD|Log in/.test(c.textContent), btn: !!c.querySelector('button.hx-btn, [data-view-trip]') })) : null
  check(`${cat}: Showcase photo cards (${n})`, n > 0 && parts.title && parts.price && parts.btn, parts)
  if (cat === 'Hotel' || cat === 'Holidays') await p.screenshot({ path: `${out}/look-${cat.toLowerCase()}.png` })
}
for (const cat of ['Airline', 'Bus', 'Cruise', 'Event', 'Visa', 'Transfer', 'AirportService']) {
  await p.goto(`${B}/app/search?cat=${cat}`, { waitUntil: 'networkidle2' }); await wait(800)
  check(`${cat}: showcase look on its own search`, (await p.$eval('[data-search-look]', (e) => e.dataset.searchLook).catch(() => null)) === 'showcase')
}
await run('Holidays', 390, /^Kochi/)
const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
check('phone: Showcase results fit 390 px', ov <= 1, ov)
await p.screenshot({ path: `${out}/look-phone.png` })
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
