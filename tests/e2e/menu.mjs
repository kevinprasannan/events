// Browser test: top menu bar (default), drop-downs, find a page, switch to the left sidebar and back, admin default.
import puppeteer from 'puppeteer-core'
const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 800 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) {
    const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
    tokens[id] = (await r.json()).token
  }
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}
const hasSidebar = () => page.evaluate(() => { const a = document.querySelector('aside'); return !!a && getComputedStyle(a).display !== 'none' })
const clickBtn = (t) => page.evaluate((x) => { const b = [...document.querySelectorAll('header button')].find((e) => e.textContent.trim().startsWith(x)); b?.click(); return !!b }, t)

await step('agent: top menu by default', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  if (await hasSidebar()) throw new Error('sidebar shown')
  const labels = await page.evaluate(() => [...document.querySelectorAll('header a, header button')].map((e) => e.textContent.trim()).filter(Boolean))
  for (const l of ['Dashboard', 'CRM', 'Book', 'My bookings', 'Inventory', 'Network', 'Money']) if (!labels.some((x) => x.startsWith(l))) throw new Error(`missing ${l}: ${labels.join('|')}`)
  await shot('m1-top')
})
await step('agent: Buy drop-down opens Search', async () => {
  if (!(await clickBtn('Book'))) throw new Error('no Book')
  await wait(200); await shot('m2-buy')
  await page.evaluate(() => [...document.querySelectorAll('header a')].find((a) => a.textContent.trim() === 'Search')?.click())
  await page.waitForFunction(() => location.pathname === '/app/search', { timeout: 5000 })
})
await step('agent: account menu and find a page', async () => {
  await page.click('button[aria-label="My account"]'); await wait(200)
  const t = await page.evaluate(() => document.querySelector('header').textContent)
  for (const x of ['My Profile', 'Plans & Status', 'Support', 'Logout', 'On the left']) if (!t.includes(x)) throw new Error(`account menu missing ${x}`)
  await shot('m3-account')
  await page.keyboard.press('Escape')
  await page.click('button[aria-label="Find a page"]'); await wait(200)
  await page.type('header input[placeholder="Find a page"]', 'stock')
  await page.waitForFunction(() => [...document.querySelectorAll('header a')].some((a) => a.textContent.includes('Stock risk')), { timeout: 3000 })
  await shot('m4-find')
})
await step('agent: switch to the left sidebar (remembered)', async () => {
  await page.keyboard.press('Escape')
  await page.click('button[aria-label="My account"]'); await wait(200)
  await page.evaluate(() => [...document.querySelectorAll('header button')].find((b) => b.textContent.trim() === 'On the left')?.click())
  await wait(300)
  if (!(await hasSidebar())) throw new Error('sidebar not shown')
  await page.reload({ waitUntil: 'networkidle0' })
  if (!(await hasSidebar())) throw new Error('choice not remembered')
  await shot('m5-side')
  await page.evaluate(() => [...document.querySelectorAll('aside button')].find((b) => b.textContent.trim() === 'On top')?.click())
  await wait(300)
  if (await hasSidebar()) throw new Error('back to top failed')
})
await step('admin: top menu with drop-downs, sets default to sidebar', async () => {
  const t = await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(BASE + '/admin', { waitUntil: 'networkidle0' })
  if (await hasSidebar()) throw new Error('sidebar shown')
  if (!(await clickBtn('Marketplace'))) throw new Error('no Marketplace')
  await wait(200); await shot('m6-admin')
  await page.keyboard.press('Escape')
  // The default for everyone is on Settings → Appearance now.
  await page.goto(BASE + '/admin/appearance', { waitUntil: 'networkidle0' })
  await page.waitForFunction(() => document.body.textContent.includes('Default for everyone'))
  const put = page.waitForResponse((r) => r.url().endsWith('/api/ui') && r.request().method() === 'PUT')
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('section')].find((c) => c.textContent.includes('Default for everyone'))
    ;[...card.querySelectorAll('button')].find((b) => b.textContent.includes('On the left'))?.click()
  })
  await wait(200)
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Save for everyone'))?.click())
  await put
  const d = await (await fetch(`${BASE}/api/ui`, { headers: { Authorization: `Bearer ${t}` } })).json()
  if (d.menuLayout !== 'side') throw new Error(JSON.stringify(d))
  await login('buyer@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  if (!(await hasSidebar())) throw new Error('default not applied')
  const r = await fetch(`${BASE}/api/ui`, { method: 'PUT', headers: { Authorization: `Bearer ${tokens['buyer@eventgaruda.com']}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ menuLayout: 'top' }) })
  if (r.status !== 403) throw new Error(`buyer PUT ${r.status}`)
  const r2 = await fetch(`${BASE}/api/ui`, { method: 'PUT', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ menuLayout: 'top' }) })
  if (!r2.ok) throw new Error('reset failed')
})
await step('phone: bottom tabs, no top menu', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  const vis = await page.evaluate(() => ({ tabs: getComputedStyle(document.querySelector('nav[aria-label=Main]')).display !== 'none', w: document.documentElement.scrollWidth }))
  if (!vis.tabs || vis.w > 391) throw new Error(JSON.stringify(vis))
})
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
