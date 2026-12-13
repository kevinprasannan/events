// Gift cards & vouchers (2 Dec 2026): Test Agency - Premium Plus API's page (cards sold, issue, redeem, card types), the customer's public card
// page, and Test Agency - Premium Plus paying a booking with the supplier's card in the booking window. Desktop + phone. Cleans up its cards.
// Usage: node tests/e2e/giftcards.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
import * as ev from './_evkit.mjs'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return [r.status, x ? JSON.parse(x) : null] }
const login = async (i) => (await call('POST', '/auth/login', null, { identifier: i, password: 'Demo@1234' }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.premiumplus@test.m4t')

const [, ct] = await call('POST', '/gift-cards/types', seller, { kind: 'GiftCard', title: 'Screen gift card', unit: 'Money', values: '2000, 5000', currency: 'INR', validDays: 180, audience: 'Customers', color: '#e85d04', terms: 'Not exchangeable for cash.' })
const [, [cc]] = await call('POST', '/gift-cards/issue', seller, { typeId: ct.id, value: 2000, holderName: 'Meera', message: 'Happy birthday!', paidHow: 'UPI', giverName: 'Ravi' })
const [, at] = await call('POST', '/gift-cards/types', seller, { kind: 'GiftCard', title: 'Screen partner card', unit: 'Money', values: '25000', currency: 'INR', validDays: 90, audience: 'Agencies', useAtBooking: true })
const target = (await call('GET', '/gift-cards/agencies?q=Premium%20Plus', seller))[1].find((a) => a.agencyName === 'Test Agency - Premium Plus')
const [, [ac]] = await call('POST', '/gift-cards/issue', seller, { typeId: at.id, value: 25000, holderAgencyId: target.id, paidHow: 'Free / promotion' })
const listing = await ev.create(seller, `TEST - Gift card concert ${Date.now() % 1e6}`, { mode: 'RequestOnly' })
check('cards set up', !!cc?.code && !!ac?.code && !!listing)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  const go = async (path, token) => { await p.goto(base, { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t) }, token); await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)

  await go('/app/gift-cards?tab=cards', seller)
  check(`${tag}: cards sold list`, await p.$$eval('[data-gift-row]', (r) => r.length) > 0)
  check(`${tag}: tiles`, !!(await p.$('[data-gift-tiles]')))
  check(`${tag}: no sideways scroll (cards)`, !(await wide()))
  await p.screenshot({ path: `${out}/gift-cards-${tag}.png` })
  await go('/app/gift-cards?tab=issue', seller)
  check(`${tag}: issue form with preview`, !!(await p.$('[data-gift-issue]')) && !!(await p.$('[data-gift-visual]')))
  check(`${tag}: no sideways scroll (issue)`, !(await wide()))
  await p.screenshot({ path: `${out}/gift-issue-${tag}.png` })
  await go('/app/gift-cards?tab=redeem', seller)
  await p.type('[data-gift-redeem] input', cc.code); await p.click('[data-gift-redeem] button[type=submit]'); await wait(1200)
  check(`${tag}: redeem finds the card`, !!(await p.$('[data-gift-found]')))
  check(`${tag}: no sideways scroll (redeem)`, !(await wide()))
  await p.screenshot({ path: `${out}/gift-redeem-${tag}.png` })
  await go('/app/gift-cards?tab=types', seller)
  check(`${tag}: card types`, !!(await p.$('[data-gift-types]')))

  await go(`/gift/${cc.code}`, null)
  const pub = await p.evaluate(() => document.querySelector('[data-gift-page]')?.textContent ?? '')
  check(`${tag}: public card page (code, message, terms)`, pub.includes(cc.code) && pub.includes('Happy birthday!') && pub.includes('Not exchangeable') && pub.includes('A gift from Ravi'), pub.slice(0, 200))
  check(`${tag}: no sideways scroll (public)`, !(await wide()))
  await p.screenshot({ path: `${out}/gift-public-${tag}.png` })

  await go('/app/gift-cards?tab=held', buyer)
  check(`${tag}: buyer holds the supplier card`, !!(await p.waitForSelector('[data-gift-held]', { timeout: 8000 }).catch(() => null)))
  await go(`/app/marketplace/${listing.id}`, buyer)
  const opened = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Book now|Book & pay now|Send booking request|Choose your seats|Choose tickets|Choose a show)$/.test(x.textContent?.trim() ?? '') && !x.disabled); b?.click(); return !!b })
  await wait(1500)
  // Events: the total (and what the card pays) comes once a ticket is picked.
  await p.evaluate(() => { const d = document.querySelector('[role="dialog"]'); const seat = d && [...d.querySelectorAll('button[data-seat]')].find((x) => !x.disabled); if (seat) seat.click(); else [...(d?.querySelectorAll('button[aria-label^="More "]') ?? [])].find((x) => !x.disabled)?.click() }); await wait(1500)
  const pick = await p.evaluate(() => { const el = document.querySelector('[data-gift-pay]'); return el ? el.textContent : null })
  check(`${tag}: booking window offers the gift card`, opened && !!pick && pick.includes('Screen partner card'), { opened, pick })
  if (pick) {
    await p.evaluate(() => document.querySelector('[data-gift-pay]')?.scrollIntoView({ block: 'center' }))
    await p.evaluate(() => { const s = document.querySelector('[data-gift-pay] select'); const o = [...s.options].find((x) => x.textContent.includes('Screen partner card')); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })) })
    await wait(800)
    const note = await p.evaluate(() => document.querySelector('[data-gift-pay]')?.textContent ?? '')
    check(`${tag}: shows what the card pays`, /from the card/.test(note), note)
    await p.screenshot({ path: `${out}/gift-booking-${tag}.png` })
  }
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
await call('POST', `/gift-cards/cards/${cc.id}/cancel`, seller, { reason: 'screen test done' })
await call('POST', `/gift-cards/cards/${ac.id}/cancel`, seller, { reason: 'screen test done' })
for (const t of [ct, at]) await call('PUT', `/gift-cards/types/${t.id}`, seller, { ...t, values: t.values.join(','), active: false })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
