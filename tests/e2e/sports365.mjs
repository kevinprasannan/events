// Sports Events 365 inside Search → Events (owner, 26 Nov 2026: "New product Sports 365, it looks like event, integrate with the same search as
// events"): the All events / Sports switch, the Sports filters from Sports Events 365's own lists (sport → tournament → team, country → city),
// live events mixed with the agencies' own sports events, the booking window (ticket categories, splits, one ticket holder per ticket with
// nationality + date of birth + passport when asked, total), the order box on the booking, the admin section "MP4's Sports Events 365 account"
// on Supplier APIs (Test connection, secrets never shown) and the phone width (390 px).
// Start the API with Sports365__Simulated=true (or a development server without a Sports Events 365 login), Payments__Provider=Simulated and
// sample data. Turns MP4's account on for the test and off again.
// Usage: node tests/e2e/sports365.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), buyer = await login('test.basic@test.m4t')
const req = (m, url, tok, body) => fetch(B + '/api' + url, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })
const settings = await (await req('GET', '/admin/supplier-apis/settings', admin)).json()
settings.enabled = true
for (const t of settings.types) if (t.code === 'SPORTS365') t.enabled = true
await req('PUT', '/admin/supplier-apis/settings', admin, settings)
const mp4 = await req('PUT', '/admin/sports365/mp4', admin, { enabled: true, environment: 'Test', marginPercent: 10, marginFixed: 0, username: 'e2e-user', password: 'e2e-secret-pass', apiKey: 'e2e-secret-key' })
check('admin switches on MP4\'s Sports Events 365 account', mp4.ok, mp4.status)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
/** Picks an option of a filter drop-down by its text. */
const pick = async (filter, text) => {
  const v = await p.evaluate((f, t) => [...document.querySelectorAll(`select[data-filter="${f}"] option`)].find((o) => o.textContent.trim() === t)?.value ?? null, filter, text)
  if (v == null) return false
  await p.select(`select[data-filter="${filter}"]`, v); await wait(1200)
  return true
}
const cards = () => p.evaluate(() => ({ live: document.querySelectorAll('[data-sports-live]').length, own: document.querySelectorAll('[data-event-own]').length,
  titles: [...document.querySelectorAll('[data-sports-live] h3, [data-event-own] h3')].map((h) => h.textContent) }))

await as(buyer, '/app/search?cat=Event')
check('Events search has the All events / Sports switch', !!(await p.$('[data-sports-switch] [data-mode="sports"]')))
const allMode = await cards()
check('All events: live sports events mixed with the agencies\' own events', allMode.live >= 5 && allMode.own >= 1, allMode)
await p.click('[data-sports-switch] [data-mode="sports"]'); await wait(1500)
check('Sports filters: sport, tournament, team, country, city, dates', await p.evaluate(() => ['sport', 'tournament', 'team', 'country', 'city'].every((f) => !!document.querySelector(`select[data-filter="${f}"]`))))
const sportsMode = await cards()
check('Sports: live events + the agencies\' own sports event (cricket club final)', sportsMode.live >= 5 && sportsMode.titles.some((t) => /Chennai Kings XI/.test(t)), sportsMode)
check('sport list comes from Sports Events 365 (Football, Formula 1, Tennis, Cricket)', await p.evaluate(() => ['Football', 'Formula 1', 'Tennis', 'Cricket'].every((s) => [...document.querySelectorAll('select[data-filter="sport"] option')].some((o) => o.textContent === s))))
check('team list waits for a sport or tournament', await p.evaluate(() => document.querySelector('select[data-filter="team"]').disabled))
check('choose sport Football', await pick('sport', 'Football'))
let c = await cards()
check('… only football events', c.live >= 3 && c.titles.every((t) => / vs /.test(t)) && !c.titles.some((t) => /Grand Prix|Chennai/.test(t)), c)
check('choose tournament UEFA Champions League', await pick('tournament', 'UEFA Champions League'))
check('choose team Bayern Munich', await pick('team', 'Bayern Munich'))
c = await cards()
check('… only Bayern Munich vs Paris Saint-Germain', c.live === 1 && /Bayern Munich/.test(c.titles[0]), c)
await pick('team', 'Any'); await pick('tournament', 'Any'); await pick('sport', 'All sports')
check('choose country United Kingdom, then city London', await pick('country', 'United Kingdom') && await pick('city', 'London'))
c = await cards()
check('… only the Lord\'s Test match', c.live === 1 && /England vs India/.test(c.titles[0]), c)
await p.screenshot({ path: `${out}/sports365-search.png`, fullPage: true })
await pick('city', 'Any city'); await pick('country', 'Any country')

// Booking window on the Champions League match (passport needed)
await pick('sport', 'Football'); await pick('tournament', 'UEFA Champions League')
await p.evaluate(() => [...document.querySelectorAll('[data-sports-live] button')].find((b) => /Choose tickets/.test(b.textContent))?.click())
await p.waitForSelector('[data-sports-option]', { timeout: 20000 }).catch(() => null); await wait(600)
check('booking window: ticket categories with price, delivery and the broker note', (await p.$$('[data-sports-option]')).length === 3
  && await p.evaluate(() => /above the face value/.test(document.querySelector('[data-sports-price-note]')?.textContent ?? '')))
await p.evaluate(() => [...document.querySelectorAll('[data-sports-option]')].find((l) => /Category 1/.test(l.textContent))?.querySelector('input[type=radio]')?.click()); await wait(800)
const holders = await p.$$('[data-attendee]')
check('Category 1 sold in 2 / 4: two ticket holders with name, nationality, date of birth, passport', holders.length === 2
  && await p.evaluate(() => [...document.querySelectorAll('[data-attendee="1"] [data-attendee-field]')].map((e) => e.getAttribute('data-attendee-field')).join(',') === 'name,nationality,dateOfBirth,passport'))
check('nationality list = Sports Events 365 countries', await p.evaluate(() => [...document.querySelectorAll('[data-attendee="1"] select[data-attendee-field="nationality"] option')].some((o) => o.textContent === 'India')))
for (const k of [1, 2]) {
  await p.type(`[data-attendee="${k}"] input[data-attendee-field="name"]`, `Asha Rao ${k}`)
  const india = await p.evaluate((n) => [...document.querySelectorAll(`[data-attendee="${n}"] select[data-attendee-field="nationality"] option`)].find((o) => o.textContent === 'India').value, k)
  await p.select(`[data-attendee="${k}"] select[data-attendee-field="nationality"]`, india)
  await p.evaluate((n) => { const i = document.querySelector(`[data-attendee="${n}"] input[data-attendee-field="dateOfBirth"]`); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '1988-05-04'); i.dispatchEvent(new Event('input', { bubbles: true })) }, k)
  await p.type(`[data-attendee="${k}"] input[data-attendee-field="passport"]`, `Z765432${k}`)
}
await p.evaluate(() => { const i = document.querySelector('[data-sports-book] input[type=tel]'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '+919000000883'); i.dispatchEvent(new Event('input', { bubbles: true })) } })
await wait(1200)
check('total shown for 2 × Category 1', await p.evaluate(() => /2 × Category 1/.test(document.querySelector('[data-sports-total]')?.textContent ?? '') && /₹/.test(document.querySelector('[data-sports-total]').textContent)))
await p.screenshot({ path: `${out}/sports365-book.png`, fullPage: true })
await p.evaluate(() => [...document.querySelectorAll('[data-sports-book] button[type=submit]')][0]?.click())
await p.waitForSelector('[data-sports-done]', { timeout: 30000 }).catch(() => null); await wait(800)
const done = await p.evaluate(() => document.querySelector('[data-sports-done]')?.textContent ?? '')
check('booked: pay online first (MP4 account)', /Pending/.test(done) && /Pay now/.test(done), done)
const ref = (done.match(/M4T\d{6}[A-Z0-9]{5}/) ?? [])[0]
await p.keyboard.press('Escape'); await wait(500)

// The order box on the booking
const list = await (await req('GET', '/bookings?scope=trips', buyer)).json()
const bk = list.find((b) => b.reference === ref)
await as(buyer, `/app/trips?booking=${bk?.id}`)
await p.waitForSelector('[data-sports-box]', { timeout: 15000 }).catch(() => null)
check('booking shows the Sports Events 365 box (not ordered until paid)', await p.evaluate(() => /Sports Events 365/.test(document.querySelector('[data-sports-box]')?.textContent ?? '') && /Not ordered/.test(document.querySelector('[data-sports-box]').textContent)), { ref, id: bk?.id })

// Admin section
await as(admin, '/admin/supplier-apis?tab=sports365')
check('admin: "MP4\'s Sports Events 365 account" (Live, simulated, secrets never shown)', !!(await p.$('[data-sports-admin]')) && await p.evaluate(() => /Live/.test(document.querySelector('[data-sports-admin]').textContent)
  && !!document.querySelector('[data-sports-simulated]') && !document.body.innerHTML.includes('e2e-secret')))
await p.evaluate(() => [...document.querySelectorAll('[data-sports-admin] button')].find((b) => b.textContent.trim() === 'Test connection')?.click())
await p.waitForSelector('[data-sports-test]', { timeout: 20000 }).catch(() => null)
check('admin: Test connection works', await p.evaluate(() => /Connected/.test(document.querySelector('[data-sports-test]')?.textContent ?? '')))
check('admin: the order is listed', !ref || await p.evaluate((r) => !!document.querySelector(`[data-sports-row="${r}"]`), ref), ref)
check('admin: Sports Events 365 type card on Supplier APIs', await p.evaluate(() => /Sports Events 365 \(sports tickets\)/.test(document.body.textContent)))
await p.screenshot({ path: `${out}/sports365-admin.png`, fullPage: true })

// Phone
await as(buyer, '/app/search?cat=Event', 390)
await p.click('[data-sports-switch] [data-mode="sports"]'); await wait(1500)
const w1 = await p.evaluate(() => document.documentElement.scrollWidth)
check('phone 390 px: sports filters and results fit', w1 <= 392, { w1 })
await p.evaluate(() => [...document.querySelectorAll('[data-sports-live] button')].find((b) => /Choose tickets/.test(b.textContent))?.click())
await p.waitForSelector('[data-sports-option]', { timeout: 20000 }).catch(() => null)
await p.evaluate(() => document.querySelector('[data-sports-option] button')?.click()); await wait(800)
const w2 = await p.evaluate(() => document.documentElement.scrollWidth)
check('phone 390 px: booking window fits', w2 <= 392 && !!(await p.$('[data-attendee]')), { w2 })
await p.screenshot({ path: `${out}/sports365-phone.png`, fullPage: true })

await req('PUT', '/admin/sports365/mp4', admin, { enabled: false, environment: 'Test', marginPercent: 10, marginFixed: 0 })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
