// Browser test: Settings → Appearance (font, size, spacing, colour, dark), own choice vs admin default, phone width.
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
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}
// Clicks an option button in the "Just for me" card (or the named card).
const pick = (text, card = 'Just for me') => page.evaluate((t, c) => {
  const sec = [...document.querySelectorAll('section')].find((s) => s.textContent.includes(c))
  const b = [...sec.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(t))
  b?.click(); return !!b
}, text, card)
const html = () => page.evaluate(() => ({ ...document.documentElement.dataset, font: document.documentElement.style.getPropertyValue('--font-sans'), bg: getComputedStyle(document.body).backgroundColor, size: getComputedStyle(document.documentElement).fontSize }))

await step('agent: Appearance page in the Account menu', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app/appearance', { waitUntil: 'networkidle0' })
  await waitText('Just for me')
  const h = await html()
  if (h.theme !== 'purple' || h.mode !== 'light') throw new Error(JSON.stringify(h))
  await shot('a1-default', true)
})
await step('agent: Poppins, large, compact, blue, dark', async () => {
  for (const t of ['Aa Poppins', 'A Large', 'Compact', 'Blue', 'Dark']) if (!(await pick(t))) throw new Error('no option ' + t)
  await wait(800)
  const h = await html()
  if (h.theme !== 'blue' || h.mode !== 'dark' || h.density !== 'compact' || !h.font.includes('Poppins') || h.size !== '18px') throw new Error(JSON.stringify(h))
  if (h.bg !== 'rgb(18, 19, 25)') throw new Error('dark background not applied: ' + h.bg)
  await shot('a2-dark', true)
})
await step('agent: the look stays on other pages and after reload', async () => {
  await page.goto(BASE + '/app/marketplace', { waitUntil: 'networkidle0' }); await wait(800)
  const h = await html()
  if (h.mode !== 'dark' || h.theme !== 'blue') throw new Error(JSON.stringify(h))
  await shot('a3-market-dark')
  await page.goto(BASE + '/app/trips', { waitUntil: 'networkidle0' }); await wait(500); await shot('a4-trips-dark')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' }); await wait(500); await shot('a5-home-dark')
})
await step('phone: extra large text still fits', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(BASE + '/app/appearance', { waitUntil: 'networkidle0' })
  if (!(await pick('A Extra large'))) throw new Error('no Extra large'); await wait(500)
  for (const u of ['/app/appearance', '/app', '/app/marketplace']) {
    await page.goto(BASE + u, { waitUntil: 'networkidle0' }); await wait(400)
    const w = await page.evaluate(() => document.documentElement.scrollWidth)
    if (w > 391) throw new Error(`${u} is ${w}px wide`)
  }
  await shot('a6-phone', true)
  await page.setViewport({ width: 1366, height: 900 })
})
await step('public website keeps its own look', async () => {
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' }); await wait(300)
  const h = await html()
  if (h.mode || h.theme) throw new Error(JSON.stringify(h))
})
await step('agent: back to the default', async () => {
  await page.goto(BASE + '/app/appearance', { waitUntil: 'networkidle0' })
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Use the default'))?.click())
  await wait(500)
  const h = await html()
  if (h.mode !== 'light' || h.theme !== 'purple') throw new Error(JSON.stringify(h))
})
await step('admin: default for everyone (teal), agents get it', async () => {
  const t = await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(BASE + '/admin/appearance', { waitUntil: 'networkidle0' })
  await waitText('Default for everyone')
  await pick('Teal', 'Default for everyone'); await pick('Aa Nunito', 'Default for everyone')
  await page.evaluate(() => [...document.querySelectorAll('section')].find((s) => s.textContent.includes('Default for everyone'))?.scrollIntoView())
  await shot('a7-admin')
  const put = page.waitForResponse((r) => r.url().endsWith('/api/ui') && r.request().method() === 'PUT')
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Save for everyone'))?.click())
  await put
  await login('buyer@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' }); await wait(500)
  const h = await html()
  if (h.theme !== 'teal' || !h.font.includes('Nunito')) throw new Error(JSON.stringify(h))
  await shot('a8-buyer-teal')
  const r = await fetch(`${BASE}/api/ui`, { method: 'PUT', headers: { Authorization: `Bearer ${tokens['buyer@eventgaruda.com']}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ menuLayout: 'top' }) })
  if (r.status !== 403) throw new Error(`buyer PUT ${r.status}`)
  const r2 = await fetch(`${BASE}/api/ui`, { method: 'PUT', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ menuLayout: 'top' }) })
  const d = await r2.json()
  if (d.theme !== 'purple' || d.font !== 'inter') throw new Error('reset failed ' + JSON.stringify(d))
})
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
