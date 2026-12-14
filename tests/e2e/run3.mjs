// Browser test: open stock booking request without handshake → seller contacts → payment → ticket
import puppeteer from 'puppeteer-core'

const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clickText = async (sel, t) => {
  const ok = await page.evaluate((s, x) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(x) && !e.disabled); if (el) el.click(); return !!el }, sel, t)
  if (!ok) throw new Error(`Not found: ${sel} "${t}"`)
}
const waitText = (t) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout: 10000 }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id, pw = 'Demo@1234') {
  await page.goto(BASE, { waitUntil: 'networkidle0' }); await page.evaluate(() => localStorage.clear())
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await clickText('button', 'Sign in'); await page.waitForSelector('[role=dialog] input')
  const i = await page.$$('[role=dialog] input'); await i[0].type(id); await i[1].type(pw)
  await clickText('[role=dialog] button[type=submit]', 'Login')
  await page.waitForFunction(() => location.pathname.startsWith('/app') || location.pathname.startsWith('/admin'), { timeout: 10000 }); await wait(600)
}

await step('stranger sees price and sends booking request', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(`${BASE}/app/marketplace?category=Hotel`, { waitUntil: 'networkidle0' })
  await shot('r1-marketplace-prices')
  await clickText('a', 'Taj Fort Aguada')
  await waitText('Send booking request')
  await shot('r2-item-open-stock')
  await clickText('button', 'Send booking request')
  await page.waitForSelector('[role=dialog]')
  await page.waitForFunction(() => /₹/.test(document.querySelector('[role=dialog]').innerText))
  await page.type('[role=dialog] input[placeholder="Full name"]', 'Neha Shah')
  await shot('r3-request-modal')
  await clickText('[role=dialog] button[type=submit]', 'Send booking request')
  await waitText('will contact you')
  await shot('r4-request-sent')
})

await step('seller sees request, contacts buyer, marks paid, issues ticket', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(`${BASE}/app/sales`, { waitUntil: 'networkidle0' })
  await clickText('tbody tr', 'Taj Fort Aguada')
  await page.waitForSelector('[role=dialog]')
  await waitText('WhatsApp'); await waitText('Payment pending')
  await wait(800)
  await shot('r5-seller-request')
  await clickText('[role=dialog] button', 'Payment received')
  await wait(500)
  console.log('   dialogs:', await page.$$eval('[role=dialog]', (d) => d.length), 'form open:', await page.evaluate(() => document.querySelector('[role=dialog]').innerText.includes('Mark as received')))
  await page.waitForFunction(() => document.querySelector('[role=dialog]').innerText.includes('Mark as received'))
  console.log('   step: form opened')
  const refInput = await page.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] label')].find((l) => l.textContent.startsWith('Reference'))?.nextElementSibling)
  await refInput.type('UPI-889900')
  console.log('   step: typed ref')
  await clickText('[role=dialog] button', 'Mark as received')
  await page.waitForFunction(() => document.querySelector('[role=dialog]').innerText.includes('UPI-889900'))
  console.log('   step: marked paid')
  await clickText('[role=dialog] button', 'Confirm & issue ticket')
  await page.waitForFunction(() => document.querySelector('[role=dialog]').innerText.includes('Invoice'))
  await shot('r6-ticket-issued')
})

await step('buyer sees confirmed + paid trip', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(`${BASE}/app/trips`, { waitUntil: 'networkidle0' })
  await waitText('Paid')
  await shot('r7-buyer-trips')
})

await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
