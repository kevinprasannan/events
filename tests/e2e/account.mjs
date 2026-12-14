// Credit or top-up + payment terms (3 Dec 2026): the seller's account panel for a buyer (tiles, settings: credit / top-up / both, payment
// terms, statement), the buyer's panel (to pay with ticks, pay / top up), and the booking window saying "Paid from your top-up balance".
// Seller Test Agency - Network API, buyer Test Agency - Starter. Sets the account to Both + weekly statement with a 20,000 top-up for the
// run (two people approve it) and puts it back. Desktop + phone.
// Usage: node tests/e2e/account.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
import * as ev from './_evkit.mjs'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return [r.status, x ? JSON.parse(x) : null] }
const login = async (i) => (await call('POST', '/auth/login', null, { identifier: i, password: 'Demo@1234' }))[1].token
const seller = await login('networkapi@eventgaruda.com'), manager = await login('asha@eventgaruda.com'), buyer = await login('starter@eventgaruda.com')
const conn = (await call('GET', '/connections?role=buyers', seller))[1].find((c) => c.buyer.agencyName === 'Test Agency - Starter' && c.status === 'Accepted')
const cid = conn.id
const orig = (await call('GET', `/agency-accounts/${cid}`, seller))[1]
const terms = { kind: 'Statement', days: 3, from: 'Booked', cycle: 'Weekly', stopWhenOverdue: true, remind: true, remindBefore: 2, remindEvery: 3 }
await call('PUT', `/agency-accounts/${cid}/settings`, seller, { payMode: 'Both', terms, creditLimit: orig.creditLimit })
const ref = `E2ETOP${Date.now() % 1e7}`
await call('POST', `/connections/${cid}/payments`, seller, { amount: orig.creditUsed + 20000, reference: ref, reason: 'bank transfer agreed', note: 'e2e top-up' })
const claim = (await call('GET', `/payment-claims?connectionId=${cid}`, seller))[1].find((c) => c.reference === ref)
if (claim && claim.status !== 'Approved') await call('POST', `/payment-claims/${claim.id}/approve`, manager, { note: null, amount: orig.creditUsed + 20000 })
const acct = (await call('GET', `/agency-accounts/${cid}`, buyer))[1]
check('setup: Both with a top-up balance', acct.payMode === 'Both' && acct.advance >= 20000, [acct.payMode, acct.advance])
const listing = await ev.create(seller, `TEST - Account check concert ${Date.now() % 1e6}`, { visibility: 'SelectedAgents', selectedAgentIds: (await call('GET', '/inventory/selectable-agents', seller))[1].map((a) => a.id) })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)

  await go(`/app/network?tab=buyers&account=${cid}`, seller)
  const panel = await p.waitForSelector('[data-agency-account] [data-account-tiles]', { timeout: 8000 }).catch(() => null)
  check(`${tag}: seller's account panel with the tiles`, !!panel)
  const tiles = await p.evaluate(() => document.querySelector('[data-account-tiles]')?.textContent ?? '')
  check(`${tag}: tiles show credit left and the top-up balance`, /Credit left/.test(tiles) && /Top-up balance/.test(tiles), tiles)
  check(`${tag}: no sideways scroll (seller panel)`, !(await wide()))
  await p.screenshot({ path: `${out}/account-seller-${tag}.png` })
  await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((t) => /Credit, top-up/.test(t.textContent))?.click()); await wait(600)
  check(`${tag}: settings: credit / top-up / both and the statement`, !!(await p.$('[data-paymode="Both"]')) && !!(await p.$('[data-terms-cycle]')))
  await p.evaluate(() => document.querySelector('[data-account-settings]')?.scrollIntoView({ block: 'start' })); await wait(300)
  await p.screenshot({ path: `${out}/account-settings-${tag}.png` })
  await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((t) => /Statements/.test(t.textContent))?.click()); await wait(600)
  check(`${tag}: statements tab lists the periods`, (await p.$$('[data-account-statement]')).length > 0)
  if (w > 500) {
    await p.evaluate(() => document.querySelector('[data-account-statement]')?.click()); await wait(1200)
    check(`${tag}: a statement opens`, !!(await p.$('[data-statement-view]')))
    await p.screenshot({ path: `${out}/account-statement-${tag}.png` })
  }

  await go(`/app/network?tab=suppliers&account=${cid}`, buyer)
  check(`${tag}: buyer's panel opens`, !!(await p.waitForSelector('[data-agency-account] [data-account-tiles]', { timeout: 8000 }).catch(() => null)))
  check(`${tag}: buyer can top up`, !!(await p.$('[data-account-topup]')))
  await p.evaluate(() => document.querySelector('[data-account-topup]')?.click()); await wait(800)
  check(`${tag}: top-up box with online / proof`, !!(await p.$('[data-account-paybox="topup"]')))
  check(`${tag}: no sideways scroll (buyer panel)`, !(await wide()))
  await p.screenshot({ path: `${out}/account-buyer-${tag}.png` })

  if (listing) {
    await go(`/app/marketplace/${listing.id}`, buyer)
    await p.evaluate(() => [...document.querySelectorAll('button, a')].filter((b) => b.offsetParent && /^\s*(Book|Book now|Book this|Choose your seats|Choose tickets|Choose a show)\b/i.test(b.textContent ?? '')).pop()?.click()); await wait(2500)
    // Events: the total (and the top-up note) comes once a ticket is picked.
    await p.evaluate(() => { const d = document.querySelector('[role="dialog"]'); const seat = d && [...d.querySelectorAll('button[data-seat]')].find((x) => !x.disabled); if (seat) seat.click(); else [...(d?.querySelectorAll('button[aria-label^="More "]') ?? [])].find((x) => !x.disabled)?.click() }); await wait(2500)
    const note = await p.evaluate(() => document.querySelector('[data-from-topup]')?.textContent ?? '')
    check(`${tag}: booking window: "Paid from your top-up balance"`, /top-up balance/.test(note), note)
    await p.evaluate(() => document.querySelector('[data-from-topup]')?.scrollIntoView({ block: 'center' })); await wait(300)
    await p.screenshot({ path: `${out}/account-booking-${tag}.png` })
  }
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
// Put it back: give the balance back, the old mode and terms.
const now = (await call('GET', `/agency-accounts/${cid}`, seller))[1]
if (now.advance > 0) await call('POST', `/agency-accounts/${cid}/return`, seller, { amount: now.advance, note: `e2e refund ${ref}` })
await call('PUT', `/agency-accounts/${cid}/settings`, seller, { payMode: orig.payMode, terms: { ...orig.terms, kind: 'Booking', days: 0, from: 'Booked' }, creditLimit: orig.creditLimit })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
