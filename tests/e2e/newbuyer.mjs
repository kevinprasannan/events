// Browser walk-through: a brand-new agent registers (Basic plan = buyer only) and looks around.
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
const field = async (label, value) => {
  const ok = await page.evaluate((l) => { const lab = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().toLowerCase().startsWith(l.toLowerCase())); const input = lab?.querySelector('input,textarea,select') ?? lab?.parentElement?.querySelector('input,textarea,select'); if (input) { input.setAttribute('data-t', '1'); return true } return false }, label)
  if (!ok) throw new Error(`No field ${label}`)
  await page.type('[data-t="1"]', value); await page.evaluate(() => document.querySelector('[data-t="1"]')?.removeAttribute('data-t'))
}
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const n = Date.now().toString().slice(-6)

await step('register as a new agent', async () => {
  await page.goto(`${BASE}/become-an-agent`, { waitUntil: 'networkidle0' })
  await field('First name', 'Arjun'); await field('Last name', 'Rao')
  await field('Agency / company name', 'Sunrise Travels')
  await field('Email', `sunrise${n}@example.com`); await field('Mobile number', `98${n}12`)
  await field('City', 'Chennai')
  await page.waitForSelector('[data-heard-from] select'); await page.evaluate(() => { const s = document.querySelector('[data-heard-from] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'Google search'); s.dispatchEvent(new Event('change', { bubbles: true })) })
  await field('Password', 'Demo@1234'); await field('Confirm password', 'Demo@1234')
  await page.evaluate(() => document.querySelector('input[type=checkbox]').click())
  await shot('n1-register-form', true)
  await page.evaluate(() => [...document.querySelectorAll('button[type=submit], form button')].pop().click())
  await page.waitForFunction(() => location.pathname.startsWith('/app'), { timeout: 10000 })
  await wait(1500)
})
await step('dashboard after first login', async () => { await shot('n2-dashboard', true) })
await step('marketplace', async () => { await page.goto(`${BASE}/app/marketplace`, { waitUntil: 'networkidle0' }); await wait(800); await shot('n3-marketplace') })
await step('locked seller feature', async () => { await page.goto(`${BASE}/app/inventory`, { waitUntil: 'networkidle0' }); await wait(800); await shot('n4-inventory-locked') })
await step('plans page', async () => { await page.goto(`${BASE}/app/plans`, { waitUntil: 'networkidle0' }); await wait(800); await shot('n5-plans', true) })
console.log('menu:', await page.evaluate(() => [...document.querySelectorAll('aside a')].map((a) => a.textContent.trim()).join(' | ')))
await browser.close()
console.log('\nErrors:', errors.length ? '\n' + errors.join('\n') : 'none')
