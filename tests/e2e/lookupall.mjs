// Customer look-up on every agent form with a customer (23 Nov 2026): airline fare booking, new visa request, CRM enquiry, booked outside.
// Adds a saved customer for Globe (Kiran Das, 99887 76655, two travellers) and types part of the phone into each form.
// Usage: node tests/e2e/lookupall.mjs [outDir]
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t, b) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null) }
const tok = async (i) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const globe = await tok('globe@demo.m4t'); const skyline = await tok('skyline@demo.m4t')
await api('POST', '/customers', globe, { name: 'Kiran Das', phone: '9988776655', email: 'kiran.das@example.com', travellers: [{ name: 'Kiran Das', age: 41, gender: 'Male' }, { name: 'Lata Das', age: 38, gender: 'Female' }], notes: null })

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage(); const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewport({ width: 1440, height: 900 })
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, globe)
const clickText = (sel, text) => page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)); if (!el) throw new Error(`no ${s} "${t}"`); el.click() }, sel, text)
const field = (label) => page.evaluateHandle((l) => [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(l))?.control, label)
const values = () => page.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value))
// Type part of the phone, check the suggestion, pick it.
async function lookup(form, label) {
  const el = (await field(label)).asElement()
  if (!el) { check(`${form}: has "${label}"`, false); return false }
  await el.click({ clickCount: 3 }); await el.type('99887'); await wait(1200)
  const hits = await page.$$eval('[role=listbox] button', (bs) => bs.map((b) => b.textContent))
  check(`${form}: typing the phone suggests the customer`, hits.some((t) => t.includes('Kiran Das')), hits)
  const btn = (await page.$$('[role=listbox] button'))[0]; if (btn) await btn.click(); await wait(500)
  return true
}

// 1. CRM enquiry
await page.goto(BASE + '/app/crm', { waitUntil: 'networkidle2' }); await wait(800)
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^(New lead|Add your first lead)/.test(b.textContent.trim())).click()); await wait(600)
if (await lookup('CRM enquiry', 'Mobile')) {
  const v = await values()
  check('CRM enquiry: name, phone and email filled', v.includes('Kiran Das') && v.includes('9988776655') && v.includes('kiran.das@example.com'), v.filter(Boolean))
}
await page.screenshot({ path: `${out}/lookup-crm.png` })

// 2. Booked outside (My Trips → Record one)
await page.goto(BASE + '/app/trips', { waitUntil: 'networkidle2' }); await wait(800)
await clickText('button', 'Record one'); await wait(600)
if (await lookup('Booked outside', 'Customer')) {
  const v = await values()
  check('Booked outside: customer and travellers filled', v.includes('Kiran Das') && v.includes('Kiran Das, Lata Das'), v.filter(Boolean))
}

// 3. New visa request
await page.goto(BASE + '/app/visas', { waitUntil: 'networkidle2' }); await wait(800)
await clickText('button', 'New visa request'); await wait(800)
if (await lookup('New visa request', 'Customer mobile')) {
  const v = await values()
  check('New visa request: name and phone filled', v.includes('Kiran Das') && v.includes('9988776655'), v.filter(Boolean))
}
await page.screenshot({ path: `${out}/lookup-visa.png` })

// 4. Airline fare booking (flight search → pick a fare → booking form)
const fl = (await api('GET', '/inventory', skyline)).find((i) => i.category === 'Airline' && i.status === 'Active' && i.availableQuantity > 2 && /\(([A-Z]{3})\)/.test(i.origin ?? '') && /\(([A-Z]{3})\)/.test(i.destination ?? ''))
const code = (s) => s.match(/\(([A-Z]{3})\)/)[1]
const day = (fl.startDate ?? '').slice(0, 10)
await page.goto(`${BASE}/app/flights?trip=OneWay&legs=${code(fl.origin)}-${code(fl.destination)}-${day}&pax=2-0-0`, { waitUntil: 'networkidle2' }); await wait(1500)
const picked = await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => /^(Book|Select)/.test(x.textContent.trim())); if (b) b.click(); return b?.textContent.trim() })
await wait(800)
const cont = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Continue|Book)/.test(x.textContent.trim()) && !x.disabled); if (b && !document.querySelector('label') ) b.click(); return !!b })
await wait(800)
if (await lookup(`Flight booking (${picked}, ${cont})`, 'Customer mobile')) {
  const v = await values()
  check('Flight booking: contact and both passengers filled', v.includes('9988776655') && v.filter((x) => x === 'Kiran Das').length >= 2 && v.includes('Lata Das'), v.filter(Boolean))
}
await page.screenshot({ path: `${out}/lookup-flight.png` })

check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
