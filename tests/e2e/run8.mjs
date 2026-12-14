// Browser test: own portal (owner screens + the portal website B2C/B2B), partner API page, admin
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
const type = async (label, value) => {
  const ok = await page.evaluate((l) => { const lab = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().toLowerCase().startsWith(l.toLowerCase())); const input = lab?.querySelector('input,textarea') ?? (lab?.htmlFor ? document.getElementById(lab.htmlFor) : null) ?? lab?.parentElement?.querySelector('input,textarea'); if (input) { input.setAttribute('data-t', '1'); return true } return false }, label)
  if (!ok) throw new Error(`No field ${label}`)
  await page.type('[data-t="1"]', value); await page.evaluate(() => document.querySelector('[data-t="1"]')?.removeAttribute('data-t'))
}
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
async function login(id, pw = 'Demo@1234') {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
  const { token } = await r.json()
  await page.goto(BASE, { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, token)
}

await step('owner: My Portal settings', async () => {
  await login('buyer@eventgaruda.com')
  await page.goto(`${BASE}/app/my-portal`, { waitUntil: 'networkidle0' })
  await waitText('Portal add-on active'); await waitText('Sub-agents (B2B)')
  await shot('c1-my-portal', true)
  await page.goto(`${BASE}/app/my-portal?tab=products`, { waitUntil: 'networkidle0' })
  await waitText('Your cost'); await shot('c2-products')
})
await step('portal website: traveller books and pays', async () => {
  await page.evaluate(() => localStorage.clear())
  await page.goto(`${BASE}/p/wanderlust`, { waitUntil: 'networkidle0' })
  await waitText('Wanderlust Holidays'); await waitText('DEL → DXB')
  await shot('c3-site-home', true)
  await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.textContent.includes('DEL → DXB Series'))?.click())
  await waitText('Book & pay')
  await page.type('input[placeholder="Traveller 1 full name"]', 'Meera Iyer')
  await type('Email', 'meera@example.com'); await type('Mobile', '9876500000')
  await page.waitForFunction(() => document.body.textContent.includes('Total'), { timeout: 10000 })
  await shot('c4-site-item')
  await clickText('button[type=submit]', 'Book & pay')
  await waitText('Complete your payment')
  await clickText('[role=dialog] button', 'Pay ')
  await waitText('Test mode'); await clickText('[role=dialog] button', '(test)')
  await waitText('Booking reference'); await waitText('confirmed')
  await shot('c5-site-booking')
})
await step('portal website: sub-agent login + credit booking', async () => {
  await page.goto(`${BASE}/p/wanderlust/login`, { waitUntil: 'networkidle0' })
  await type('Email', 'subagent@eventgaruda.com'); await type('Password', 'Demo@1234')
  await clickText('button', 'Log in')
  await waitText('Welcome back, Priya')
  await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.textContent.includes('Rohtang'))?.click())
  await waitText('Book on credit')
  await page.type('input[placeholder="Traveller 1 full name"]', 'Arjun K')
  await page.waitForFunction(() => document.body.textContent.includes('Total'), { timeout: 10000 })
  await clickText('button[type=submit]', 'Book on credit')
  await waitText('Booking reference')
  await shot('c6-subagent-booking')
  await page.goto(`${BASE}/p/wanderlust/bookings`, { waitUntil: 'networkidle0' })
  await waitText('My bookings'); await shot('c7-subagent-list')
})
await step('owner sees orders with margin', async () => {
  await login('buyer@eventgaruda.com')
  await page.goto(`${BASE}/app/my-portal?tab=orders`, { waitUntil: 'networkidle0' })
  await waitText('Your margin'); await shot('c8-orders')
})
await step('partner API page', async () => {
  await login('skyline@eventgaruda.com')
  await page.goto(`${BASE}/app/partner-api`, { waitUntil: 'networkidle0' })
  await waitText('TravelBox Portal'); await shot('c9-partner-api', true)
})
await step('admin portals page', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/portals`, { waitUntil: 'networkidle0' })
  await waitText('Wanderlust Holidays'); await shot('c10-admin-portals', true)
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
