// Browser test: manual payment two-level check, new default flow (owner, 27 Nov 2026: the seller checks twice: the owner records it (level 1), a Manager
// approves (level 2)), the payment assistant, admin rules. Runs on the normal dev API (two levels on). BASE=http://127.0.0.1:5109 for another copy.
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const BASE = process.env.BASE ?? 'http://localhost:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
await autoAccept(page)  // the app's own dialogs (24 Nov 2026)
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function api(m, p, t, b) { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null) }
async function login(id, pw = 'Demo@1234') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'top'); localStorage.setItem('m4t.token', t) }, tokens[id])
  return tokens[id]
}
const card = (ref) => `[...document.querySelectorAll('.card')].find((c) => c.textContent.includes('${ref}'))`

const globe = await login('globe@eventgaruda.com'); const coastal = await login('coastal@eventgaruda.com')
const items = (await api('GET', '/marketplace?q=Goa%20Beach&pageSize=50', globe)).items
const goa = items.find((i) => i.title.startsWith('Goa Beach Escape'))
const bk = await api('POST', '/bookings', globe, { inventoryId: goa.id, quantity: 1, customerName: 'Two Level', customerPhone: '9000000777', payDirect: true, travellers: [{ name: 'Two Level' }], rate: null })
await api('POST', `/bookings/${bk.id}/confirm`, coastal, { note: null, supplierReference: 'GOA-2L', ticketDetails: null, attachmentUrl: null })

// A Manager login for Coastal (the second person who approves), made for this run.
const run = Math.random().toString(36).slice(2, 8)
const mgrEmail = `mona.${run}@eventgaruda.com`
const mgr = await api('POST', '/staff', coastal, { name: `Mona ${run}`, email: mgrEmail, phone: '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'), role: 'Manager', active: true, note: 'manualpay e2e', password: 'Demo@1234' })

await step('supplier records money received (level 1) with the reason', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app/payments', { waitUntil: 'networkidle0' })
  await waitText(bk.reference)
  await page.evaluate((ref) => { const c = [...document.querySelectorAll('.card')].find((x) => x.textContent.includes(ref) && x.textContent.includes('Received')); [...c.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Received').click() }, bk.reference)
  await page.waitForSelector('[role=dialog]'); await waitText('Seller checks twice')
  await page.evaluate(() => { const i = [...document.querySelectorAll('[role=dialog] input')].find((x) => x.closest('label')?.textContent.includes('Reference') || x.previousElementSibling?.textContent?.includes('Reference')); i?.focus() })
  const inputs = await page.$$('[role=dialog] input')
  for (const el of inputs) { const lbl = await el.evaluate((x) => x.closest('div')?.textContent ?? ''); if (lbl.includes('Reference')) { await el.type('NEFT-UI-0001'); break } }
  const ta = await page.$('[role=dialog] textarea'); if (ta) await ta.type('Buyer paid by NEFT, agreed on phone')
  await shot('m1-record')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('Record payment')).click())
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 8000 })
  await wait(800)
  await waitText('level 2: approve')
  await page.evaluate(new Function(`${card(bk.reference)}?.scrollIntoView({ block: 'center' })`)); await shot('m2-waiting-approval')
  // The owner did level 1: no Approve button for them, the card says a different person approves.
  await page.evaluate((ref) => { const c = [...document.querySelectorAll('.card')].find((x) => x.textContent.includes(ref)); [...c.querySelectorAll('button')].find((b) => b.textContent.includes('Approve (level 2)')).click() }, bk.reference)
  await page.waitForSelector('[role=dialog] [data-mystep-note]')
  const note = await page.$eval('[role=dialog] [data-mystep-note]', (x) => x.textContent)
  if (!note.includes('different person')) throw new Error('note: ' + note)
  if (await page.$('[role=dialog] [data-act=level2]')) throw new Error('owner offered level 2')
  await shot('m3-owner-cannot-approve')
})
await step('buyer sees "Received by seller", nothing paid yet', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(BASE + '/app/payments?tab=pay', { waitUntil: 'networkidle0' })
  await waitText(bk.reference); await waitText('received by the seller, waiting for their approval')
  await page.evaluate(new Function(`${card(bk.reference)}?.scrollIntoView({ block: 'center' })`)); await shot('m4-buyer-received')
  const b = await api('GET', `/bookings/${bk.id}`, globe)
  if (b.paidAmount > 0) throw new Error('paid before level 2')
})
await step('Manager approves (level 2): paid', async () => {
  await login(mgrEmail)
  await page.goto(BASE + '/app/payments', { waitUntil: 'networkidle0' })
  await waitText(bk.reference); await waitText('level 2: approve')
  await page.evaluate((ref) => { const c = [...document.querySelectorAll('.card')].find((x) => x.textContent.includes(ref)); [...c.querySelectorAll('button')].find((b) => b.textContent.includes('Approve (level 2)')).click() }, bk.reference)
  await page.waitForSelector('[role=dialog] [data-act=level2]'); await wait(300)
  await shot('m5-manager-approve')
  await page.click('[role=dialog] [data-act=level2]')
  await waitText('checked by two people at the seller')
  await shot('m5b-approved')
  const b = await api('GET', `/bookings/${bk.id}`, globe)
  if (!(b.paidAmount > 0)) throw new Error('not paid ' + b.paidAmount)
})
await step('buyer: approved / paid', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(BASE + `/app/trips?booking=${bk.id}`, { waitUntil: 'networkidle0' })
  await waitText('Approved / paid', 15000); await wait(300)
  await shot('m5c-buyer-approved')
})
await step('payment assistant answers', async () => {
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[aria-label="Payment assistant"]').click())
  await waitText('I can help with payments')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('What do I have to pay?')).click())
  await page.waitForFunction(() => document.querySelectorAll('[role=dialog] .whitespace-pre-line').length >= 3, { timeout: 8000 })
  await page.type('[role=dialog] input', 'manual payment rules'); await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('[role=dialog] .whitespace-pre-line').length >= 5, { timeout: 8000 })
  await wait(300); await shot('m6-assistant')
})
await step('phone: assistant fits', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(BASE + '/app/payments?tab=pay', { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[aria-label="Payment assistant"]').click())
  await waitText('I can help with payments'); await wait(300)
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  if (w > 391) throw new Error(`page is ${w}px wide`)
  await shot('m7-phone')
  await page.setViewport({ width: 1366, height: 900 })
})
await step('admin: manual payment rules and list', async () => {
  await login('admin@eventgaruda.com', 'Admin@1234')
  await page.goto(BASE + '/admin/payments', { waitUntil: 'networkidle0' })
  await waitText('Manual payments: online first, two-level check'); await waitText('Confirmation flow'); await waitText('Owner twice, with a wait')
  await page.evaluate(() => [...document.querySelectorAll('section')].find((s) => s.textContent.includes('two-level check'))?.scrollIntoView())
  await shot('m8-admin', true)
})
await api('PUT', `/staff/${mgr.id}`, coastal, { name: mgr.name, email: mgr.email, phone: mgr.phone, role: 'Manager', active: false, note: 'manualpay e2e', password: null })
console.log(`\nErrors: ${errors.length ? errors.join('; ') : 'none'}`)
await browser.close()
