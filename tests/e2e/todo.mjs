// Browser test: the To-do page (work items + own tasks), the menu badge, the dashboard card, deep links, phone width.
// Runs on the normal dev API (node tests/e2e/todo.mjs <screenshot folder>).
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const BASE = 'http://127.0.0.1:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
await autoAccept(page)  // the app's own dialogs (24 Nov 2026)
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const tokens = {}
async function api(m, p, t, b) { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null) }
async function login(id, pw = 'Demo@1234', layout = 'side') {
  if (!tokens[id]) tokens[id] = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t, l) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', l); localStorage.setItem('m4t.token', t) }, tokens[id], layout)
  return tokens[id]
}
const clickText = (sel, text) => page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)); if (!el) throw new Error(`no ${s} "${t}"`); el.click() }, sel, text)

// A fresh request from Globe to Coastal, so Coastal has a known item.
const globe = await login('globe@eventgaruda.com'); const coastal = await login('coastal@eventgaruda.com')
const goa = (await api('GET', '/marketplace?q=Goa%20Beach&pageSize=50', globe)).items.find((i) => i.title.startsWith('Goa Beach Escape'))
const bk = await api('POST', '/bookings', globe, { inventoryId: goa.id, quantity: 1, customerName: 'Todo Ui', customerPhone: '9000000772', payDirect: true, travellers: [{ name: 'Todo Ui' }], rate: null })

const todoBtn = 'header button[aria-label^="To-do"]'
await step('header checklist icon (next to the bell) with a count; not in the menu', async () => {
  await login('coastal@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await page.waitForFunction((s) => /\d+/.test(document.querySelector(s)?.textContent ?? ''), { timeout: 10000 }, todoBtn)
  if (await page.$('nav a[href="/app/todo"]')) throw new Error('To-do still in the menu')
})
await step('checklist: open, see the request, add a task, tick it, open an item', async () => {
  await page.click(todoBtn)
  await page.waitForSelector('[role=dialog][aria-label="To-do"]')
  await page.waitForFunction((ref) => document.querySelector('[role=dialog][aria-label="To-do"]').textContent.includes(ref), { timeout: 5000 }, bk.reference)
  await page.type('[aria-label="New task"]', 'Checklist task from the bell')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Today').click())
  await shot('todo-checklist-add')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('[role=dialog][aria-label="To-do"]')?.textContent.includes('Checklist task from the bell'), { timeout: 5000 })
  await shot('todo-checklist')
  await page.evaluate(() => { const li = [...document.querySelectorAll('[role=dialog] li')].find((l) => l.textContent.includes('Checklist task from the bell')); li.querySelector('button[aria-label="Mark as done"]').click() })
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] li')].some((l) => l.textContent.includes('Checklist task from the bell') && l.querySelector('.line-through')), { timeout: 5000 })
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('My tasks')).click())
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim().startsWith('All')).click())
  await page.evaluate((ref) => [...document.querySelectorAll('[role=dialog] li button')].find((b) => b.textContent.includes(ref)).click(), bk.reference)
  await page.waitForFunction(() => location.pathname === '/app/sales' && !document.querySelector('[role=dialog][aria-label="To-do"]'), { timeout: 5000 })
})
await step('dashboard has the "Your to-do" card with the new request', async () => {
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await waitText('Your to-do')
  await page.waitForFunction((ref) => [...document.querySelectorAll('.card')].some((c) => c.textContent.includes('Your to-do') && (c.textContent.includes(ref) || /\d+ more/.test(c.textContent)) && c.textContent.includes('See all')), { timeout: 10000 }, bk.reference)
  await shot('todo-dashboard')
})
await step('To-do page lists work by side with filters', async () => {
  await page.goto(BASE + '/app/todo', { waitUntil: 'networkidle0' })
  await waitText('Acknowledge the request'); await waitText(bk.reference)
  for (const t of ['All', 'Sales', 'Purchases', 'Account', 'My tasks']) await page.waitForFunction((x) => [...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith(x)), {}, t)
  await shot('todo-page', true)
  await clickText('button', 'Purchases')
  await page.waitForFunction((ref) => !document.body.textContent.includes(ref), { timeout: 5000 }, bk.reference)
  await clickText('button', 'All')
  await waitText(bk.reference)
})
await step('search narrows the list', async () => {
  await page.type('input[placeholder^="Search reference"]', bk.reference)
  await page.waitForFunction(() => document.querySelectorAll('li a[href^="/app/"]').length === 1, { timeout: 5000 })
  await page.evaluate(() => { const i = document.querySelector('input[placeholder^="Search reference"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })) })
})
await step('add a task, tick it done, undo, delete', async () => {
  await clickText('button', 'Add a task')
  await page.waitForSelector('[role=dialog]')
  await page.type('[role=dialog] input', 'Ring the Goa hotel about late check-in')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Today').click())
  await shot('todo-add')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Add task').click())
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 5000 })
  await waitText('Ring the Goa hotel about late check-in'); await waitText('My task')
  await page.evaluate(() => { const li = [...document.querySelectorAll('li')].find((l) => l.textContent.includes('Ring the Goa hotel')); li.querySelector('button[aria-label="Mark as done"]').click() })
  await waitText('Show done tasks')
  await clickText('button', 'Show done tasks')
  await page.waitForFunction(() => [...document.querySelectorAll('li')].some((l) => l.textContent.includes('Ring the Goa hotel') && l.querySelector('.line-through')), { timeout: 5000 })
  await page.evaluate(() => { const li = [...document.querySelectorAll('li')].find((l) => l.textContent.includes('Ring the Goa hotel')); li.querySelector('button[aria-label="Undo"]').click() })
  await page.waitForFunction(() => [...document.querySelectorAll('li')].some((l) => l.textContent.includes('Ring the Goa hotel') && l.querySelector('button[aria-label="Mark as done"]')), { timeout: 5000 })
  await page.evaluate(() => { const li = [...document.querySelectorAll('li')].find((l) => l.textContent.includes('Ring the Goa hotel')); li.querySelector('button[aria-label="Delete task"]').click() })
  await page.waitForFunction(() => !document.body.textContent.includes('Ring the Goa hotel'), { timeout: 5000 })
})
await step('"Open" goes to Sales with the booking searched', async () => {
  await page.evaluate((ref) => { const li = [...document.querySelectorAll('li')].find((l) => l.textContent.includes(ref) && l.textContent.includes('Acknowledge')); li.querySelector('a').click() }, bk.reference)
  await page.waitForFunction(() => location.pathname === '/app/sales', { timeout: 5000 })
  await page.waitForFunction((ref) => document.querySelector('input[placeholder^="Search reference"]')?.value === ref, { timeout: 5000 }, bk.reference)
  await page.waitForFunction((ref) => [...document.querySelectorAll('tr, li, .card')].some((r) => r.textContent.includes(ref) && r.textContent.includes('Goa Beach')), { timeout: 10000 }, bk.reference)
})
await step('buyer sees only buying work, not the seller\'s request', async () => {
  await login('globe@eventgaruda.com')
  await page.goto(BASE + '/app/todo', { waitUntil: 'networkidle0' })
  await waitText('To-do')
  await page.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 10000 })
  if (await page.evaluate(() => document.body.textContent.includes('Acknowledge the request'))) throw new Error('buyer sees a seller item')
})
await step('top-bar layout has the checklist icon too', async () => {
  await login('coastal@eventgaruda.com', 'Demo@1234', 'top')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await page.waitForSelector(todoBtn)
  await page.click(todoBtn)
  await page.waitForSelector('[role=dialog][aria-label="To-do"]')
  await shot('todo-topbar')
})
await step('admin: checklist with team work, give a task to another admin', async () => {
  const admin = await login('admin@eventgaruda.com', 'Admin@1234')
  // A Finance admin to give the task to.
  const id = Date.now().toString().slice(-8)
  await api('POST', '/admin/team', admin, { firstName: 'Fin', lastName: `Ui${id}`, email: `fin.ui.${id}@m4t.test`, phone: `97${id}`, password: 'Admin@1234x', role: 'Finance' })
  await page.goto(BASE + '/admin', { waitUntil: 'networkidle0' })
  await page.waitForSelector(todoBtn)
  await page.click(todoBtn)
  await page.waitForSelector('[role=dialog][aria-label="To-do"]')
  await shot('todo-admin-checklist')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] a')].find((a) => a.textContent.trim() === 'See all').click())
  await page.waitForFunction(() => location.pathname === '/admin/todo', { timeout: 5000 })
  await waitText('Everything waiting on the MP4 team')
  await clickText('button', 'Add a task')
  await page.waitForSelector('[role=dialog]')
  await page.type('[role=dialog] input', 'Reconcile the November payouts')
  // The admin list loads after the dialog opens.
  await page.waitForFunction((n) => [...document.querySelectorAll('[role=dialog] select option')].some((o) => o.textContent.includes(n)), { timeout: 8000 }, `Ui${id}`).catch(() => {})
  const val = await page.evaluate((n) => { const s = [...document.querySelectorAll('[role=dialog] select')].find((x) => x.closest('label, div')?.textContent.includes('Assign to')); const o = [...s.options].find((o) => o.textContent.includes(n)); return o?.value }, `Ui${id}`)
  if (!val) throw new Error('Finance admin not in "Assign to"')
  await page.evaluate((v) => { const s = [...document.querySelectorAll('[role=dialog] select')].find((x) => x.closest('label, div')?.textContent.includes('Assign to')); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })) }, val)
  await shot('todo-admin-assign')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Add task').click())
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 5000 })
  await page.waitForFunction((n) => [...document.querySelectorAll('li')].some((l) => l.textContent.includes('Reconcile the November payouts') && l.textContent.includes(`Given to Fin ${n}`)), { timeout: 5000 }, `Ui${id}`)
  await shot('todo-admin-page', true)
})
await step('phone: checklist opens full width inside 390 px; page fits too', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await login('skyline@eventgaruda.com')
  await page.goto(BASE + '/app', { waitUntil: 'networkidle0' })
  await page.waitForSelector(todoBtn)
  await page.click(todoBtn)
  await page.waitForSelector('[role=dialog][aria-label="To-do"]')
  const box = await page.evaluate(() => { const r = document.querySelector('[role=dialog][aria-label="To-do"]').getBoundingClientRect(); return [r.left, r.right] })
  await shot('todo-checklist-phone')
  if (box[0] < 0 || box[1] > 390) throw new Error(`panel at ${box}`)
  await page.goto(BASE + '/app/todo', { waitUntil: 'networkidle0' })
  await waitText('Overdue')
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  if (w > 392) throw new Error(`page is ${w}px wide`)
})

await browser.close()
console.log(errors.length ? `\n${errors.length} problem(s):\n` + errors.join('\n') : '\nALL OK')
process.exit(errors.length ? 1 : 0)
