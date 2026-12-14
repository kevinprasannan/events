// MP4 = technical provider (23 Nov 2026): the platform notice on Complaints and the booking chat, complaint buttons for supplier and buyer,
// admin complaint / chat read only. Run on a normally started API after tests/api/techprovidercheck.py (it raises the complaints).
// Usage: node tests/e2e/techprovider.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const globe = await tok('globe@eventgaruda.com'); const coastal = await tok('coastal@eventgaruda.com'); const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const api = async (m, p, t, b) => (await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: b ? JSON.stringify(b) : undefined })).json()
const goa = (await api('GET', '/inventory', coastal)).find((i) => i.title.startsWith('Goa Beach Escape'))
const bk = await api('POST', '/bookings', globe, { inventoryId: goa.id, quantity: 1, customerName: 'UI Check', customerPhone: '9000000002', payDirect: true, travellers: [{ name: 'UI Check' }], rate: null })
const c = await api('POST', '/complaints', globe, { bookingId: bk.id, category: 'Other', subject: 'UI complaint', description: 'Testing the screens.' })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = async (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)

await as(globe)
await p.goto(`${B}/app/complaints`, { waitUntil: 'networkidle2' }); await wait(1000)
check('Complaints page is for technical problems only', await p.evaluate(() => document.querySelector('main h1')?.textContent.includes('Complaints') && document.body.textContent.includes('Only for technical problems') && !document.body.textContent.includes('UI complaint')))
await p.goto(`${B}/app/complaints?open=${c.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('an old link to a booking complaint opens Requests to suppliers', p.url().includes('/app/supplier-requests?open='), p.url())
check('Requests page shows the platform notice', await p.evaluate(() => !!document.querySelector('[data-platform-notice]') && document.body.textContent.includes('technology platform')))
const buyerBtns = await p.$$eval('[data-complaint-actions] button', (b) => b.map((x) => x.textContent.trim()))
check('buyer can close (solved / not solved)', buyerBtns.some((t) => t.includes('Close: solved')) && buyerBtns.some((t) => t.includes('Close: not solved')) && !buyerBtns.some((t) => t.includes('Mark resolved')), buyerBtns)
check('conversation is between the two agencies', await p.evaluate(() => document.body.textContent.includes('Conversation between')))
await p.screenshot({ path: `${out}/tech-complaint-buyer.png` })
await p.goto(`${B}/app/supplier-requests?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(1000)
check('raising a complaint says it is a request only, not guaranteed', await p.evaluate(() => /not guaranteed/.test(document.querySelector('[data-no-guarantee]')?.textContent ?? '') && [...document.querySelectorAll('[role=dialog] button')].some((b) => b.textContent.includes('Send request to the supplier'))))
await p.screenshot({ path: `${out}/tech-raise.png` })
await p.goto(`${B}/app/trips?booking=${bk.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('the booking offers "Request to supplier"', await p.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.textContent.trim() === 'Request to supplier' && a.getAttribute('href').startsWith('/app/supplier-requests?booking='))))
check('booking chat says it is between the agencies', await p.evaluate(() => [...document.querySelectorAll('[data-platform-notice]')].some((n) => n.textContent.includes('Between the buyer agency and the supplier'))))

await as(coastal)
await p.goto(`${B}/app/supplier-requests?open=${c.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
const sellerBtns = await p.$$eval('[data-complaint-actions] button', (b) => b.map((x) => x.textContent.trim()))
check('supplier can mark it resolved', sellerBtns.some((t) => t.includes('Mark resolved')) && !sellerBtns.some((t) => t.includes('Close')), sellerBtns)
await p.screenshot({ path: `${out}/tech-complaint-supplier.png` })

await as(admin)
await p.goto(`${B}/admin/escalation`, { waitUntil: 'networkidle2' }); await wait(1200)
const open = await p.evaluate((ref) => { const b = [...document.querySelectorAll('button, tr')].find((x) => x.textContent.includes(ref)); if (b) { (b.querySelector?.('button') ?? b).click(); return true } return false }, c.reference)
await wait(1000)
check('admin: booking complaint is read only (no Save, notice shown)', open && await p.evaluate(() => !!document.querySelector('[role=dialog] [data-platform-notice]') && ![...document.querySelectorAll('[role=dialog] button')].some((b) => b.textContent.trim() === 'Save')), open)
await p.screenshot({ path: `${out}/tech-admin-complaint.png` })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
