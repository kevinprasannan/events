// Browser test: car rate card (seller editor, buyer view, booking with service + extras)
import puppeteer from 'puppeteer-core'
const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1400, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const clickText = async (sel, t) => {
  const ok = await page.evaluate((s, x) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(x) && !e.disabled); if (el) el.click(); return !!el }, sel, t)
  if (!ok) throw new Error(`Not found: ${sel} "${t}"`)
}
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id, pw = 'Demo@1234') {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, token)
  return token
}
let carId = 0

await step('seller edits the car rate card', async () => {
  const t = await login('desert@eventgaruda.com')
  const list = await (await fetch(`${BASE}/api/inventory?pageSize=60`, { headers: { Authorization: `Bearer ${t}` } })).json()
  carId = (list.items ?? list).find((i) => i.title.startsWith('Mercedes-Benz E-Class')).id
  await page.goto(`${BASE}/app/inventory/${carId}`, { waitUntil: 'networkidle0' })
  await waitText('Rate card (transfers')
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Heathrow (LHR)'), { timeout: 10000 })
  await page.evaluate(() => [...document.querySelectorAll('h2, h3, p')].find((e) => e.textContent.trim() === 'Rate card')?.scrollIntoView({ block: 'start' }))
  await wait(300); await shot('r1-editor')
})
await step('buyer sees the rate card on the listing', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace/${carId}`, { waitUntil: 'networkidle0' })
  await waitText('Rate card'); await waitText('Windsor and Eton'); await waitText('Meet & assist')
  await shot('r2-detail', true)
})
await step('buyer books: Heathrow -> Central London + meet & assist', async () => {
  await clickText('button', 'Send booking request')
  await page.waitForSelector('[role=dialog]'); await waitText('Choose a service')
  await page.evaluate(() => { const row = [...document.querySelectorAll('[role=dialog] div.p-3')].find((r) => r.textContent.includes('Central London')); row.querySelector('button').click() })
  await page.evaluate(() => { const l = [...document.querySelectorAll('[role=dialog] label')].find((x) => x.textContent.includes('Meet & assist')); l.querySelector('input').click() })
  await page.waitForFunction(() => /£\s?121|GBP\s?121/.test(document.querySelector('[role=dialog]').textContent), { timeout: 8000 })
  await page.type('[role=dialog] input[placeholder="Full name"]', 'Meera Shah')
  await shot('r3-book')
  await clickText('[role=dialog] button[type=submit]', 'Send booking request')
  await waitText('Booking placed'); await shot('r4-booked')
})
await step('service shows on the booking', async () => {
  await page.goto(`${BASE}/app/trips`, { waitUntil: 'networkidle0' })
  await waitText('Mercedes-Benz E-Class')
  await page.evaluate(() => [...document.querySelectorAll('tr, div')].find((e) => e.textContent.includes('Mercedes-Benz E-Class') && e.onclick !== undefined)?.click())
  await wait(800); await shot('r5-trips')
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
