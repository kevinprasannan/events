// Browser test: exchange rates. UAE agency sees INR listings in AED with the ROE note; currency settings (platform / own ROE); admin ROE page.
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
const waitText = (t, timeout = 12000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'top'); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}

await step('admin: ROE page with today\'s market rates', async () => {
  const t = await login('admin@eventgaruda.com', 'Admin@1234')
  await fetch(`${BASE}/api/admin/roe/fetch`, { method: 'POST', headers: { Authorization: `Bearer ${t}` } })
  await page.goto(BASE + '/admin/roe', { waitUntil: 'networkidle0' })
  await waitText('Exchange rates (ROE)'); await waitText('Last update')
  await shot('r1-admin', true)
})
await step('UAE agency: INR listing shows ≈ AED', async () => {
  const t = await login('desert@eventgaruda.com')
  const items = (await (await fetch(`${BASE}/api/marketplace?pageSize=100`, { headers: { Authorization: `Bearer ${t}` } })).json()).items
  const inr = items.find((i) => i.currency === 'INR' && i.price)
  if (!inr) throw new Error('no INR listing visible to the UAE agency')
  await page.goto(`${BASE}/app/marketplace/${inr.id}`, { waitUntil: 'networkidle0' })
  await waitText('≈ AED')
  await shot('r2-listing')
})
await step('UAE agency: currency settings (platform ROE, then own)', async () => {
  await page.goto(BASE + '/app/currency', { waitUntil: 'networkidle0' })
  await waitText('Platform ROE')
  await page.evaluate(() => [...document.querySelectorAll('h2,h3,section')].find((e) => e.textContent.includes('Market & currency'))?.scrollIntoView({ block: 'start' }))
  await shot('r3-settings')
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('My own ROE')).click())
  await waitText('My exchange rates (ROE)'); await wait(200)
  await shot('r4-own')
})
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
