// Cash flow (3 Dec 2026): Payments follow-up → Cash flow (money in vs out per week, net / running balance, per agency) for the seller and the
// buyer, and Admin → Payments & payouts → MP4 cash forecast. Desktop + phone. Normal API with sample data.
// Usage: node tests/e2e/cashflow.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
import * as ev from './_evkit.mjs'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i) => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t')
const admin = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
const call = async (m, path, t, b) => { const r = await fetch(`${base}/api${path}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return x ? JSON.parse(x) : null }
// Setup: "pay within 15 days" + one credit booking, so the seller has money coming in (cancelled and put back at the end).
const conn = (await call('GET', '/connections?role=buyers', seller)).find((c) => c.buyer.agencyName === 'Test Agency - Basic' && c.status === 'Accepted')
const orig = await call('GET', `/agency-accounts/${conn.id}`, seller)
await call('PUT', `/agency-accounts/${conn.id}/settings`, seller, { payMode: 'Credit', creditLimit: orig.creditLimit, terms: { ...orig.terms, kind: 'Booking', days: 15, from: 'Booked' } })
const L = await ev.create(seller, `TEST - Cashflow E2E concert ${Date.now() % 1e6}`, { event: ev.eventInfo({ days: [30] }), visibility: 'SelectedAgents', selectedAgentIds: (await call('GET', '/inventory/selectable-agents', seller)).map((a) => a.id) })
const bk = await call('POST', '/bookings', buyer, await ev.booking(buyer, L.id, 1, { names: ['Cashflow E2E'], customer: 'Cashflow E2E', phone: '+919000000967' }))
if (bk.status === 'Pending') await call('POST', `/bookings/${bk.id}/confirm`, seller, {})
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  for (const [who, token] of [['seller', seller], ['buyer', buyer]]) {
    await go('/app/payments', token)
    check(`${tag} ${who}: Cash flow tab`, !!(await p.$('[data-pay-flow-tab]')))
    await p.evaluate(() => document.querySelector('[data-pay-flow-tab]')?.closest('button')?.click()); await wait(1500)
    const cf = await p.$('[data-cashflow]:not([data-cashflow="empty"])')
    check(`${tag} ${who}: cash flow opens with tiles, legend, 11 week bars, net line`, !!cf && p.url().includes('tab=flow') && !!(await p.$('[data-cf-tiles]')) && !!(await p.$('[data-cf-legend]')) && (await p.$$('[data-cf-bar]')).length === 11 && !!(await p.$('[data-cf-net]')), p.url())
    check(`${tag} ${who}: items and agencies`, (await p.$$('[data-cf-row]')).length > 0 && !!(await p.$('[data-cf-parties]')))
    await p.evaluate(() => document.querySelector('[data-cf-dir="out"]')?.click()); await wait(300)
    const outOnly = await p.evaluate(() => [...document.querySelectorAll('[data-cf-row]')].every((r) => r.querySelector('[aria-label="out"]')))
    check(`${tag} ${who}: "Out" filter shows only money out`, outOnly)
    check(`${tag} ${who}: no sideways scroll`, !(await wide()))
    await p.screenshot({ path: `${out}/cf-${who}-${tag}.png`, fullPage: w > 500 })
  }
  await go('/admin/payments?tab=forecast', admin)
  check(`${tag} admin: MP4 cash forecast`, !!(await p.waitForSelector('[data-cashflow]', { timeout: 8000 }).catch(() => null)))
  check(`${tag} admin: no sideways scroll`, !(await wide()))
  await p.screenshot({ path: `${out}/cf-admin-${tag}.png`, fullPage: w > 500 })
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
await call('POST', `/bookings/${bk.id}/cancel`, seller, { reason: 'cash flow e2e done' })
await call('PUT', `/agency-accounts/${conn.id}/settings`, seller, { payMode: orig.payMode, terms: orig.terms, creditLimit: orig.creditLimit })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
