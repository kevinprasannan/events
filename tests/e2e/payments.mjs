// Browser test: Payments follow-up (seller "To collect", buyer "To pay"), instalments, remind, received, phone layout.
import puppeteer from 'puppeteer-core'
const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const clickText = async (sel, t) => {
  const ok = await page.evaluate((s, x) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(x) && !e.disabled && e.offsetParent !== null); if (el) el.click(); return !!el }, sel, t)
  if (!ok) throw new Error(`Not found: ${sel} "${t}"`)
}
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function api(m, p, t, b) { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null) }
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'top'); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}

// Set up: Globe Event Tickets books the Goa holiday (30% / 70%), Coastal confirms.
const globe = await login('globe@eventgaruda.com'); const coastal = await login('coastal@eventgaruda.com')
const items = (await api('GET', '/marketplace?pageSize=200', globe)).items
const goa = items.find((i) => i.title.startsWith('Goa Beach Escape'))
const bk = await api('POST', '/bookings', globe, { inventoryId: goa.id, quantity: 2, customerName: 'Meera Shah', customerPhone: '9000000555', payDirect: true, travellers: [{ name: 'Meera Shah' }, { name: 'Arun Shah' }], rate: null })
await api('POST', `/bookings/${bk.id}/confirm`, coastal, { note: null, supplierReference: 'GOA-77', ticketDetails: null, attachmentUrl: null })

await step('seller: To collect with instalments', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app/payments', { waitUntil: 'networkidle0' })
  await waitText('Payments follow-up'); await waitText(bk.reference)
  await shot('p1-collect')
  await page.evaluate((ref) => { const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(ref)); [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Instalments'))?.click() }, bk.reference)
  await waitText('Payment schedule'); await wait(500)
  await page.evaluate((ref) => [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(ref))?.scrollIntoView({ block: 'center' }), bk.reference)
  await shot('p2-schedule')
})
await step('seller: records the 30% received', async () => {
  await page.evaluate((ref) => { const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(ref) && c.textContent.includes('Received')); [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Received')?.click() }, bk.reference)
  await page.waitForSelector('[role=dialog]'); await wait(300); await shot('p3-received')
  await clickText('[role=dialog] button', 'Record payment')
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 8000 })
  await wait(800)
})
await step('seller: reminds the buyer', async () => {
  await page.evaluate((ref) => { const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(ref) && c.textContent.includes('Remind')); [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Remind')?.click() }, bk.reference)
  await page.waitForSelector('[role=dialog]')
  await page.type('[role=dialog] textarea', 'Balance please, so we can send the vouchers.')
  await shot('p4-remind')
  await clickText('[role=dialog] button', 'Send reminder')
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 8000 })
  await waitText('Reminded 1×')
  await page.evaluate((ref) => [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(ref))?.scrollIntoView({ block: 'center' }), bk.reference)
  await shot('p5-after')
})
await step('buyer: To pay with the next instalment', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(BASE + '/app/payments?tab=pay', { waitUntil: 'networkidle0' })
  await waitText(bk.reference); await waitText('Send proof')
  await shot('p6-pay')
})
await step('phone: To pay fits the screen', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(BASE + '/app/payments?tab=pay', { waitUntil: 'networkidle0' })
  await waitText(bk.reference)
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  if (w > 391) throw new Error(`page is ${w}px wide`)
  await shot('p7-phone', true)
})
await step('admin: reminder settings', async () => {
  await page.setViewport({ width: 1366, height: 900 })
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(BASE + '/admin/payments', { waitUntil: 'networkidle0' })
  await waitText('Automatic payment reminders')
  await shot('p8-admin')
})
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
