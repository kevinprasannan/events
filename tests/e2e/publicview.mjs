// Browser test: what the public sees (Teaser by default): short result lists with the "log in / become an agent" note, admin card, phone width.
// Run on a normally started API with sample data (6 events, so the teaser keeps some back).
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
const waitText = (t, timeout = 15000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)
// Picks the first real option in each empty drop-down, then presses Search.
async function runSearch() {
  await page.waitForSelector('select', { timeout: 10000 }).catch(() => {})
  for (let round = 0; round < 3; round++) {
    for (const sel of await page.$$('select')) {
      const v = await sel.evaluate((e) => (e.value ? null : [...e.options].find((o) => o.value && !o.disabled)?.value ?? null))
      if (v) { await sel.select(v); await new Promise((r) => setTimeout(r, 300)) }
    }
  }
  const ok = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Search/.test(x.textContent.trim()) && !x.disabled); b?.click(); return !!b })
  // Event search runs as soon as its filters change: no Search button there.
  await new Promise((r) => setTimeout(r, ok ? 300 : 1500))
}

await step('public event search: teaser note', async () => {
  await page.goto(`${BASE}/search?cat=Event`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => localStorage.clear())
  const r = await page.evaluate(async () => (await fetch('/api/public/search/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json())
  if (!r.teaser || r.events.length > 3 || !r.more) throw new Error('not a teaser: ' + JSON.stringify({ t: r.teaser, n: r.events.length, more: r.more }))
  // Run the search through the page's own form
  await runSearch()
  await waitText('for registered agents')
  await shot('v1-event-teaser', true)
})
await step('phone: teaser fits', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(`${BASE}/search?cat=Event`, { waitUntil: 'networkidle0' })
  await runSearch()
  await waitText('for registered agents')
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  if (w > 391) throw new Error(`page is ${w}px wide`)
  await shot('v4-phone', true)
})
await step('admin card', async () => {
  await page.setViewport({ width: 1366, height: 900 })
  const tok = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await page.goto(BASE + '/admin/website?tab=visibility', { waitUntil: 'networkidle0' })
  await waitText('What the public sees')
  await page.evaluate(() => [...document.querySelectorAll('h2,h3,section')].find((e) => e.textContent.includes('What the public sees'))?.scrollIntoView({ block: 'start' }))
  await shot('v5-admin')
})
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
