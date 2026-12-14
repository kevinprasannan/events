// AI search & requests screens (23 Nov 2026). Needs the API with Ai__Simulated=true (tests/run-suites.sh) or a provider key.
// Usage: node tests/e2e/ai.mjs [outDir]
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const has = (page, t) => page.evaluate((x) => document.body.textContent.includes(x), t)
const until = async (page, t) => { for (let k = 0; k < 40 && !(await has(page, t)); k++) await wait(200); return has(page, t) }
const clickText = async (page, sel, text) => { for (const b of await page.$$(sel)) if ((await b.evaluate((e) => e.textContent)).includes(text)) { await b.click(); return true } return false }

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewport({ width: 1440, height: 900 })
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
const t = await tok('tickethub@eventgaruda.com', 'Demo@1234')
await page.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
await page.goto(BASE + '/app/marketplace', { waitUntil: 'networkidle2' })
const box = await page.waitForSelector('textarea[aria-label="Ask AI"]', { timeout: 8000 }).catch(() => null)
check('Marketplace: Ask AI box', !!box)
if (box) {
  await box.type('Goa 4N for 2 adults in Dec under 60k')
  await clickText(page, 'button', 'Ask AI')
  check('AI reads it (summary shown)', await until(page, 'Understood:') && await has(page, 'Goa'))
  await page.screenshot({ path: `${out}/ai-market.png` })
  await wait(2500) // Ask searches at once now (no 'Search with this' click; 27 Nov 2026)
  check('Ask searched at once: destination Goa, or loosened with a note', await page.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Goa') || !!document.querySelector('[data-ai-note]')))
  await clickText(page, 'button', 'Send as a product request'); await wait(1500)
  check('Send as a product request: the form opens filled', await until(page, 'New product request') && await page.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value.startsWith('Goa 4N'))))
  await page.screenshot({ path: `${out}/ai-request.png` })
  check('Fill with AI inside the form', await has(page, 'Fill with AI'))
}

// AI cost: bookings earn free AI (26 Nov 2026): with the admin switch on, the balance line under the AI box and the card on Wallet & Services (phone width too).
const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const H = (x) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + x })
const rules = await (await fetch(BASE + '/api/admin/ai/credits', { headers: H(admin) })).json()
await fetch(BASE + '/api/admin/ai/credits', { method: 'PUT', headers: H(admin), body: JSON.stringify({ ...rules, enabled: true, freePerDay: 5, creditsPerBooking: 10 }) })
await page.goto(BASE + '/app/marketplace', { waitUntil: 'networkidle2' })
check('AI box shows the balance line (free today · earned credits)', await until(page, 'AI today:') && await has(page, 'of 5 free') && await has(page, 'earned credit'))
await page.setViewport({ width: 390, height: 844 })
await page.goto(BASE + '/app/price-service', { waitUntil: 'networkidle2' })
check('Wallet & Services: AI requests card', await until(page, 'AI requests') && await has(page, 'Free today') && await has(page, 'Earned credits'))
check('Wallet & Services fits the phone (390 px)', await page.evaluate(() => document.documentElement.scrollWidth <= 392))
await page.screenshot({ path: `${out}/ai-credits-wallet.png` })
await page.setViewport({ width: 1440, height: 900 })
await page.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
await page.goto(BASE + '/admin/ai', { waitUntil: 'networkidle2' })
check('Admin → AI: free quota and booking credits section', await until(page, 'free quota and booking credits') && await has(page, 'Top agencies by AI use this month'))
await page.screenshot({ path: `${out}/ai-credits-admin.png`, fullPage: true })
await fetch(BASE + '/api/admin/ai/credits', { method: 'PUT', headers: H(admin), body: JSON.stringify(rules) })
check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
