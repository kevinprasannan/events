// Add-listing guide + checklist + tips, and the Seats window (owner, 26 Nov 2026). Normal API with sample data.
// Usage: node tests/e2e/listingguide.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const click = (sel) => p.evaluate((s) => document.querySelector(s)?.click(), sel)
const clickText = (sel, text) => p.evaluate((s, t) => [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t))?.click(), sel, text)
/** Runs the open tour to the end, collecting the step titles. */
const walk = async () => {
  const titles = []
  for (let i = 0; i < 40; i++) {
    await wait(350)
    const t = await p.evaluate(() => document.querySelector('.driver-popover-title')?.textContent ?? null)
    if (t == null) break
    titles.push(t)
    const last = await p.evaluate(() => !document.querySelector('.driver-popover-next-btn') || document.querySelector('.driver-popover-next-btn').textContent.includes('Done'))
    await click('.driver-popover-next-btn')
    if (last) { await wait(300); break }
  }
  return titles
}

// ---- Add an event (the only product: no Product step) ----
await as('/app/inventory/new')
check('form: checklist with required items missing', !!(await p.$('[data-checklist="missing"]')) && !!(await p.$('[data-check="title"][data-done="no"]')))
check('form: tips under the sections', (await p.$$('[data-form-tip]')).length >= 3)
check('form: "Guide me" button', !!(await p.$('[data-guide-me]')))
await click('[data-guide-me]'); await wait(500)
await p.screenshot({ path: `${out}/guide-event.png` })
let t = await walk()
check('Event guide: starts, walks the form', t.length >= 8 && t[0].includes('Event'), t)
check('Event guide: title, places, seating and shows, booking mode', ['Title', 'Places and dates', 'Seating and shows', 'Booking mode'].every((x) => t.includes(x)), t)
check('guide closed at the end', !(await p.$('.driver-popover')))

// compass in the header starts the same guide and stays on the form
await click('[data-tour="guide"]'); await wait(700)
check('header compass starts the form guide here (no jump to My events)', !!(await p.$('.driver-popover')) && (await p.evaluate(() => location.pathname)) === '/app/inventory/new')
await p.keyboard.press('Escape'); await wait(300)

// checklist ticks as the form fills
await p.evaluate(() => { const i = [...document.querySelectorAll('main label')].find((l) => l.textContent.trim().startsWith('Title'))?.parentElement?.querySelector('input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Arena Live: Chennai concert night'); i.dispatchEvent(new Event('input', { bubbles: true })) })
await wait(300)
check('checklist ticks the title', !!(await p.$('[data-check="title"][data-done="yes"]')))
await p.screenshot({ path: `${out}/guide-checklist.png` })

// ---- Seats window from My Inventory ----
await as('/app/inventory')
// A plain listing (no dates, no fare buckets, no seat map), so add / reduce don't depend on other tests' bookings.
const plain = (await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json())
  .find((i) => !i.useRateCalendar && !i.fareBuckets?.length && !i.bus && !i.event && !i.cruise && !i.resale && i.availableQuantity > 1)
const sid = plain ? String(plain.id) : await p.evaluate(() => document.querySelector('[data-seats-open]')?.getAttribute('data-seats-open'))
await p.evaluate((id) => document.querySelector(`[data-seats-open="${id}"]`)?.scrollIntoView(), sid)
await click(`[data-seats-open="${sid}"]`); await wait(900)
check('My Inventory: Seats window with totals and history', !!(await p.$('[data-seats-modal]')) && !!(await p.$('[data-seats-totals]')))
const supported = await p.$('[data-seats-apply]')
if (supported) {
  await click('[data-seats-action="add"]'); await wait(100)
  const cal = await p.$('[data-seats-from]')
  await click('[data-seats-apply]'); await wait(1200)
  check('Seats: add 1 applied, message + history', !!(await p.$('[data-seats-done]')) && !!(await p.$('[data-seats-history] li')), await p.evaluate(() => document.querySelector('[data-seats-modal]')?.innerText.slice(0, 300)))
  await click('[data-seats-action="reduce"]'); await wait(100)
  await click('[data-seats-apply]'); await wait(1200)
  check('Seats: reduce 1 back', (await p.$$('[data-seats-history] li')).length >= 2)
  await p.screenshot({ path: `${out}/seats-modal.png` })
  void cal
} else console.log('(first listing does not use the Seats button)')
await p.keyboard.press('Escape'); await wait(300)

// ---- phone ----
await as('/app/inventory/new', 390)
check('phone: Add listing with checklist fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 392), await p.evaluate(() => document.documentElement.scrollWidth))
await as('/app/inventory', 390)
await click('[data-seats-open]'); await wait(900)
check('phone: Seats window fits 390 px', !!(await p.$('[data-seats-modal]')) && await p.evaluate(() => document.documentElement.scrollWidth <= 392))

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
