// File uploads (owner, 26 Nov 2026: risky PDFs blocked, limits, clean photos + admin sizes): Admin → All settings has the "File uploads"
// card; /admin/uploads shows the settings, the agencies by storage / uploads today and the refused uploads; a Super admin saves; a Finance
// admin sees the page read-only; fits a 390 px phone; no page errors. Run on a normally started API.
// Usage: node tests/e2e/uploads.mjs [outDir]   (another address: BASE=http://127.0.0.1:5096)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const sup = await login('admin@eventgaruda.com', 'Admin@1234')
const agent = await login('skyline@eventgaruda.com', 'Demo@1234')
const email = `uploads.fin.${Date.now()}@mp4.test`
await fetch(B + '/api/admin/team', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sup }, body: JSON.stringify({ firstName: 'Fin', lastName: 'Up', email, phone: '9' + String(Date.now()).slice(-9), password: 'Finance@1234', role: 'Finance' }) })
const fin = await login(email, 'Finance@1234')

// A refused upload so the list has a row (a PDF with JavaScript).
const fd = new FormData()
fd.append('file', new Blob(['%PDF-1.4\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\ntrailer<<>>\n%%EOF'], { type: 'application/pdf' }), 'x.pdf')
const r = await fetch(B + '/api/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + agent }, body: fd })
check('risky PDF refused by the API', r.status === 400, r.status)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
await as(sup, '/admin/settings')
check('All settings has the "File uploads" card', await p.evaluate(() => !![...document.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/admin/uploads' && /File uploads/.test(a.textContent))))
await as(sup, '/admin/uploads')
check('page shows the settings (sizes per area, limits, PDF / photo switches)', await p.evaluate(() => !!document.querySelector('[data-uploads-settings]') && document.querySelectorAll('[data-upload-mb]').length === 8 && !!document.querySelector('[data-upload-checkpdf]') && !!document.querySelector('[data-upload-clean]')))
check('agencies by storage / uploads today', !!(await p.$('[data-uploads-top]')))
check('refused uploads list with the risky PDF', await p.evaluate(() => /Risky PDF/.test(document.querySelector('[data-uploads-refused]')?.textContent || '')))
await p.screenshot({ path: `${out}/uploads-admin.png`, fullPage: true })
// Save a change and put it back.
const setVal = (sel, v) => p.evaluate((s, val) => { const el = document.querySelector(s); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })) }, sel, v)
await setVal('[data-upload-perhour]', '61')
await p.click('[data-uploads-save]'); await wait(1200)
let lim = await (await fetch(B + '/api/uploads/limits', { headers: { Authorization: 'Bearer ' + agent } })).json()
check('Super admin saves (uploads an hour = 61)', lim.perHour === 61, lim)
await setVal('[data-upload-perhour]', '60')
await p.click('[data-uploads-save]'); await wait(1200)
lim = await (await fetch(B + '/api/uploads/limits', { headers: { Authorization: 'Bearer ' + agent } })).json()
check('… and back to 60', lim.perHour === 60, lim)
await as(fin, '/admin/uploads')
check('Finance admin: page read-only (no Save button)', await p.evaluate(() => !!document.querySelector('[data-uploads-settings]') && !document.querySelector('[data-uploads-save]')))
await as(sup, '/admin/uploads', 390)
check('phone: fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
await p.screenshot({ path: `${out}/uploads-phone.png`, fullPage: true })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
