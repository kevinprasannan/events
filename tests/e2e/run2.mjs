// Browser test for: notifications, vouchers/invoices, bulk upload, payments. Normal API with sample data, Payments__Provider=Simulated (fresh data: it books, upgrades and pays).
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'
import * as ev from './_evkit.mjs'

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
  await clickText('button', 'Sign in')
  await page.waitForSelector('[role=dialog] input')
  const inputs = await page.$$('[role=dialog] input')
  await inputs[0].type(id); await inputs[1].type(pw)
  await clickText('[role=dialog] button[type=submit]', 'Login')
  await page.waitForFunction(() => location.pathname.startsWith('/app') || location.pathname.startsWith('/admin'), { timeout: 10000 })
  await wait(700)
}

// ---- Notifications ----
// EventGaruda's demo data has no bookings: the buyer books the comedy night on its Skyline credit first.
{
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'buyer@eventgaruda.com', password: 'Demo@1234' }) })
  const tok = (await r.json()).token
  const inv = await ev.find(tok, ev.COMEDY)
  const body = await ev.booking(tok, inv.id, 2, { names: ['Asha Rao', 'Ravi Rao'] })
  const b = await fetch(`${BASE}/api/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) })
  if (!b.ok) errors.push('setup booking: ' + b.status + ' ' + (await b.text()))
}
await step('bell shows seed booking notification (seller)', async () => {
  await login('skyline@eventgaruda.com')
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
  await page.waitForSelector('tbody tr'); await clickText('tbody tr', 'Big Laugh')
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

// ---- Handshake: seller accepts the buyer ----
await step('seller accepts buyer handshake', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(`${BASE}/app/network`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Accept')
  await page.waitForSelector('[role=dialog]')
  const nums = await page.$$('[role=dialog] input[type=number]')
  await nums[1].click({ clickCount: 3 }); await nums[1].type('100000')
  await clickText('[role=dialog] button[type=submit]', 'Accept handshake')
  await wait(700)
})

await login('buyer@eventgaruda.com')

// ---- Payments: buyer upgrades plan (simulated) & pays credit ----
await step('buyer buys Pro (Basic Plus) online (simulated)', async () => {
  await page.goto(`${BASE}/app/plans`, { waitUntil: 'networkidle0' })
  await shot('p1-plans-prices')
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h3')?.textContent === 'Pro')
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
  const plan = await page.evaluate(() => document.body.innerText.includes('Pro'))
  if (!plan) throw new Error('plan not updated')
})

await step('buyer pays outstanding credit online', async () => {
  await page.goto(`${BASE}/app/network?tab=suppliers`, { waitUntil: 'networkidle0' })
  // "Pay" opens the account panel with the supplier (credit / top-up accounts); its Pay button opens the payment box.
  await clickText('button', 'Pay')
  await page.waitForSelector('[role=dialog]')
  await wait(800)
  await clickText('[role=dialog] button', 'Pay')
  await page.waitForSelector('[data-account-paybox] [data-account-amount]')
  await setVal('[data-account-paybox] [data-account-amount]', '500')
  await clickText('[data-account-paybox] button', 'Pay online')
  await wait(300)
  await clickText('[data-account-paybox] button', 'Pay ₹')
  await waitText('Test payment')
  await clickText('[role=dialog] button', 'Pay successfully')
  await waitText('Payment successful')
})

// ---- Bulk upload (buyer is now Basic Plus) ----
await step('bulk upload page', async () => {
  await page.goto(`${BASE}/app/inventory/import`, { waitUntil: 'networkidle0' })
  await wait(500)
  await shot('b1-import')
})

// ---- Admin: pricing & payouts ----
await step('admin payouts and pricing', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/payments`, { waitUntil: 'networkidle0' })
  await wait(800)
  await shot('a1-payouts')
  if (await page.evaluate(() => document.body.innerText.includes('Mark paid out'))) {
    await clickText('button', 'Mark paid out')
    await page.waitForSelector('[role=dialog] input')
    await page.type('[role=dialog] input', 'NEFT-998877')
    await clickText('[role=dialog] button[type=submit]', 'Mark as paid out')
    await wait(800)
  }
  await page.goto(`${BASE}/admin/plan-pricing`, { waitUntil: 'networkidle0' })
  await shot('a2-pricing')
})

await step('mobile: My events', async () => {
  await login('coastal@eventgaruda.com')
  await page.setViewport({ width: 390, height: 844 })
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  await wait(400)
  await shot('m1-events-mobile')
  await page.setViewport({ width: 1366, height: 900 })
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
