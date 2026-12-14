// Mobile & design fixes (27 Nov 2026, design review): "Payment help" not over the docked Book now bar, form fields 16 px on phones,
// the booking window's sticky footer (total + button) visible, credit-aware default (over the credit = "Request & pay separately"),
// dashboard order on phones (action / to-do / figures before Getting started), route pages load as separate chunks, slim install bar,
// 44 px window close button, money with 0 or 2 decimals, no page errors.
// Usage: BASE=http://127.0.0.1:5108 node tests/e2e/mobilefix.mjs [outDir]   (Development API with sample data, frontend built)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
import('node:fs').then((fs) => fs.mkdirSync(out, { recursive: true }))
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const buyer = await tok('starter@eventgaruda.com')
// EventGaruda: the sample event "ALL - Chennai Live Concert" (Online, Test Agency - Network API; the buyer has a handshake with it).
const list = await (await fetch(BASE + '/api/marketplace?pageSize=200', { headers: { Authorization: `Bearer ${buyer}` } })).json()
const kerala = (list.items ?? list).find((x) => /^ALL - Chennai Live Concert/.test(x.title))
check('sample event "ALL - Chennai Live Concert" found', !!kerala, list.items?.length)
// Over the credit: the seller lowers Test Agency - Starter's credit to 100 for this test (put back at the end).
const seller = await tok('networkapi@eventgaruda.com')
const sj = (p, m = 'GET', b) => fetch(BASE + '/api' + p, { method: m, headers: { Authorization: `Bearer ${seller}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json().catch(() => null))
let conns = await sj('/connections?role=buyers'); conns = Array.isArray(conns) ? conns : conns?.asSeller ?? conns?.items ?? []
const conn = conns.find((c) => (c.buyer?.agencyName ?? '').startsWith('Test Agency - Starter') && c.status === 'Accepted')
const terms = (limit) => sj(`/connections/${conn.id}/terms`, 'PUT', { markupType: conn.markupType, markupValue: conn.markupValue, creditLimit: limit })
if (conn) await terms(100)

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage(); const errors = []; const scripts = new Set()
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => { const u = r.url(); if (/\/assets\/.*\.js$/.test(u)) scripts.add(u.split('/').pop()) })
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
await page.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36')
await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
const firstScripts = new Set(scripts)
await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.removeItem('m4t.appearance'); localStorage.setItem('m4t.tours.seen', '1') }, buyer)

// Dashboard order on phones
await page.goto(BASE + '/app', { waitUntil: 'networkidle2' }); await wait(1200)
const dash = await page.evaluate(() => {
  const y = (s) => { const el = document.querySelector(s); if (!el || !el.offsetParent) return null; return el.getBoundingClientRect().top + window.scrollY }
  return { kpi: y('[data-dash-kpi]'), gs: y('[data-tour="getting-started"]'), action: y('[data-dash-action]'), todo: y('[data-dash-todo]'), gsList: !!document.querySelector('[data-gs-list]')?.offsetParent }
})
check('dashboard (phone): figures above Getting started', dash.kpi != null && (dash.gs == null || dash.kpi < dash.gs), dash)
check('dashboard (phone): "Action needed" first when shown', dash.action == null || dash.action <= Math.min(...[dash.kpi, dash.todo, dash.gs].filter((x) => x != null)), dash)
check('dashboard (phone): Getting started list collapsed into one row', dash.gs == null || !dash.gsList, dash)
await page.screenshot({ path: `${out}/mfix-dash-m.png` })
const ib = await page.evaluate(() => { const el = document.querySelector('[data-install-bar]'); return el ? el.getBoundingClientRect().height : null })
check('install bar is a slim one-line bar (≤ 56 px) when shown', ib == null || ib <= 56, ib)

// Lazy route chunks
await page.goto(BASE + '/app/accounts', { waitUntil: 'networkidle2' }); await wait(1000)
check('route pages come as their own chunks (Accounts loaded on demand)', [...scripts].some((s) => /^Accounts-/.test(s)) && ![...firstScripts].some((s) => /^Accounts-/.test(s)), [...scripts].slice(0, 12))

// Listing page: docked Book now bar + Payment help button
await page.goto(BASE + `/app/marketplace/${kerala?.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
const dock = await page.evaluate(() => {
  const d = document.querySelector('.mobile-dock')?.getBoundingClientRect(); const f = document.querySelector('.pay-fab')?.getBoundingClientRect()
  return { dock: d && { top: d.top, bottom: d.bottom }, fab: f && { top: f.top, bottom: f.bottom } }
})
check('"Payment help" sits above the docked Book now bar', !!dock.dock && (!dock.fab || dock.fab.bottom <= dock.dock.top + 1), dock)
const price = await page.evaluate(() => document.querySelector('.mobile-dock')?.textContent ?? '')
check('money shows 0 or 2 decimals (no "x.5")', !/\d\.\d(?!\d)/.test(price), price)
await page.screenshot({ path: `${out}/mfix-item-m.png` })

// Booking window
await page.evaluate(() => [...document.querySelectorAll('.mobile-dock button, .mobile-dock a')].find((b) => /Book/.test(b.textContent))?.click()); await wait(1800)
// pick one ticket so the window has a total (a free seat on the 2D map, else a standing ticket)
await page.evaluate(() => {
  const dlg = [...document.querySelectorAll('[role="dialog"]')].pop(); if (!dlg) return
  const seat = dlg.querySelector('button[data-seat]:not([disabled])')
  if (seat) seat.click(); else [...dlg.querySelectorAll('button')].find((b) => /^(More|\+)/.test(b.textContent.trim()) || b.getAttribute('aria-label')?.startsWith('More'))?.click()
}); await wait(800)
const bw = await page.evaluate(() => {
  const dlg = [...document.querySelectorAll('[role="dialog"]')].pop(); if (!dlg) return null
  const foot = dlg.querySelector('[data-modal-footer]')?.getBoundingClientRect()
  const close = dlg.querySelector('button[aria-label="Close"]')?.getBoundingClientRect()
  const input = dlg.querySelector('input.input:not([type=checkbox])')
  const credit = dlg.querySelector('[data-pay-option="credit"]'); const req = dlg.querySelector('[data-pay-option="request"]')
  return { foot: foot && { top: foot.top, bottom: foot.bottom }, vh: window.innerHeight, close: close && { w: close.width, h: close.height }, labelled: !!dlg.getAttribute('aria-labelledby'),
    font: input ? parseFloat(getComputedStyle(input).fontSize) : null, footBtn: dlg.querySelector('[data-modal-footer] button[type=submit]')?.textContent?.trim(),
    total: dlg.querySelector('[data-footer-total]')?.textContent, creditShort: credit?.dataset.short === '1', creditText: credit?.textContent, reqSelected: req?.className.includes('border-accent'),
    fabHidden: (() => { const f = document.querySelector('.pay-fab'); return !f || getComputedStyle(f).display === 'none' })() }
})
check('booking window open', !!bw, bw)
if (bw) {
  check('sticky footer visible at the bottom of the screen with the main button', !!bw.foot && bw.foot.bottom <= bw.vh + 1 && bw.foot.top > bw.vh * 0.6 && /booking/i.test(bw.footBtn ?? ''), bw)
  check('footer shows the total', /\d/.test(bw.total ?? ''), bw.total)
  check('close button at least 44 px and the window is labelled', bw.close && bw.close.w >= 44 && bw.close.h >= 44 && bw.labelled, bw.close)
  check('form fields at least 16 px on phones', bw.font >= 16, bw.font)
  check('over the credit: "Request & pay separately" chosen, credit option says "Over your credit"', bw.creditShort && bw.reqSelected && /over/i.test(bw.creditText ?? ''), bw)
  check('"Payment help" hidden while the window is open', bw.fabHidden, bw)
}
await page.screenshot({ path: `${out}/mfix-book-m.png` })

if (conn) await terms(conn.creditLimit)
check('no page errors', errors.length === 0, errors)
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
