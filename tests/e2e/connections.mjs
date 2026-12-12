// Connecting flights (owner, 26 Nov 2026: "build the connection section; need stops, at least 2 connections"): the listing form's
// Connections section (add / remove up to 3, Fill per connection, layover text, Stops read-only), flight search ("1 stop · DXB 2h 15m",
// flight details with every leg, Stops and Via airport filters), the listing page journey; desktop and 390 px; no page errors.
// Run on an API with sample data (the all-products seller's "ALL - DEL → SIN via DXB"). Usage: node tests/e2e/connections.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'); const buyer = await login('test.basic@test.m4t')
const listings = await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()
const sample = listings.find((i) => i.title.startsWith('ALL - DEL → SIN via DXB'))
check('sample connecting listing is there', !!sample, listings.map((i) => i.title).filter((t) => t.includes('→')))
const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10) }

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
/** Sets a React input (found by selector, or by its label text inside a container) and fires the input event. */
const setVal = (sel, value, label) => p.evaluate((s, v, l) => {
  const scope = document.querySelector(s); if (!scope) return false
  const el = l ? [...scope.querySelectorAll('input')].find((i) => (i.labels?.[0]?.textContent ?? '').trim().startsWith(l)) : scope
  if (!el) return false
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}, sel, value, label)
const count = (sel) => p.evaluate((s) => document.querySelectorAll(s).length, sel)
const text = (sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)

// ---- New listing: Connections section ----
await as(seller, '/app/inventory/new')
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Airline')?.click()); await wait(600)
check('Connections section on an airline listing (Non-stop)', (await text('[data-connections="out"] [data-stops]')) === 'Non-stop', await text('[data-connections="out"]'))
await setVal('main', 'New Delhi (DEL)', 'From'); await setVal('main', 'Singapore (SIN)', 'To')
await setVal('main', d(22), 'Departure date')
await setVal('[data-flight-no] input', 'EK 511')
await setVal('main', '04:15', 'Departure time'); await setVal('main', '20:10', 'Arrival time')
for (let k = 0; k < 3; k++) { await p.click('[data-add-connection]'); await wait(200) }
check('add up to 3 connections (then the Add button goes)', (await count('[data-connection]')) === 3 && (await count('[data-add-connection]')) === 0, await count('[data-connection]'))
check('Stops follows the connections (3 stops, read-only)', await p.evaluate(() => document.querySelector('[data-stops-readonly]')?.readOnly && document.querySelector('[data-stops-readonly]')?.value === '3 stops'))
await p.click('[aria-label="Remove connection 3"]'); await wait(150); await p.click('[aria-label="Remove connection 2"]'); await wait(300)
check('remove connections: 1 left, 1 stop', (await count('[data-connection]')) === 1 && (await text('[data-connections="out"] [data-stops]')) === '1 stop')
await setVal('[data-conn-flight]', 'EK 354')
await p.evaluate(() => document.querySelector('[data-conn-fill]')?.click()); await wait(1500)
const filled = await p.evaluate(() => ({ msg: document.querySelector('[data-connection="1"]')?.textContent?.slice(0, 400), via: document.querySelector('[data-connection="1"] input[role="combobox"]')?.value, dep: document.querySelector('[data-connection="1"] input[data-conn-depart]')?.value }))
check('Fill on the connection: via airport and take-off time from an earlier listing (DXB, 08:50)', filled.via === 'Dubai (DXB)' && filled.dep === '08:50', filled)
await setVal('[data-connection="1"] input[data-conn-arrive]', '06:35'); await wait(1800)
const lay = await text('[data-layover-text]')
check('layover worked out: "Layover 2h 15m in Dubai (DXB)"', /Layover 2h 15m in Dubai \(DXB\)/.test(lay ?? ''), lay)
check('whole journey shown with both flights', (await count('[data-journey-ok] [data-leg]')) === 2 && /13h 25m/.test((await text('[data-journey-ok]')) ?? ''), await text('[data-journey-ok]'))
check('checklist has the Connections item', (await count('[data-check="connections"]')) === 1)
await setVal('[data-connection="1"] input[data-conn-depart]', '06:45'); await wait(1800)
check('a 10-minute layover is flagged', /under 30 minutes/.test((await text('[data-journey-error]')) ?? ''), await text('[data-journey-error]'))
await p.screenshot({ path: `${out}/connections-form.png`, fullPage: false })
await p.click('[data-nonstop]'); await wait(300)
check('"Make it non-stop" clears them (Stops editable again)', (await count('[data-connection]')) === 0 && (await count('[data-stops-readonly]')) === 0)

// ---- Edit the sample listing: connections loaded ----
if (sample) {
  await as(seller, `/app/inventory/${sample.id}`); await wait(1500)
  check('edit: the saved connection is loaded with its layover', (await count('[data-connection]')) === 1 && /2h 15m/.test((await text('[data-layover-text]')) ?? ''), await text('[data-connections="out"]'))
}

// ---- Flight search ----
const url = `/app/search?cat=Airline&trip=OneWay&legs=DEL-SIN-${d(22)}&pax=1-0-0&cabin=Economy`
for (const w of [1366, 390]) {
  await as(buyer, url, w); await wait(1500)
  const sums = await p.evaluate(() => [...document.querySelectorAll('[data-stops-summary]')].map((e) => e.textContent))
  check(`${w}px: result shows "1 stop · DXB 2h 15m"`, sums.includes('1 stop · DXB 2h 15m'), sums)
  if (w < 500) await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Filters')?.click())
  await wait(300)
  await p.evaluate(() => document.querySelector('[data-flight-details]')?.click()); await wait(400)
  check(`${w}px: flight details list both flights and the layover`, (await count('[data-journey] [data-leg]')) >= 2 && (await count('[data-journey] [data-layover]')) >= 1)
  check(`${w}px: Via airport filter lists DXB`, /DXB/.test((await text('[data-via-filter]')) ?? ''), await text('[data-via-filter]'))
  check(`${w}px: page fits the screen`, (await p.evaluate(() => document.documentElement.scrollWidth)) <= w, await p.evaluate(() => document.documentElement.scrollWidth))
  if (w > 500) {
    await p.screenshot({ path: `${out}/connections-search.png` })
    // Stops filter: untick "1 stop" → the connecting flight goes.
    await p.evaluate(() => [...document.querySelectorAll('[data-stops-filter] label')].find((l) => l.textContent.trim() === '1 stop')?.querySelector('input')?.click()); await wait(300)
    const after = await p.evaluate(() => [...document.querySelectorAll('[data-stops-summary]')].map((e) => e.textContent))
    check('Stops filter: without "1 stop" the connecting flight is hidden', !after.some((s) => s.startsWith('1 stop')), after)
    await p.evaluate(() => [...document.querySelectorAll('[data-stops-filter] label')].find((l) => l.textContent.trim() === '1 stop')?.querySelector('input')?.click()); await wait(300)
    await p.evaluate(() => [...document.querySelectorAll('[data-via-filter] label')].find((l) => l.textContent.includes('DXB'))?.querySelector('input')?.click()); await wait(300)
    const via = await p.evaluate(() => [...document.querySelectorAll('[data-stops-summary]')].map((e) => e.textContent))
    check('Via filter DXB: only flights via Dubai', via.length >= 1 && via.every((s) => s.includes('DXB')), via)
  } else await p.screenshot({ path: `${out}/connections-search-phone.png` })
}

// ---- Listing page ----
if (sample) {
  for (const w of [1366, 390]) {
    await as(buyer, `/app/marketplace/${sample.id}`, w); await wait(800)
    check(`${w}px: listing page shows the journey (2 flights, layover)`, (await count('[data-listing-journey] [data-leg]')) === 2 && (await count('[data-listing-journey] [data-layover]')) === 1)
    check(`${w}px: listing page fits`, (await p.evaluate(() => document.documentElement.scrollWidth)) <= w)
  }
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
