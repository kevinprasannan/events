// Agents page: sign-up interest per agency (11 Dec 2026): a "Wants: …" line on each row, the agency name opens a right panel with "What they
// wanted at sign-up" next to "What they are now" (plan, bookings, listings, needs wanted vs using); ?open=ID (alerts, to-do) opens it; 390 px.
// Signs up a seller with answers first. Normal API (Development). Usage: node tests/e2e/agencyinterest.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const post = async (path, body, tok) => { const r = await fetch(B + '/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => null)] }
const get = async (path, tok) => (await fetch(B + '/api' + path, { headers: { Authorization: 'Bearer ' + tok } })).json()

const n = Date.now() % 1000000
const name = `Interest e2e ${n}`
const [rs] = await post('/auth/register', { title: 'Mr', firstName: 'Arun', lastName: 'K', agencyName: name, email: `inte2e${n}@example.org`, phone: `97${String(n).padStart(8, '0')}`,
  password: 'Travel#2026x', city: 'Chennai', country: 'India', marketCode: 'IN', heardFrom: 'Google', businessType: 'Promoter', interest: { wants: 'sell', products: ['Hotel', 'Holidays'], plan: 'PremiumPlus', needs: ['website', 'crm'] } })
check('sign-up with interest', rs === 200 || rs === 202, rs)
const [, a] = await post('/auth/login', { identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' })
const tok = a.token
const users = await get(`/admin/users?q=${encodeURIComponent(name)}`, tok)
const id = users.items?.[0]?.id
check('agency found', !!id, users)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((x) => localStorage.setItem('m4t.token', x), tok)
await p.goto(`${B}/admin/agents?q=${encodeURIComponent(name)}`, { waitUntil: 'networkidle2' }); await wait(1200)
const line = await p.$$eval('[data-interest-line]', (xs) => xs.map((x) => x.textContent)).catch(() => [])
check('row shows "Wants: Sell · Hotels, Holidays …" + Ready badge', line.some((t) => /Wants:.*Sell.*Hotels, Holidays.*Premium Plus/.test(t) && /Ready/.test(t)), line)
await p.click(`.table [data-open-agency="${id}"]`); await wait(1200)
check('click opens the panel', !!(await p.$(`[data-agency-interest="${id}"]`)))
check('address has ?open=', p.url().includes(`open=${id}`), p.url())
const wanted = await p.$eval('[data-interest-wanted]', (x) => x.textContent).catch(() => '')
check('wanted at sign-up: sell, products, plan, needs', /Sell my own products/.test(wanted) && /Hotels, Holidays/.test(wanted) && /Premium Plus/.test(wanted) && /My own booking website/.test(wanted), wanted)
const now = await p.$eval('[data-interest-now]', (x) => x.textContent).catch(() => '')
check('what they are now: plan + trial + status', /Premium Plus/.test(now) && /Free trial/.test(now) && /Active|Pending/.test(now), now)
check('needs wanted vs using: website wanted, not using', (await p.$eval('[data-need="website"]', (x) => x.getAttribute('data-using') + '|' + x.textContent).catch(() => '')).startsWith('no|'))
check('products table', !!(await p.$('[data-interest-products]')))
await p.screenshot({ path: `${out}/agencyinterest.png` })
await p.keyboard.press('Escape'); await wait(600)
check('closed: ?open= removed', !p.url().includes('open='), p.url())

await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(`${B}/admin/agents?open=${id}`, { waitUntil: 'networkidle2' }); await wait(1500)
check('phone: ?open= opens the panel', !!(await p.$(`[data-agency-interest="${id}"]`)))
check('phone: no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
await p.screenshot({ path: `${out}/agencyinterest-phone.png` })
check('no page errors', errs.length === 0, errs)
await br.close()
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK')
process.exit(fails.length ? 1 : 0)
