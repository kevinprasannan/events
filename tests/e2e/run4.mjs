// Browser test: markets, display currency, resale chain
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
const clickText = async (sel, t) => {
  const ok = await page.evaluate((s, x) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(x) && !e.disabled); if (el) el.click(); return !!el }, sel, t)
  if (!ok) throw new Error(`Not found: ${sel} "${t}"`)
}
const waitText = (t) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout: 10000 }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => localStorage.setItem('m4t.token', t), token)
}

await step('register page has market selector', async () => {
  await page.goto(`${BASE}/become-an-agent`, { waitUntil: 'networkidle0' })
  await waitText('United Arab Emirates')
  await shot('m0-register-market')
})

await step('US buyer sees US resale in USD and books it (3-level chain)', async () => {
  await login('tickethub@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace`, { waitUntil: 'networkidle0' })
  await waitText('Delhi to Dubai on Emirates')
  await shot('m1-us-marketplace')
  await clickText('a', 'Delhi to Dubai on Emirates')
  await waitText('Book now')
  await shot('m2-us-item')
  await clickText('button', 'Book now')
  await page.waitForSelector('[role=dialog]')
  await page.waitForFunction(() => { const b = document.querySelector('[role=dialog] button[type=submit]'); return b && !b.disabled }, { timeout: 10000 })
  await clickText('[role=dialog] button[type=submit]', 'Confirm booking')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.innerText.includes('Booking placed'), { timeout: 10000 })
  await waitText('confirmed')
})

await step('India buyer sees UAE safari with converted price (own ROE)', async () => {
  await login('buyer@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace?category=Activity`, { waitUntil: 'networkidle0' })
  await waitText('Desert Safari')
  await page.waitForFunction(() => /≈ ₹/.test(document.body.innerText), { timeout: 8000 })
  await shot('m3-fx-display')
})

await step('profile currency settings', async () => {
  await page.goto(`${BASE}/app/currency`, { waitUntil: 'networkidle0' })
  await waitText('Add rate')
  await page.evaluate(() => [...document.querySelectorAll('h2')].find((h) => h.textContent.includes('Market & currency'))?.scrollIntoView())
  await wait(300)
  await shot('m4-currency-settings')
})

let resaleUrl
await step('Coastal resells Skyline fare', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace?category=Airline`, { waitUntil: 'networkidle0' })
  await clickText('a', 'DEL → DXB')
  await waitText('Resell this')
  await clickText('button', 'Resell this')
  await page.waitForSelector('[role=dialog]')
  const inputs = await page.$$('[role=dialog] input[type=number]')
  // inputs: agent, handshake, open amounts (currency same → no fx input)
  await inputs[inputs.length - 1].click({ clickCount: 3 }); await inputs[inputs.length - 1].type('900')
  await shot('m5-resell-modal')
  await clickText('[role=dialog] button[type=submit]', 'Create resale listing')
  await page.waitForFunction(() => /\/app\/inventory\/\d+$/.test(location.pathname), { timeout: 10000 })
  await waitText('Supply (resale)')
  resaleUrl = page.url()
  await shot('m6-resale-edit')
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  await waitText('Resale · from Skyline')
  await shot('m7-my-inventory-resale')
})

await step('Desert Rose sees resale sale with supplier status', async () => {
  await login('desert@eventgaruda.com')
  await page.goto(`${BASE}/app/sales`, { waitUntil: 'networkidle0' })
  await clickText('tbody tr', 'Delhi → Dubai')
  await page.waitForSelector('[role=dialog]')
  await waitText('your purchase from your supplier')
  await shot('m8-reseller-sale')
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
