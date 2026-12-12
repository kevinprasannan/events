// Browser test: price service billing and price APIs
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
const waitText = (t) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout: 10000 }, t)
const clickText = async (sel, t) => {
  const ok = await page.evaluate((s, x) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(x) && !e.disabled); if (el) el.click(); return !!el }, sel, t)
  if (!ok) throw new Error(`Not found: ${sel} "${t}"`)
}
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id, pw = 'Demo@1234') {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => localStorage.setItem('m4t.token', t), token)
}

await step('seller price service page + wallet top-up', async () => {
  await login('coastal@demo.m4t')
  await page.goto(`${BASE}/app/price-service`, { waitUntil: 'networkidle0' })
  await waitText('How you pay after your free checks')
  await shot('p1-price-service', true)
  await clickText('button', 'Top up')
  await page.waitForSelector('[role=dialog]')
  await clickText('[role=dialog] button[type=submit]', 'Pay')
  await waitText('Simulated')
  await shot('p2-topup-sim')
  await clickText('[role=dialog] button', 'Pay')
  await waitText('wallet has been topped up')
  await clickText('[role=dialog] button', 'Close').catch(() => {})
  await page.keyboard.press('Escape')
  await page.goto(`${BASE}/app/price-service`, { waitUntil: 'networkidle0' })
  await waitText('Wallet top-up')
  await shot('p3-after-topup')
})
await step('listing form: check now + feature', async () => {
  const inv = await page.evaluate(async () => (await (await fetch('/api/inventory', { headers: { Authorization: 'Bearer ' + localStorage.getItem('m4t.token') } })).json()).find((i) => i.category === 'Hotel' && !i.useRateCalendar).id)
  await page.goto(`${BASE}/app/inventory/${inv}`, { waitUntil: 'networkidle0' })
  await waitText('Feature this listing')
  await page.evaluate(() => [...document.querySelectorAll('h2,h3')].find((h) => h.textContent.includes('Market price check'))?.scrollIntoView({ block: 'start' }))
  await wait(300)
  await shot('p4-form-check')
})
await step('admin price APIs', async () => {
  await login('admin@marketplace4travel.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/price-apis`, { waitUntil: 'networkidle0' })
  await waitText('Free to start')
  await shot('p5-providers')
  await clickText('button', 'Add API')
  await page.waitForSelector('[role=dialog]')
  await waitText('Placeholders')
  await shot('p6-add-custom')
  await page.keyboard.press('Escape')
})
await step('admin billing', async () => {
  await page.goto(`${BASE}/admin/billing`, { waitUntil: 'networkidle0' })
  await waitText('Seller accounts')
  await shot('p7-billing', true)
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
