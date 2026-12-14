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
  await clickText('button', 'Sign in')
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
  await clickText('button', 'Sign in')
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

await step('a supplier without a handshake: Coastal festival', async () => {
  await page.goto(`${BASE}/app/marketplace?category=Event`, { waitUntil: 'networkidle0' })
  await clickText('a', 'Sunset Beats Festival')
  await page.waitForFunction(() => document.body.textContent.includes('Ticket prices'))
  await wait(400)
  await shot('05-item-request-only')
  // Seed data already has a pending request from this buyer to Coastal, so the page shows the pending state.
})

await step('handshake supplier: comedy night booking window', async () => {
  await page.goto(`${BASE}/app/marketplace?category=Event`, { waitUntil: 'networkidle0' })
  await clickText('a', 'The Big Laugh Tour')
  await page.waitForFunction(() => /Choose your seats|Choose tickets|Choose a show/.test(document.body.textContent))
  await shot('06-item-connected')
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Book now')?.click())
  await page.waitForSelector('[role=dialog]')
  await wait(600)
  await shot('07-book-modal')
})

await step('my trips', async () => {
  await page.goto(`${BASE}/app/trips`, { waitUntil: 'networkidle0' })
  await shot('09-trips')
})

await step('seller: skyline network & sales', async () => {
  await login('skyline@eventgaruda.com', 'Demo@1234')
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

// Creating an event through the form: tests/e2e/eventform.mjs.

await step('admin', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await shot('15-admin')
  await page.goto(`${BASE}/admin/agents`, { waitUntil: 'networkidle0' })
  await shot('16-admin-agents')
})

await step('plans (basic buyer)', async () => {
  await login('globe@eventgaruda.com', 'Demo@1234')
  await page.goto(`${BASE}/app/plans`, { waitUntil: 'networkidle0' })
  await shot('17-plans')
  await page.goto(`${BASE}/app/inventory/new`, { waitUntil: 'networkidle0' })
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
