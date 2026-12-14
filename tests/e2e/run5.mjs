// Browser test: stock alerts and break-even page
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
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => localStorage.setItem('m4t.token', t), token)
}

await step('dashboard stock alert', async () => {
  await login('skyline@eventgaruda.com')
  await page.goto(`${BASE}/app`, { waitUntil: 'networkidle0' })
  await waitText('Only 5 of 30 seats left')
  await page.evaluate(() => [...document.querySelectorAll('a')].find((h) => h.textContent.includes('Break-even'))?.scrollIntoView({ block: 'center' }))
  await shot('s1-dashboard')
})
await step('inventory list low badge', async () => {
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  await waitText('Low stock'); await shot('s2-inventory')
})
await step('performance page', async () => {
  await page.goto(`${BASE}/app/inventory/1/performance`, { waitUntil: 'networkidle0' })
  await waitText('Break-even chart'); await waitText('On track')
  await shot('s3-perf', true)
  const svg = await page.$$('svg[role=img]')
  await svg[0].scrollIntoView()
  const box = await svg[0].boundingBox()
  await page.mouse.move(box.x + box.width * 0.6, box.y + 120); await wait(300)
  await shot('s4-hover')
  await page.setViewport({ width: 390, height: 844 }); await wait(500)
  await shot('s5-mobile', true)
  await page.setViewport({ width: 1366, height: 900 })
})
await step('form fields', async () => {
  await page.goto(`${BASE}/app/inventory/1`, { waitUntil: 'networkidle0' })
  await waitText('Low-stock alert at')
  await page.evaluate(() => [...document.querySelectorAll('label')].find((h) => h.textContent.includes('Purchase cost'))?.scrollIntoView({ block: 'center' }))
  await shot('s6-form')
})
await step('resale performance', async () => {
  await login('liberty@eventgaruda.com')
  await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' })
  const href = await page.evaluate(() => document.querySelector('tbody a[href^="/app/inventory/"]')?.getAttribute('href'))
  await page.goto(`${BASE}${href}/performance`, { waitUntil: 'networkidle0' })
  await waitText('no upfront cost'); await shot('s7-resale', true)
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
