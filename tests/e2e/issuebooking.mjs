// Sell → Manual booking (owner, 25 Nov 2026: "some time inventory is not our platform, still want to do manual booking and give it to them"):
// the seller picks the agency, types the product, travellers, price and PNR, chooses the payment and sends it; the agency sees it in My Trips.
// Run on a normally started API with sample data. Usage: node tests/e2e/issuebooking.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })).json()).token
const tok = await login('networkapi@eventgaruda.com')
const day = new Date(Date.now() + 25 * 864e5).toISOString().slice(0, 10)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const setVal = (sel, v) => p.evaluate((s, v) => { const el = document.querySelector(s); const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }, sel, v)
const byLabel = (label) => p.evaluateHandle((l) => [...document.querySelectorAll('main input, main textarea, main select')].find((i) => i.labels?.[0]?.textContent?.trim().startsWith(l)), label)
const fill = async (label, v) => { const h = await byLabel(label); await h.evaluate((el, v) => { const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }, v) }

await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
await p.goto(`${B}/app/manual-booking`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: the page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
await p.screenshot({ path: `${out}/manual-booking-phone.png`, fullPage: true })

await p.setViewport({ width: 1366, height: 900 })
await p.goto(`${B}/app/sales`, { waitUntil: 'networkidle2' }); await wait(600)
check('Sales has a "+ Manual booking" button', await p.evaluate(() => [...document.querySelectorAll('main a')].some((a) => a.textContent.includes('Manual booking'))))
check('the Sell menu has "Manual booking"', await p.evaluate(() => [...document.querySelectorAll('nav a, aside a')].some((a) => a.getAttribute('href') === '/app/manual-booking')))
await p.goto(`${B}/app/manual-booking`, { waitUntil: 'networkidle2' }); await wait(800)
const agency = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-issue-agency]')].find((x) => x.textContent.includes('Test Agency - Starter')); b?.click(); return !!b })
await wait(300)
check('handshake agency picked from the list (credit shown)', agency && await p.evaluate(() => /Handshake/.test(document.querySelector('[data-issue-buyer]')?.textContent ?? '')))
await fill('What was booked', 'Emirates EK 543 MAA → DXB')
await fill('Departure', day).catch(() => {})
const dateBox = await p.$('main input[type=date]'); await dateBox.evaluate((el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }, day)
await fill('Details for the agency', '04:30–07:15, T4, 30 kg')
await fill('Name', 'Ravi Kumar')
await fill('Customer mobile', '9000000001')
await setVal('[data-issue-total]', '21000')
await fill('PNR', 'EKZZ11')
await p.screenshot({ path: `${out}/manual-booking.png`, fullPage: true })
await p.click('[data-issue-submit]'); await wait(2000)
const done = await p.evaluate(() => document.querySelector('[data-issued-done]')?.textContent ?? document.querySelector('main')?.innerText.slice(-300))
check('sent: confirmed and in the agency\'s My Trips', /confirmed and in Test Agency - Starter/.test(done ?? ''), done)
const ref = (done ?? '').match(/M4T\w+/)?.[0]
const trips = await (await fetch(B + '/api/bookings?scope=trips', { headers: { Authorization: 'Bearer ' + await login('starter@eventgaruda.com') } })).json()
const t = trips.find((x) => x.reference === ref)
check('the agency has it: confirmed, on credit, PNR EKZZ11', t && t.status === 'Confirmed' && t.paymentMethod === 'Credit' && t.supplierReference === 'EKZZ11', t && [t.status, t.paymentMethod, t.supplierReference])
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
