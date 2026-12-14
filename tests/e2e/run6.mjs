// Browser test: lowest-fare deals and Google comparison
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
const scrollTo = (t) => page.evaluate((x) => [...document.querySelectorAll('h1,h2,h3,p,span,label')].find((e) => e.textContent.includes(x))?.scrollIntoView({ block: 'start' }), t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id, pw = 'Demo@1234') {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => localStorage.setItem('m4t.token', t), token)
}

await step('public homepage lowest fares', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await waitText("Today's best deals")
  await scrollTo("Today's best deals"); await wait(300)
  await shot('d1-home')
  await page.setViewport({ width: 390, height: 844 }); await wait(400)
  await scrollTo("Today's best deals"); await wait(300)
  await shot('d1b-home-mobile')
  await page.setViewport({ width: 1366, height: 900 })
})
await step('marketplace deals strip + badges', async () => {
  await login('buyer@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace?category=Airline`, { waitUntil: 'networkidle0' })
  await waitText('Lowest airline fares'); await waitText('Lowest fare')
  await shot('d2-marketplace', true)
})
await step('item page comparison', async () => {
  await page.goto(`${BASE}/app/marketplace?category=Airline`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.textContent.includes('DEL → DXB Series Fare'))?.click())
  await waitText('Google Flights lowest')
  await shot('d3-item')
})
await step('dashboard strip', async () => {
  await page.goto(`${BASE}/app`, { waitUntil: 'networkidle0' })
  await waitText('Lowest fares for you'); await shot('d4-dashboard')
})
await step('seller market check', async () => {
  await login('skyline@eventgaruda.com')
  await page.goto(`${BASE}/app/inventory/1`, { waitUntil: 'networkidle0' })
  await waitText('Market price check'); await waitText('cheaper than Google')
  await scrollTo('Market price check'); await wait(300)
  await shot('d5-form')
})
await step('admin deals page', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/deals`, { waitUntil: 'networkidle0' })
  await waitText('Compare by category'); await waitText('Cached market prices')
  await shot('d6-admin', true)
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
