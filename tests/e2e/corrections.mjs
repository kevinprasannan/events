// Booking corrections in the browser (23 / 24 Nov 2026): the buyer's "Request a correction", the supplier approves on its sale (and has
// "Correct booking details"), Admin → Booking corrections is view only, Admin → Bookings → Edit (rare), phone width. Usage: node tests/e2e/corrections.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const globe = await tok('globe@eventgaruda.com'); const coastal = await tok('coastal@eventgaruda.com'); const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const api = async (t, m, p, b) => (await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: b ? JSON.stringify(b) : undefined })).json()
const goa = (await api(coastal, 'GET', '/inventory')).find((i) => i.title.startsWith('Goa Beach Escape'))
const bk = await api(globe, 'POST', '/bookings', { inventoryId: goa.id, quantity: 1, customerName: 'Anil Kumar', customerPhone: '9845011000', payDirect: true, travellers: [{ name: 'Anil Kumr', age: 40, gender: 'Male' }], rate: null })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const setVal = (sel, v) => p.evaluate((s, val) => { const el = document.querySelector(s); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }, sel, v)

await as(globe)
await p.goto(`${B}/app/trips?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('booking shows "Request a correction"', await p.evaluate(() => !!document.querySelector('[data-corrections]')))
await p.evaluate(() => [...document.querySelectorAll('[data-corrections] button')].find((b) => b.textContent.includes('Request a correction')).click()); await wait(800)
const dlg = '[role=dialog]:last-of-type'
await setVal(`${dlg} select`, 'traveller:0:name'); await wait(300)
await p.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); const i = [...d.querySelectorAll('label')].find((l) => l.textContent.startsWith('Correct value')).control; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Anil Kumar'); i.dispatchEvent(new Event('input', { bubbles: true })); const t = d.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'Spelling as on the passport'); t.dispatchEvent(new Event('input', { bubbles: true })) })
await p.screenshot({ path: `${out}/corr-request.png` })
await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop().querySelector('button[type=submit]').click()); await wait(1500)
check('request listed as waiting for the supplier', await p.evaluate(() => document.querySelector('[data-corrections]')?.textContent.includes('Waiting for Coastal')))

check('the request says the supplier decides', await p.evaluate(() => document.querySelector('[data-corrections]')?.textContent.includes('Waiting for')))

// The supplier approves on its sale
await as(coastal)
await p.goto(`${B}/app/sales?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('supplier sees the request with approve / reject', await p.evaluate(() => document.body.textContent.includes('Anil Kumr') && !!document.querySelector('[data-corrections] [data-decide]')))
check('supplier has "Correct booking details"', await p.evaluate(() => [...document.querySelectorAll('[data-corrections] button')].some((b) => b.textContent.includes('Correct booking details'))))
await p.screenshot({ path: `${out}/corr-supplier.png` })
await p.evaluate(() => [...document.querySelectorAll('[data-decide] button')].find((b) => b.textContent.includes('Approve')).click()); await wait(1500)
const after = await api(globe, 'GET', `/bookings/${bk.id}`)
check('approve applies it', after.travellers[0].name === 'Anil Kumar', after.travellers[0])

await as(admin)
await p.goto(`${B}/admin/corrections`, { waitUntil: 'networkidle2' }); await wait(1000)
check('admin corrections: view only (no approve buttons)', await p.evaluate(() => !document.querySelector('[data-decide]')))
await p.goto(`${B}/admin/bookings?q=${bk.reference}`, { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate((ref) => document.querySelector(`button[aria-label="View ${ref}"]`).click(), bk.reference); await wait(1200)
check('admin booking window is view only: details, no inputs, no save', await p.evaluate(() => { const v = document.querySelector('[data-admin-booking-view]'); return !!v && v.querySelectorAll('dd').length >= 5 && !v.querySelector('input, textarea') && !document.querySelector('[data-admin-booking-data]') }))
await p.screenshot({ path: `${out}/corr-admin-edit.png` })

await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(`${B}/admin/corrections`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: corrections page fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
