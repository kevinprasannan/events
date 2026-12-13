// "You bought from them" badges + availability inside a CRM lead (owner, 27 Nov 2026). Checks: event search results show the level badge
// (no count) for the supplier Test Agency - Basic bought from; the view page shows it; a CRM lead with a destination shows "What's available"
// with the same supplier tags; Book from there opens the booking window with the customer filled in; phone width; no page errors.
// Run on a normally started API with sample data. Usage: node tests/e2e/bought.mjs [outDir]
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
import * as ev from './_evkit.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => null)
const basic = (await j('POST', '/auth/login', null, { identifier: 'test.basic@test.m4t', password: 'Demo@1234' })).token
const seller = (await j('POST', '/auth/login', null, { identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' })).token
// one confirmed purchase from Test Agency - Premium Plus API, so its events carry the "Bought N/10" badge
const allEv = (await j('GET', '/marketplace?pageSize=200', basic)).items.find((i) => i.title.startsWith('ALL - ') && i.category === 'Event')
const pb = await j('POST', '/bookings', basic, await ev.booking(basic, allEv.id, 1, { names: ['Leela Menon'] }))
if (pb?.status === 'Pending') await j('POST', `/bookings/${pb.id}/confirm`, seller, {})
const lead = (await j('POST', '/crm/leads', basic, { title: 'Chennai concert group (bought test)', contactName: 'Leela Menon', contactPhone: '+91 90000 55667', destination: allEv.origin || 'Chennai', pax: 2, source: 'Phone' })).lead
const date = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10)
const res = await j('POST', '/search/events', basic, {})
const hol = res.events?.find((e) => e.inventoryId === allEv.id)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
await autoAccept(p)
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 950 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.crm.view', 'board') }, basic)
// Search results
await p.goto(B + '/app/search?cat=Event', { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].pop()?.click()); await wait(2500)
const badge = await p.$$eval('[data-tag-bought]', (els) => els.map((e) => e.textContent.trim()))
const scores = await p.$$eval('[data-bought-score]', (els) => els.map((e) => Number(e.dataset.boughtScore)))
check('search results: "Bought N/10" badge for a supplier bought from', badge.length > 0 && badge.every((t) => /^Bought \d{1,2}\/10$/.test(t)) && scores.every((n) => n >= 1 && n <= 10), { badge, scores })
await p.screenshot({ path: `${out}/bought-search.png` })
if (hol) {
  await p.goto(B + `/app/marketplace/${hol.inventoryId}`, { waitUntil: 'networkidle2' }); await wait(1500)
  check('view page: badge next to the supplier', !!(await p.$('[data-tag-bought]')))
}
// CRM lead availability
await p.goto(B + `/app/crm?lead=${lead.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.click('[data-lead-available-toggle]'); await wait(2000)
check("lead: What's available with items", (await p.$$('[data-avail-item]')).length > 0)
check('lead availability: supplier tags + bought badge', !!(await p.$('[data-lead-available] [data-supplier-tag]')) && !!(await p.$('[data-lead-available] [data-tag-bought]')))
await (await p.$('[data-lead-available]')).screenshot({ path: `${out}/bought-lead.png` })
await p.click('[data-avail-book]'); await wait(2500)
check('Book from the lead: the booking window has the customer', await p.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Leela Menon')))
// Phone
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + `/app/crm?lead=${lead.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.click('[data-lead-available-toggle]'); await wait(2000)
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
