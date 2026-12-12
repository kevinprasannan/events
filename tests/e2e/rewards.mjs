// Booking rewards (2 Dec 2026): the seller's Booking rewards / Brand vouchers / Rewards given tabs, "Free … with this booking" on its listing for a
// buyer, the rewards box in the buyer's booking window, and the traveller's reward page. Desktop + phone. Run after tests/api/rewardcheck.py
// (it uses the rewards that test gave); it switches on one seller rule for the listing check and off again.
// Usage: node tests/e2e/rewards.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return [r.status, x ? JSON.parse(x) : null] }
const login = async (i) => (await call('POST', '/auth/login', null, { identifier: i, password: 'Demo@1234' }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.premiumplus@test.m4t')
const given = (await call('GET', '/rewards/given', buyer))[1]
const g = given.find((x) => x.status === 'Given' && x.bookingId)
check('a reward from the API test to show', !!g)
const rule = (await call('GET', '/rewards', seller))[1].rules.find((r) => r.scope === 'Sales' && r.listingIds.length)
check('the seller has a listing rule', !!rule)
if (rule) await call('PUT', `/rewards/rules/${rule.id}`, seller, { ...rule, active: true })
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t) }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  await go('/app/gift-cards?tab=rewards', seller)
  check(`${tag}: reward rules`, (await p.$$('[data-reward-rule]')).length > 0)
  check(`${tag}: no sideways scroll (rules)`, !(await wide()))
  await p.screenshot({ path: `${out}/rewards-rules-${tag}.png` })
  await go('/app/gift-cards?tab=pools', seller)
  check(`${tag}: brand voucher stock`, (await p.$$('[data-reward-pool]')).length > 0)
  await p.screenshot({ path: `${out}/rewards-pools-${tag}.png` })
  await go('/app/gift-cards?tab=given', buyer)
  check(`${tag}: rewards given`, !!(await p.waitForSelector('[data-reward-grant]', { timeout: 6000 }).catch(() => null)))
  if (rule) {
    await go(`/app/marketplace/${rule.listingIds[0]}`, buyer)
    const offer = await p.evaluate(() => document.querySelector('[data-listing-rewards]')?.textContent ?? '')
    check(`${tag}: listing shows the free voucher`, /Domino/.test(offer), offer)
    await p.evaluate(() => document.querySelector('[data-listing-rewards]')?.scrollIntoView({ block: 'center' })); await wait(300)
    await p.screenshot({ path: `${out}/rewards-listing-${tag}.png` })
  }
  if (g) {
    await go(`/app/trips?booking=${g.bookingId}`, buyer)
    const box = await p.waitForSelector('[data-booking-rewards]', { timeout: 8000 }).catch(() => null)
    check(`${tag}: booking window shows its rewards`, !!box)
    await p.evaluate(() => document.querySelector('[data-booking-rewards]')?.scrollIntoView({ block: 'start' })); await wait(300)
    await p.screenshot({ path: `${out}/rewards-booking-${tag}.png` })
    await go(g.link, null)
    const txt = await p.evaluate(() => document.querySelector('[data-reward-page]')?.textContent ?? '')
    check(`${tag}: traveller's reward page with the code`, txt.includes(g.code), txt.slice(0, 150))
    check(`${tag}: no sideways scroll (reward page)`, !(await wide()))
    await p.screenshot({ path: `${out}/rewards-page-${tag}.png` })
  }
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
if (rule) await call('PUT', `/rewards/rules/${rule.id}`, seller, { ...rule, active: false })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
