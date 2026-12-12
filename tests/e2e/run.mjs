// Browser smoke test for Marketplace4Travel. Usage: node run.mjs <outDir>
import puppeteer from 'puppeteer-core'

const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`))
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))

const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, fullPage: false })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clickText = async (selector, text) => {
  const ok = await page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().includes(t))
    if (el) el.click()
    return !!el
  }, selector, text)
  if (!ok) throw new Error(`Not found: ${selector} "${text}"`)
}
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(`${name}: ${e.message}`); await shot(`fail-${name.replace(/\W+/g, '_')}`) }
}

async function login(id, pw) {
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.clear())
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await clickText('button', 'Login / Partner Signup')
  await page.waitForSelector('[role=dialog] input')
  const inputs = await page.$$('[role=dialog] input')
  await inputs[0].type(id)
  await inputs[1].type(pw)
  await clickText('[role=dialog] button[type=submit]', 'Login')
  await page.waitForFunction(() => location.pathname.startsWith('/app') || location.pathname.startsWith('/admin'), { timeout: 10000 })
  await wait(800)
}

await step('home', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await shot('01-home')
  await page.setViewport({ width: 390, height: 844 })
  await shot('01-home-mobile')
  await page.setViewport({ width: 1366, height: 900 })
})

await step('otp login (buyer)', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await clickText('button', 'Login / Partner Signup')
  await page.waitForSelector('[role=dialog] input')
  await clickText('[role=dialog] button', 'OTP')
  await (await page.$('[role=dialog] input')).type('9811000005')
  await clickText('[role=dialog] button[type=submit]', 'Generate OTP')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.textContent.includes('Your OTP is'))
  const code = await page.evaluate(() => document.querySelector('[role=dialog] b.font-mono')?.textContent)
  await page.type('[role=dialog] input[autocomplete=one-time-code]', code)
  await shot('02-otp')
  await clickText('[role=dialog] button[type=submit]', 'Verify')
  await page.waitForFunction(() => location.pathname === '/app', { timeout: 10000 })
  await wait(800)
  await shot('03-dashboard-buyer')
})

await step('marketplace', async () => {
  await page.goto(`${BASE}/app/marketplace`, { waitUntil: 'networkidle0' })
  await shot('04-marketplace')
})

await step('request access to Coastal', async () => {
  await page.goto(`${BASE}/app/marketplace?category=Hotel`, { waitUntil: 'networkidle0' })
  await clickText('a', 'Taj Fort Aguada')
  await page.waitForFunction(() => document.body.textContent.includes('Supplier'))
  await wait(400)
  await shot('05-item-request-only')
  // Seed data already has a pending request from this buyer to Coastal, so the page shows the pending state.
})

await step('book DEL-DXB online', async () => {
  await page.goto(`${BASE}/app/marketplace?category=Airline`, { waitUntil: 'networkidle0' })
  await clickText('a', 'DEL → DXB')
  await page.waitForFunction(() => document.body.textContent.includes('Book now'))
  await shot('06-item-connected')
  await clickText('button', 'Book now')
  await page.waitForSelector('[role=dialog]')
  await page.type('[role=dialog] input[placeholder="Full name"]', 'Meera Iyer')
  await shot('07-book-modal')
  await clickText('[role=dialog] button[type=submit]', 'Confirm booking')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.textContent.includes('Booking placed'), { timeout: 10000 })
  await shot('08-booked')
})

await step('my trips', async () => {
  await page.goto(`${BASE}/app/trips`, { waitUntil: 'networkidle0' })
  await shot('09-trips')
})

await step('seller: skyline network & sales', async () => {
  await login('skyline@demo.m4t', 'Demo@1234')
  await page.goto(`${BASE}/app/network`, { waitUntil: 'networkidle0' })
  await shot('10-handshake-inbox')
  await clickText('button', 'Accept')
  await page.waitForSelector('[role=dialog]')
  await shot('11-accept-terms')
  await clickText('[role=dialog] button[type=submit]', 'Accept handshake')
  await wait(800)
  await page.goto(`${BASE}/app/network?tab=buyers`, { waitUntil: 'networkidle0' })
  await shot('12-my-buyers')
})

await step('seller: create hotel inventory', async () => {
  await page.goto(`${BASE}/app/inventory/new`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Hotel')
  await page.type('input[placeholder="Taj Fort Aguada | Sea View Room"]', 'The Leela Palace | Premier Room')
  await page.type('input[placeholder="Goa"]', 'New Delhi')
  const dates = await page.$$('input[type=date]')
  await page.evaluate(() => { const el = document.querySelectorAll('input[type=date]')[0]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2026-12-25'); el.dispatchEvent(new Event('input', { bubbles: true })) })
  const labels = await page.$$eval('label.label', (ls) => ls.map((l) => l.textContent))
  const hotelIdx = labels.findIndex((l) => l.startsWith('Hotel name'))
  const inputs = await page.$$('label.label + input, label.label + select, label.label + textarea')
  await inputs[hotelIdx].type('The Leela Palace')
  await page.evaluate(() => {
    const set = (label, value) => {
      const l = [...document.querySelectorAll('label.label')].find((x) => x.textContent.startsWith(label))
      const el = l.nextElementSibling
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    }
    set('Total quantity', '10')
    set('Net price', '18500')
    set('Star rating', '5')
  })
  await clickText('label', 'Marketplace')
  await shot('13-inventory-form')
  await page.screenshot({ path: `${out}/13b-inventory-form-full.png`, fullPage: true })
  await clickText('button[type=submit]', 'Publish inventory')
  await page.waitForFunction(() => location.pathname === '/app/inventory', { timeout: 10000 })
  await wait(500)
  await shot('14-my-inventory')
})

await step('admin', async () => {
  await login('admin@marketplace4travel.com', 'Admin@1234')
  await shot('15-admin')
  await page.goto(`${BASE}/admin/agents`, { waitUntil: 'networkidle0' })
  await shot('16-admin-agents')
})

await step('plans (basic buyer)', async () => {
  await login('globe@demo.m4t', 'Demo@1234')
  await page.goto(`${BASE}/app/plans`, { waitUntil: 'networkidle0' })
  await shot('17-plans')
  await page.goto(`${BASE}/app/inventory/new`, { waitUntil: 'networkidle0' })
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
