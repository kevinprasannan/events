// Ticket resale safety in the browser (24 Nov 2026): the sell form (blocked-event warning, PAN, declaration), "Report" on a listing,
// Admin → Ticket resale → Reports / Rules, the public /report-ticket page, the resale section on the Terms, phone width.
// Run on a normally started API with fresh demo data. Usage: node tests/e2e/ticketsafety.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const globe = await tok('globe@eventgaruda.com'); const admin = await tok('admin@eventgaruda.com', 'Admin@1234')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const type = (sel, v) => p.evaluate((s, val) => { const el = document.querySelector(s); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }, sel, v)
const byLabel = (dlg, label) => `${dlg} label:has(> span), ${dlg}` && p.evaluate((d, l) => { const lab = [...document.querySelectorAll(`${d} label`)].find((x) => x.textContent.trim().startsWith(l)); return lab?.control ? (lab.control.id || (lab.control.id = 'f' + Math.random().toString(36).slice(2))) : null }, dlg, label)

await as(globe)
await p.goto(`${B}/app/tickets`, { waitUntil: 'networkidle2' }); await wait(1200)
check('buyers see which events cannot be resold', await p.evaluate(() => document.querySelector('[data-blocked-events]')?.textContent.includes('IPL')))
check('each listing has "Report"', await p.evaluate(() => document.querySelectorAll('[data-report-ticket]').length > 0))
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Resell a ticket')).click()); await wait(800)
const dlg = '[role=dialog]'
const title = await byLabel(dlg, 'Event name') ?? await byLabel(dlg, 'Movie name')
await type('#' + title, 'IPL Final 2027'); await wait(300)
check('sell form warns at once for a blocked event', await p.evaluate(() => !!document.querySelector('[data-blocked-warning]')))
check('sell form asks for the PAN and the declaration', await p.evaluate(() => !!document.querySelector('[data-declaration]') && [...document.querySelectorAll('[role=dialog] label')].some((l) => l.textContent.includes('PAN'))))
check('list button stays off for a blocked event', await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button[type=submit]')].pop().disabled))
await p.screenshot({ path: `${out}/tsafe-sell.png` })
await p.keyboard.press('Escape'); await wait(500)

// Report a listing
await p.goto(`${B}/app/tickets`, { waitUntil: 'networkidle2' }); await wait(1000)
await p.evaluate(() => document.querySelector('[data-report-ticket]').click()); await wait(700)
await p.evaluate(() => {
  const d = [...document.querySelectorAll('[role=dialog]')].pop()
  const set = (label, v) => { const el = [...d.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(label)).control; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  set('Details', 'Named tickets, checked at the gate'); set('Your name', 'Event Ops'); set('Your email', 'ops@organiser.example'); set('Organisation', 'Organiser Ltd')
})
await p.screenshot({ path: `${out}/tsafe-report.png` })
await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop().querySelector('button[type=submit]').click()); await wait(1200)
check('report sent with a reference', await p.evaluate(() => /TRP\d+/.test(document.querySelector('[data-report-done]')?.textContent ?? '')))

// Admin
await as(admin)
await p.goto(`${B}/admin/tickets?tab=reports`, { waitUntil: 'networkidle2' }); await wait(1200)
check('admin Reports tab lists the report', await p.evaluate(() => document.querySelector('[data-ticket-reports]')?.textContent.includes('Event Ops')))
await p.evaluate(() => document.querySelector('[data-ticket-reports] tbody tr').click()); await wait(600)
check('decide window: remove / remove + block / dismiss', await p.evaluate(() => { const t = document.querySelector('[data-decide-report]')?.textContent ?? ''; return t.includes('Remove listing') && t.includes('block') && t.includes('Dismiss') }))
await p.screenshot({ path: `${out}/tsafe-admin-report.png` })
await p.keyboard.press('Escape'); await wait(400)
await p.goto(`${B}/admin/tickets?tab=settings`, { waitUntil: 'networkidle2' }); await wait(1000)
check('admin Rules: blocked events, seller check, markets, file deletion', await p.evaluate(() => { const t = document.body.textContent; return t.includes("Events that can't be resold") && t.includes('Seller check') && t.includes('Open in markets') && t.includes('Delete ticket files') }))
await p.screenshot({ path: `${out}/tsafe-rules.png`, fullPage: true })

// Public pages
const pub = await br.newPage(); pub.on('pageerror', (e) => errors.push(e.message))
await pub.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await pub.goto(`${B}/report-ticket`, { waitUntil: 'networkidle2' }); await wait(800)
check('public /report-ticket page has the form', await pub.evaluate(() => !!document.querySelector('[data-ticket-report]')))
check('phone: report page fits', await pub.evaluate(() => document.documentElement.scrollWidth <= 390), await pub.evaluate(() => document.documentElement.scrollWidth))
await pub.screenshot({ path: `${out}/tsafe-public.png` })
await pub.goto(`${B}/terms`, { waitUntil: 'networkidle2' }); await wait(800)
check('Terms: resale section with the report link', await pub.evaluate(() => document.body.textContent.includes('Movie & event ticket resale') && !!document.querySelector('a[href="/report-ticket"]')))
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await as(globe)
await p.goto(`${B}/app/tickets`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: tickets page fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
