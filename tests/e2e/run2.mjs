// Browser test for: notifications, rate calendar, vouchers/invoices, bulk upload, payments.
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))

const shot = (name, full = false) => page.screenshot({ path: `${out}/${name}.png`, fullPage: full })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clickText = async (selector, text) => {
  const ok = await page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().includes(t) && !e.disabled)
    if (el) el.click()
    return !!el
  }, selector, text)
  if (!ok) throw new Error(`Not found: ${selector} "${text}"`)
}
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout }, t)
const setVal = (selector, value) => page.evaluate((sel, v) => {
  const el = document.querySelector(sel)
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}, selector, value)
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(`${name}: ${e.message}`); await shot(`fail-${name.replace(/\W+/g, '_')}`) }
}
async function login(id, pw = 'Demo@1234') {
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.clear())
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await clickText('button', 'Login / Partner Signup')
  await page.waitForSelector('[role=dialog] input')
  const inputs = await page.$$('[role=dialog] input')
  await inputs[0].type(id); await inputs[1].type(pw)
  await clickText('[role=dialog] button[type=submit]', 'Login')
  await page.waitForFunction(() => location.pathname.startsWith('/app') || location.pathname.startsWith('/admin'), { timeout: 10000 })
  await wait(700)
}

// ---- Notifications ----
await step('bell shows seed booking notification (seller)', async () => {
  await login('skyline@demo.m4t')
  await page.waitForSelector('button[aria-label^="Notifications"]')
  const label = await page.$eval('button[aria-label^="Notifications"]', (b) => b.getAttribute('aria-label'))
  if (!label.includes('unread')) throw new Error('no unread badge: ' + label)
  await page.click('button[aria-label^="Notifications"]')
  await waitText('New booking received')
  await shot('n1-notifications')
  await clickText('button', 'New booking received')
  await page.waitForFunction(() => location.pathname === '/app/sales')
})

// ---- Voucher & invoice (seller views seed booking) ----
let bookingId
await step('voucher and invoice print pages', async () => {
  await page.goto(`${BASE}/app/sales`, { waitUntil: 'networkidle0' })
  await clickText('tbody tr', 'DEL → DXB')
  await page.waitForSelector('[role=dialog]')
  bookingId = await page.$eval('[role=dialog] a[href^="/print/voucher/"]', (a) => a.getAttribute('href').split('/').pop())
  // add PNR via fulfilment
  await clickText('[role=dialog] button', 'Add details')
  await setVal('[role=dialog] input', 'EK7X9Q')
  await clickText('[role=dialog] button', 'Save')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.innerText.includes('EK7X9Q'))
  await shot('v1-booking-detail')
  await page.goto(`${BASE}/print/invoice/${bookingId}`, { waitUntil: 'networkidle0' })
  await waitText('TAX INVOICE'); await waitText('Amount in words')
  await shot('v2-invoice', true)
  await page.goto(`${BASE}/print/voucher/${bookingId}`, { waitUntil: 'networkidle0' })
  await waitText('VOUCHER'); await waitText('EK7X9Q')
  await shot('v3-voucher', true)
})

// ---- Rate calendar: seller ----
await step('seller rate calendar page', async () => {
  await login('coastal@demo.m4t')
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[title="Rate calendar"]')?.closest('details')?.setAttribute('open', '')); await page.click('button[title="Rate calendar"]')
  await waitText('Rate calendar')
  await wait(500)
  await shot('c1-rate-calendar')
  // close next month's first Monday-Tuesday via range + weekday buttons
  await clickText('button', 'Save rates').catch(() => {})
})

await step('seller accepts buyer handshake (for calendar test)', async () => {
  await page.goto(`${BASE}/app/network`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Accept')
  await page.waitForSelector('[role=dialog]')
  const nums = await page.$$('[role=dialog] input[type=number]')
  await nums[1].click({ clickCount: 3 }); await nums[1].type('100000')
  await clickText('[role=dialog] button[type=submit]', 'Accept handshake')
  await wait(700)
})

// ---- Rate calendar: buyer books 2 nights ----
await step('buyer books calendar hotel for 2 nights', async () => {
  await login('buyer@demo.m4t')
  await page.goto(`${BASE}/app/marketplace?category=Hotel`, { waitUntil: 'networkidle0' })
  await clickText('a', 'Goa Marriott')
  await waitText('Available dates')
  await wait(500)
  await shot('c2-item-dates')
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /₹/.test(b.innerText) && b.innerText.match(/\d{1,2}\n/))?.click())
  await page.waitForSelector('[role=dialog]')
  const nightsInput = await page.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] label')].find((l) => l.textContent.startsWith('Nights'))?.nextElementSibling)
  await nightsInput.evaluate((el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2'); el.dispatchEvent(new Event('input', { bubbles: true })) })
  await page.waitForFunction(() => /for 2 nights/.test(document.querySelector('[role=dialog]').innerText), { timeout: 8000 })
  await shot('c3-book-nights')
  await clickText('[role=dialog] button[type=submit]', 'Confirm booking')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.innerText.includes('Booking placed'), { timeout: 10000 })
})

// ---- Payments: buyer upgrades plan (simulated) & pays credit ----
await step('buyer buys Basic Plus online (simulated)', async () => {
  await page.goto(`${BASE}/app/plans`, { waitUntil: 'networkidle0' })
  await shot('p1-plans-prices')
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h3')?.textContent === 'Basic Plus')
    ;[...card.querySelectorAll('button')].find((b) => b.textContent.includes('Upgrade')).click()
  })
  await page.waitForSelector('[role=dialog]')
  await clickText('[role=dialog] button[type=submit]', 'Pay')
  await waitText('Test payment')
  await shot('p2-sim-checkout')
  await clickText('[role=dialog] button', 'Pay successfully')
  await waitText('Payment successful')
  await shot('p3-paid')
  await clickText('[role=dialog] button', 'Close')
  await wait(800)
  const plan = await page.evaluate(() => document.body.innerText.includes('Basic Plus'))
  if (!plan) throw new Error('plan not updated')
})

await step('buyer pays outstanding credit online', async () => {
  await page.goto(`${BASE}/app/network?tab=suppliers`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Pay')
  await page.waitForSelector('[role=dialog]')
  await setVal('[role=dialog] input[type=number]', '5000')
  await clickText('[role=dialog] button[type=submit]', 'Pay')
  await waitText('Test payment')
  await clickText('[role=dialog] button', 'Pay successfully')
  await waitText('Payment successful')
})

// ---- Bulk upload (buyer is now Basic Plus) ----
await step('bulk upload page with CSV', async () => {
  await page.goto(`${BASE}/app/inventory/import`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Bus')
  const csv = 'Title*,Origin / City*,Destination,Start date,Total quantity*,Net price*,Visibility,Booking mode,Operator*,Bus type\n' +
    'Chennai to Pondy AC Seater,Chennai,Puducherry,2026-12-22,40,450,Private,Online,PRTC,AC Seater\n' +
    'Chennai to Tirupati,Chennai,Tirupati,2026-12-23,35,abc,Private,Online,APSRTC,AC Seater\n'
  fs.writeFileSync(`${out}/buses.csv`, csv)
  const input = await page.$('input[type=file]')
  await input.uploadFile(`${out}/buses.csv`)
  await clickText('button', 'Check file')
  await waitText('need fixing')
  await shot('b1-import-errors')
  fs.writeFileSync(`${out}/buses.csv`, csv.split('\n').slice(0, 2).join('\n') + '\n')
  await input.uploadFile(`${out}/buses.csv`)
  await clickText('button', 'Check file')
  await waitText('look good')
  await clickText('button', 'Import')
  await waitText('listing(s) imported')
  await shot('b2-imported')
})

// ---- Admin: pricing & payouts ----
await step('admin payouts and pricing', async () => {
  await login('admin@marketplace4travel.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/payments`, { waitUntil: 'networkidle0' })
  await waitText('Mark paid out')
  await shot('a1-payouts')
  await clickText('button', 'Mark paid out')
  await page.waitForSelector('[role=dialog] input')
  await page.type('[role=dialog] input', 'NEFT-998877')
  await clickText('[role=dialog] button[type=submit]', 'Mark as paid out')
  await wait(800)
  await page.goto(`${BASE}/admin/plan-pricing`, { waitUntil: 'networkidle0' })
  await shot('a2-pricing')
})

await step('mobile: notifications + calendar page', async () => {
  await login('coastal@demo.m4t')
  await page.setViewport({ width: 390, height: 844 })
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[title="Rate calendar"]')?.closest('details')?.setAttribute('open', '')); await page.click('button[title="Rate calendar"]')
  await waitText('Rate calendar')
  await wait(400)
  await shot('m1-calendar-mobile')
  await page.setViewport({ width: 1366, height: 900 })
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
