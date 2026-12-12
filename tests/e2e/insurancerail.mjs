// Travel insurance and rail passes in the browser (owner, 25 Nov 2026): the seller's price-table editor, the buyer's listing page with the
// table at their level, booking insurance by trip length + ages, a rail pass by option + travellers, "Add travel insurance" on a holiday
// booking, the licence card on My Profile and Admin → Insurance licences. Run on a normally started API with sample data.
// Usage: node tests/e2e/insurancerail.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const inv = await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()
const ins = inv.find((i) => i.category === 'Insurance' && /Travel Shield/.test(i.title)), rail = inv.find((i) => i.category === 'Rail' && /Eurail/.test(i.title))
const holiday = inv.find((i) => i.category === 'Holidays' && i.title.startsWith('ALL') && i.bookingMode === 'Online') ?? inv.find((i) => i.category === 'Holidays' && i.title.startsWith('ALL'))

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500)
}
const typeIn = async (sel, v) => { await p.$eval(sel, (el) => { el.value = '' }); await p.type(sel, String(v)) }
const clickText = (sel, re) => p.evaluate((s, r) => { const b = [...document.querySelectorAll(s)].find((x) => new RegExp(r).test(x.textContent)); b?.click(); return !!b }, sel, re)

// Seller: the price-table editor on the listing form
await as(seller, `/app/inventory/${ins.id}`)
check('seller: insurance price table editor (trip length × age)', await p.evaluate(() => document.querySelectorAll('[data-ins-editor] input').length >= 20))
await p.screenshot({ path: `${out}/ins-editor.png`, fullPage: true })
await as(seller, `/app/inventory/${rail.id}`)
check('seller: rail pass options editor', await p.evaluate(() => document.querySelectorAll('[data-rail-editor] input').length >= 6))

// Buyer: listing page + booking by ages
await as(buyer, `/app/marketplace/${ins.id}`)
check('buyer: price per traveller table on the listing', await p.evaluate(() => document.querySelectorAll('[data-ins-table] tbody tr').length === 6))
await p.screenshot({ path: `${out}/ins-listing.png`, fullPage: true })
await clickText('main button', '^(Book|Book now|Request)'); await wait(1000)
const dlg = '[role=dialog]'
check('booking form: trip length and travellers', await p.evaluate(() => !!document.querySelector('[data-ins-picker]')))
await typeIn('[data-ins-picker] input[type=number]', 10)
await p.evaluate(() => { const inp = [...document.querySelectorAll('[data-ins-picker] input')][1]; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, '2'); inp.dispatchEvent(new Event('input', { bubbles: true })) }); await wait(500)
const fillTraveller = async (i, name, age) => {
  await p.evaluate((i, name, age) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const names = [...document.querySelectorAll('[role=dialog] input')].filter((x) => /full name/i.test(x.placeholder))
    const ages = [...document.querySelectorAll('[role=dialog] input')].filter((x) => x.placeholder === 'Age')
    if (names[i]) { set.call(names[i], name); names[i].dispatchEvent(new Event('input', { bubbles: true })) }
    if (ages[i]) { set.call(ages[i], String(age)); ages[i].dispatchEvent(new Event('input', { bubbles: true })) }
  }, i, name, age)
}
await fillTraveller(0, 'Ravi Kumar', 35); await fillTraveller(1, 'Leela Kumar', 65); await wait(1800)
const total = await p.evaluate(() => [...document.querySelectorAll('[role=dialog] .label')].find((l) => l.textContent.trim() === 'Total')?.nextElementSibling?.textContent)
check('the total follows the ages and trip length', /₹/.test(total ?? '') && !/—/.test(total ?? ''), total)
await p.screenshot({ path: `${out}/ins-booking.png` })
await p.keyboard.press('Escape')

// Rail booking form
await as(buyer, `/app/marketplace/${rail.id}`)
check('rail listing: pass options table', await p.evaluate(() => document.querySelectorAll('[data-rail-table] tbody tr').length === 3))
await clickText('main button', '^(Book|Book now|Request)'); await wait(1000)
check('rail booking: pass + adults / youths / seniors / children', await p.evaluate(() => !!document.querySelector('[data-rail-picker] select') && document.querySelectorAll('[data-rail-picker] input').length === 4))
await wait(1500)
const rtotal = await p.evaluate(() => [...document.querySelectorAll('[role=dialog] .label')].find((l) => l.textContent.trim() === 'Total')?.nextElementSibling?.textContent)
check('rail total shown', /₹/.test(rtotal ?? ''), rtotal)
await p.keyboard.press('Escape')

// "Add travel insurance" on a holiday booking
await as(buyer, `/app/marketplace/${holiday.id}`)
await clickText('main button', '^(Book|Book now|Request)'); await wait(1200)
check('holiday booking form offers "Add travel insurance"', await p.evaluate(() => !!document.querySelector('[data-ins-addon]')))
await p.evaluate(() => document.querySelector('[data-ins-addon] input[type=checkbox]')?.click()); await wait(400)
await fillTraveller(0, 'Asha Rao', 30); await fillTraveller(1, 'Vinod Rao', 33); await wait(2000)
const plans = await p.evaluate(() => [...document.querySelectorAll('[data-ins-addon] input[type=radio]')].length)
check('plans priced for the trip appear', plans >= 1, plans)
await p.screenshot({ path: `${out}/ins-addon.png` })
await p.keyboard.press('Escape')

// Profile licence card and admin page
await as(seller, '/app/profile')
check('My Profile: insurance licence card, verified', await p.evaluate(() => /Verified/.test(document.querySelector('[data-ins-licence]')?.textContent ?? '')))
await as(admin, '/admin/insurance')
check('Admin → Insurance licences lists agencies', await p.evaluate(() => document.querySelectorAll('[data-admin-ins] tbody tr').length >= 1))
await as(buyer, '/app/search?cat=Insurance')
check('Search has the Insurance and Rail tabs', await p.evaluate(() => /Insurance/.test(document.body.innerText) && /Rail/.test(document.body.innerText)))
await as(buyer, `/app/marketplace/${ins.id}`, 390)
check('phone: the insurance listing fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
