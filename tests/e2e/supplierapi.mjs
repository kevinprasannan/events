// Browser test: Supplier APIs. A seller connects the simulated supplier on screen and tests it; a handshake buyer sees the live fares in
// flight search; admin settings and suspend; phone width. Runs on the normal dev API (node tests/e2e/supplierapi.mjs <screenshot folder>).
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const BASE = 'http://127.0.0.1:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
await autoAccept(page)  // the app's own dialogs (24 Nov 2026)
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const waitText = (t, timeout = 15000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}
const clickText = (sel, text) => page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)); if (!el) throw new Error(`no ${s} "${t}"`); el.click() }, sel, text)
const setField = (label, value, tag = 'input') => page.evaluate((l, v, tg) => {
  const box = [...document.querySelectorAll('[role=dialog] label, [role=dialog] div')].find((d) => d.firstChild?.textContent?.trim().toLowerCase().startsWith(l.toLowerCase()) && d.querySelector(tg))
  const el = box.querySelector(tg)
  const proto = tg === 'select' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(tg === 'select' ? 'change' : 'input', { bubbles: true }))
}, label, value, tag)
const day = new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10)

await step('seller: Supplier APIs in the menu; connect the simulated supplier on screen', async () => {
  await login('skyline@demo.m4t')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await page.waitForSelector('a[href="/app/supplier-apis"]')
  await page.goto(BASE + '/app/supplier-apis', { waitUntil: 'networkidle0' })
  await waitText('How it works')
  await clickText('button', 'Connect an API')
  await page.waitForSelector('[role=dialog]')
  await setField('API', 'SIMULATED', 'select')
  await setField('Name for this connection', 'Series fares UI')
  await setField('Booking', 'Instant', 'select')
  await shot('sapi-form')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Connect').click())
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 10000 })
  await waitText('Series fares UI'); await waitText('Live')
})
await step('seller: test the connection', async () => {
  await page.evaluate(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.textContent.includes('Series fares UI')); c.querySelector('button[aria-label="Test the connection"]').click() })
  await page.waitForSelector('[role=dialog]')
  await clickText('[role=dialog] button', 'Search with this account')
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.textContent.includes('Connected'), { timeout: 20000 })
  await shot('sapi-test')
  await page.keyboard.press('Escape')
  await shot('sapi-seller', true)
})
await step('handshake buyer: live fares in flight search, with seller and fare', async () => {
  await login('buyer@demo.m4t')
  await page.goto(`${BASE}/app/flights?trip=OneWay&legs=DEL-BOM-${day}&pax=1-0-0`, { waitUntil: 'networkidle0' })
  await waitText('Live fare', 30000)
  await shot('sapi-search', true)
})
await step('admin: settings, API types, connections; suspend asks a reason', async () => {
  await login('admin@marketplace4travel.com', 'Admin@1234')
  await page.goto(BASE + '/admin/supplier-apis', { waitUntil: 'networkidle0' })
  await waitText('API types'); await waitText('Series fares UI')
  await clickText('button', 'Suspend')
  await page.waitForSelector('[role=dialog]')
  const disabled = await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Suspend').disabled)
  if (!disabled) throw new Error('Suspend allowed without a reason')
  await page.type('[role=dialog] textarea', 'Checking fares')
  await clickText('[role=dialog] button', 'Suspend')
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 10000 })
  await waitText('Suspended by Marketplace4Travel')
  await shot('sapi-admin', true)
  await clickText('button', 'Resume')
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Suspend'), { timeout: 10000 })
})
await step('phone: seller page fits 390 px', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await login('skyline@demo.m4t')
  await page.goto(BASE + '/app/supplier-apis', { waitUntil: 'networkidle0' })
  await waitText('Series fares UI')
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  await shot('sapi-phone', true)
  if (w > 392) throw new Error(`page is ${w}px wide`)
})

await browser.close()
console.log(errors.length ? `\n${errors.length} problem(s):\n` + errors.join('\n') : '\nALL OK')
process.exit(errors.length ? 1 : 0)
