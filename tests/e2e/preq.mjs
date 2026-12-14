// Product requests screens (22 Nov 2026). Usage: node tests/e2e/preq.mjs [outDir]   (API on 5082)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t, b) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return [r.status, await r.json().catch(() => null)] }
const tok = async (i, p = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: i, password: p }))[1]?.token
const has = (page, t) => page.evaluate((x) => document.body.textContent.includes(x), t)
const until = async (page, t) => { for (let k = 0; k < 40 && !(await has(page, t)); k++) await wait(200); return has(page, t) }

const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const buyer = await tok('globe@eventgaruda.com'); const coastal = await tok('coastal@eventgaruda.com')
const me = (await api('GET', '/auth/me', buyer))[1]
await api('POST', `/admin/deals/accounts/${me.id}/adjust`, admin, { amount: 300, note: 'e2e', payLaterLimit: null })
await api('PUT', '/product-requests/prefs', coastal, { enabled: true, categories: ['Event'], places: ['India'], canReceive: true, why: null })

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
async function open(token, path, phone = false) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport(phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 900 })
  await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
  await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token)
  await page.goto(BASE + path, { waitUntil: 'networkidle2' })
  await wait(500)
  return { page, errors }
}
const clickText = async (page, sel, text) => { for (const b of await page.$$(sel)) if ((await b.evaluate((e) => e.textContent)).includes(text)) { await b.click(); return true } return false }
const typeInto = async (page, label, value) => page.evaluate((l, v) => {
  const lab = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(l)); const el = document.getElementById(lab.htmlFor)
  Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}, label, value)

{ // Buyer: start from a listing, edit, send
  const goa = (await api('GET', '/marketplace?category=Event&pageSize=200', buyer))[1]
  const list = Array.isArray(goa) ? goa : goa.items ?? []
  const item = list.find((x) => x.title.startsWith('Sunset Beats Festival')) ?? list[0]
  const { page, errors } = await open(buyer, `/app/marketplace/${item.id}`)
  check('listing page: "Request offers" link', await until(page, 'Need it customised?'))
  await clickText(page, 'a', 'Need it customised?'); await wait(1200)
  check('the form opens filled from the listing', await until(page, 'Started from'), item.title)
  await typeInto(page, 'What do you need?', 'Goa festival: 8 fan-pit passes together')
  await typeInto(page, 'Details', 'A group of eight, standing together near the stage')
  await page.screenshot({ path: `${out}/preq-new.png` })
  check('the fee and wallet are explained', await has(page, 'charged only if you get a confirmed booking'))
  await clickText(page, 'button', 'Send to suppliers'); await wait(1500)
  check('request sent: listed under My requests', await until(page, 'Goa festival: 8 fan-pit passes together') && await has(page, 'Sent to'))
  check('buyer pages: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Supplier: sees it and sends a price
  const { page, errors } = await open(coastal, '/app/product-requests?tab=incoming')
  check('supplier: opt-in card and the request', await until(page, 'Receive product requests') && await until(page, 'Goa festival: 8 fan-pit passes together'))
  await clickText(page, 'button', 'Send a price'); await wait(500)
  await typeInto(page, 'Total price', '85000'); await typeInto(page, "What's included", 'Fan pit, drinks, parking')
  await clickText(page, 'button', 'Send offer'); await wait(1200)
  check('offer sent', await until(page, 'Offer sent'))
  await page.screenshot({ path: `${out}/preq-supplier.png`, fullPage: true })
  check('supplier page: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Buyer: sees the offer, talks, closes the deal
  const { page, errors } = await open(buyer, '/app/product-requests')
  check('buyer sees the offer', await until(page, 'Coastal Beach Festivals') && await has(page, 'Fan pit, drinks, parking'))
  await clickText(page, 'button', 'Talk'); await wait(800)
  check('talks open a message box', await until(page, 'No messages yet'))
  await page.screenshot({ path: `${out}/preq-buyer.png`, fullPage: true })
  await clickText(page, 'button', 'Close deal'); await wait(500)
  await clickText(page, '[role=dialog] button', 'Close the deal'); await wait(1500)
  check('deal closed: booking reference shown', await until(page, 'Deal closed') && await has(page, 'Booking M4T'))
  check('buyer page: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Admin + phone
  const { page, errors } = await open(admin, '/admin/product-requests')
  check('admin: requests list', await until(page, 'Goa festival: 8 fan-pit passes together'))
  await clickText(page, '[role=tab]', 'Rules & fee'); await wait(600)
  check('admin: rules and fee per product', await until(page, 'Open requests per plan') && await has(page, 'Fee per product'))
  check('admin page: no errors', errors.length === 0, errors)
  await page.close()
  const ph = await open(buyer, '/app/product-requests', true)
  check('phone: fits 390 px', !(await ph.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)))
  await ph.page.close()
}
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
