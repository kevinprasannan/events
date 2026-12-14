// Browser test: movie/event ticket resale (agent buy & sell, invoice, portal traveller, admin)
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
const field = async (label, value) => {
  const ok = await page.evaluate((l) => { const lab = [...document.querySelectorAll('[role=dialog] label, label')].find((x) => x.textContent.trim().toLowerCase().startsWith(l.toLowerCase())); const input = lab?.querySelector('input,textarea,select') ?? lab?.parentElement?.querySelector('input,textarea,select'); if (input) { input.setAttribute('data-t', '1'); return true } return false }, label)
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

await step('agent browses resale tickets', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(`${BASE}/app/tickets`, { waitUntil: 'networkidle0' })
  await waitText('Kaavalan Returns'); await waitText('below printed price')
  await shot('t1-browse', true)
})
await step('agent buys a ticket (simulated payment) and downloads', async () => {
  await page.evaluate(() => { const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('Kaavalan')); [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Buy')).click() })
  await waitText('Simulated')
  await clickText('[role=dialog] button', 'Pay')
  await page.waitForFunction(() => /successful|paid/i.test(document.querySelector('[role=dialog]')?.textContent ?? ''), { timeout: 10000 })
  await page.keyboard.press('Escape'); await wait(300)
  await page.goto(`${BASE}/app/tickets?tab=purchases`, { waitUntil: 'networkidle0' })
  await waitText('Paid · payment held'); await waitText('It worked')
  await shot('t2-purchases')
})
await step('resale invoice', async () => {
  const ref = await page.evaluate(() => document.querySelector('.font-mono')?.textContent)
  await page.goto(`${BASE}/print/ticket/${ref}`, { waitUntil: 'networkidle0' })
  await waitText('Resale ticket invoice'); await shot('t3-invoice')
})
await step('seller form enforces printed-price cap', async () => {
  await login('skyline@eventgaruda.com')
  await page.goto(`${BASE}/app/tickets`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Resell a ticket')
  await page.waitForSelector('[role=dialog]')
  await field('Movie name', 'Big Screen Test')
  await field('Venue', 'PVR Saket'); await field('City', 'New Delhi')
  await field('Printed price', '1000'); await field('Your selling price', '1200')
  await waitText("above the allowed")
  await shot('t4-sell-cap')
})
await step('portal traveller tickets page', async () => {
  await page.evaluate(() => localStorage.clear())
  await page.goto(`${BASE}/p/wanderlust/tickets`, { waitUntil: 'networkidle0' })
  await waitText('Movie & event tickets'); await waitText('Indie Folk Night')
  await shot('t5-portal-tickets')
  await page.evaluate(() => { const card = [...document.querySelectorAll('div.rounded-xl')].find((c) => c.textContent.includes('Indie Folk') && c.querySelector('button')); card.querySelector('button').click() })
  await page.waitForSelector('[role=dialog]')
  await field('Your name', 'Asha'); await field('Email', 'asha@example.com'); await field('Mobile', '9000011111')
  await clickText('[role=dialog] button', 'Pay')
  await waitText('Test mode'); await clickText('[role=dialog] button', '(test)')
  await waitText('Download ticket'); await waitText('Resale ticket invoice')
  await shot('t6-portal-purchase', true)
})
await step('admin ticket resale', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(`${BASE}/admin/tickets`, { waitUntil: 'networkidle0' })
  await clickText('button', 'Sales & payouts'); await waitText('Held:')
  await shot('t7-admin-sales')
  await clickText('button', 'Rules'); await waitText('Anti-black-market limits')
  await shot('t8-admin-rules')
})
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
