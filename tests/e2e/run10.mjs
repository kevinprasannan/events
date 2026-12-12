// Browser test: flight search (agent search form, compare sellers, return booking, admin, public page, portal)
import puppeteer from 'puppeteer-core'
const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 900 })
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
}
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const d20 = day(20), d27 = day(27)

await step('agent searches with the form (airport picker)', async () => {
  await login('buyer@demo.m4t')
  await page.goto(`${BASE}/app/flights`, { waitUntil: 'networkidle0' })
  await waitText('Flight search')
  await clickText('button', 'Select') // From field
  await page.keyboard.type('delhi'); await waitText('Indira Gandhi'); await page.keyboard.press('Enter')
  await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('Select'))[0].click()) // To field
  await page.keyboard.type('DXB'); await page.keyboard.press('Enter')
  await page.evaluate((d) => { const i = document.querySelector('input[type=date]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, d); i.dispatchEvent(new Event('input', { bubbles: true })) }, d20)
  await clickText('form button[type=submit]', 'Search')
  await waitText('options ·'); await waitText('Emirates')
  await shot('f1-agent-results')
})
await step('compare sellers on the same flight', async () => {
  await page.evaluate(() => { const card = [...document.querySelectorAll('div.rounded-2xl')].find((c) => c.textContent.includes('EK 511') && c.textContent.includes('Compare')); [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Compare')).click() })
  await waitText('Coastal Holidays'); await waitText('Skyline Air Consolidators')
  await page.evaluate(() => [...document.querySelectorAll('div.rounded-2xl')].find((c) => c.textContent.includes('EK 511') && c.textContent.includes('Hide'))?.scrollIntoView({ block: 'center' }))
  await shot('f2-compare-sellers')
})
await step('return trip: pick onward + return, book on credit', async () => {
  await page.goto(`${BASE}/app/flights?trip=Return&legs=DEL-DXB-${d20},DXB-DEL-${d27}&pax=2-0-0&cabin=Economy`, { waitUntil: 'networkidle0' })
  await waitText('Pick onward + return'); await waitText('Round-trip fares')
  // Onward: Skyline's EK 511 from the compare list
  await page.evaluate(() => { const card = [...document.querySelectorAll('div.rounded-2xl')].find((c) => c.textContent.includes('EK 511') && c.textContent.includes('Compare')); [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Compare')).click() })
  await waitText('Skyline Air Consolidators')
  await page.evaluate(() => { const row = [...document.querySelectorAll('div.p-3')].find((r) => r.textContent.includes('Skyline Air Consolidators') && r.querySelector('button')); row.querySelector('button').click() })
  await waitText('EK 512')
  await page.evaluate(() => { const card = [...document.querySelectorAll('div.rounded-2xl')].find((c) => c.textContent.includes('EK 512')); [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Choose').click() })
  await waitText('2 of 2 flights chosen')
  await shot('f3-return-picked')
  await clickText('button', 'Select 2 flights')
  await page.waitForSelector('[role=dialog]'); await waitText('Book on handshake credit')
  const names = await page.$$('[role=dialog] input[placeholder="Full name"]')
  await names[0].type('Ravi Kumar'); await names[1].type('Asha Kumar')
  await shot('f4-book-modal')
  await clickText('[role=dialog] button[type=submit]', 'Confirm booking')
  await waitText('Flights booked'); await shot('f5-booked')
})
await step('round-trip fares tab', async () => {
  await page.keyboard.press('Escape'); await wait(300)
  await clickText('button', 'Round-trip fares'); await waitText('6E 1462')
  await shot('f6-round-trip')
})
await step('admin flight settings', async () => {
  await login('admin@marketplace4travel.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/flights`, { waitUntil: 'networkidle0' })
  await waitText('Live airline API'); await clickText('button', 'Test saved settings'); await waitText('flight(s) found')
  await shot('f7-admin', true)
})
await step('public flight search page', async () => {
  await page.evaluate(() => localStorage.clear())
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' })
  await waitText('Search flights across the network'); await shot('f8-home-box')
  await page.goto(`${BASE}/flights?trip=OneWay&legs=DEL-DXB-${d20}&pax=1-0-0&cabin=Economy`, { waitUntil: 'networkidle0' })
  await waitText('Log in to book'); await waitText('Emirates')
  await shot('f9-public')
})
await step('portal flight search', async () => {
  await page.goto(`${BASE}/p/wanderlust/flights?trip=OneWay&legs=DEL-DXB-${d20}&pax=1-0-0&cabin=Economy`, { waitUntil: 'networkidle0' })
  await waitText('Search flights'); await waitText('EK 511')
  await shot('f10-portal')
  await page.evaluate(() => { const card = [...document.querySelectorAll('div.rounded-2xl')].find((c) => c.textContent.includes('EK 511')); [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Book').click() })
  await waitText('Travellers'); await shot('f11-portal-item')
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
