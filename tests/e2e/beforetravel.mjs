// Before-travel checklist (3 Dec 2026): the checklist in the booking window (the supplier ticks the hotel confirmation number), the agency's
// "Before travel" page, the listing form's editor and the admin page. Books a hotel for Test Agency - Basic from Test Agency - Premium Plus API
// travelling in 2 days and cancels it at the end. Desktop + phone.
// Usage: node tests/e2e/beforetravel.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
import * as ev from './_evkit.mjs'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return [r.status, x ? JSON.parse(x) : null] }
const login = async (i, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: i, password: pw }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const L = await ev.create(seller, `TEST - Before the event check ${Date.now() % 1e6}`, { event: ev.eventInfo({ days: [2] }), visibility: 'SelectedAgents', selectedAgentIds: (await call('GET', '/inventory/selectable-agents', seller))[1].map((a) => a.id) })
const [, b] = await call('POST', '/bookings', buyer, await ev.booking(buyer, L.id, 1, { names: ['E2E Guest'], customer: 'E2E Guest', phone: '+919000000963' }))
if (b.status === 'Pending') await call('POST', `/bookings/${b.id}/confirm`, seller, {})
check('setup: confirmed event booking', (await call('GET', `/bookings/${b.id}`, seller))[1].status === 'Confirmed')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)

  // Booking window (seller): the checklist; tick the hotel confirmation number on desktop.
  await go(`/app/sales?booking=${b.id}`, seller)
  const card = await p.waitForSelector('[data-booking-checklist]', { timeout: 10000 }).catch(() => null)
  check(`${tag}: checklist in the booking window`, !!card)
  if (w > 500) {
    await p.evaluate(() => document.querySelector('[data-check-item="gate"] [data-check-toggle]')?.click()); await wait(500)
    await p.type('[data-check-item="gate"] [data-check-input]', 'Gate 3, 18:30')
    await p.evaluate(() => document.querySelector('[data-check-item="gate"] [data-check-save]')?.click()); await wait(1500)
    const st = await p.evaluate(() => document.querySelector('[data-check-item="gate"]')?.getAttribute('data-check-state'))
    check(`${tag}: organiser ticks the entry gate`, st === 'done', st)
  }
  await p.evaluate(() => document.querySelector('[data-booking-checklist]')?.scrollIntoView({ block: 'start' })); await wait(400)
  check(`${tag}: no sideways scroll (booking window)`, !(await wide()))
  await p.screenshot({ path: `${out}/bt-booking-${tag}.png` })

  // Seller: Sell → Duty of care (same page, opened on its sales).
  await go('/app/duty-of-care', seller)
  const sRow = await p.waitForSelector(`[data-bt-row="${b.reference}"]`, { timeout: 10000 }).catch(() => null)
  const head = await p.evaluate(() => document.querySelector('[data-page-title], h1')?.textContent ?? '')
  check(`${tag}: seller's Duty of care page lists the sale`, !!sRow && /Duty of care/.test(head) && !!(await p.$('[data-duty-care]')), head)
  check(`${tag}: Duty of care in the Sell menu`, w < 500 || !!(await p.$('a[href="/app/duty-of-care"]')))
  check(`${tag}: no sideways scroll (Duty of care)`, !(await wide()))
  await p.screenshot({ path: `${out}/bt-duty-${tag}.png` })

  // Buyer: the Before travel page.
  await go('/app/before-travel', buyer)
  const row = await p.waitForSelector(`[data-bt-row="${b.reference}"]`, { timeout: 10000 }).catch(() => null)
  check(`${tag}: buyer's Before travel list has the trip`, !!row)
  check(`${tag}: tiles`, !!(await p.$('[data-bt-tiles]')))
  check(`${tag}: no sideways scroll (Before travel)`, !(await wide()))
  await p.screenshot({ path: `${out}/bt-list-${tag}.png` })
  await go('/app/before-travel?tab=traveller', buyer)
  check(`${tag}: traveller messages settings`, !!(await p.$('[data-bt-traveller-on]')))
  await p.screenshot({ path: `${out}/bt-traveller-${tag}.png` })

  // Seller's listing form: the checklist editor.
  await go(`/app/inventory/${L.id}`, seller)
  const ed = await p.waitForSelector('[data-trip-check-editor]', { timeout: 10000 }).catch(() => null)
  check(`${tag}: listing form has the checklist editor`, !!ed)
  if (ed) {
    await p.evaluate(() => document.querySelector('[data-trip-mode="own"]')?.click()); await wait(400)
    check(`${tag}: "My own items" opens the item editor`, (await p.$$('[data-items-row]')).length > 0)
    await p.evaluate(() => document.querySelector('[data-trip-check-editor]')?.scrollIntoView({ block: 'center' })); await wait(300)
    check(`${tag}: no sideways scroll (listing form)`, !(await wide()))
    await p.screenshot({ path: `${out}/bt-listing-${tag}.png` })
  }

  // Admin page.
  await go('/admin/before-travel', admin)
  check(`${tag}: admin page`, !!(await p.waitForSelector('[data-admin-before-travel]', { timeout: 10000 }).catch(() => null)))
  await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((t) => /per product/.test(t.textContent))?.click()); await wait(500)
  check(`${tag}: admin edits the lists per product`, (await p.$$('[data-items-row]')).length > 0)
  check(`${tag}: no sideways scroll (admin)`, !(await wide()))
  await p.screenshot({ path: `${out}/bt-admin-${tag}.png` })
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
await call('POST', `/bookings/${b.id}/cancel`, seller, { reason: 'e2e before-travel done' })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
