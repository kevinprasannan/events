// My websites (owner, 2 Dec 2026: "portal and mini sites? one screen ok or two screen, some confusion" → one screen): one menu item, tabs Main
// website / Mini-sites / Orders from all sites (each order says which site); the old /app/my-portal and /app/mini-sites addresses open the
// right tab. Test Agency - Premium Plus API (sample mini-sites). Desktop + phone.
// Usage: node tests/e2e/websites.mjs <outDir> [base, default http://localhost:5082] [login, default test.premiumplusapi@test.m4t]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const token = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: process.argv[4] || 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  await p.goto(base, { waitUntil: 'domcontentloaded' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token)
  const go = async (path) => { await p.goto(base + path, { waitUntil: 'networkidle2' }); await wait(1500) }
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  const where = () => p.evaluate(() => location.pathname + location.search)

  await go('/app/websites')
  check(`${tag}: My websites with three tabs`, await p.evaluate(() => { const t = document.querySelector('[data-websites]')?.textContent ?? ''; return t.includes('Main website') && t.includes('Mini-sites') && t.includes('Orders from all sites') }))
  check(`${tag}: main website tab shows the website settings`, await p.evaluate(() => /Products \(/.test(document.querySelector('[data-websites]')?.textContent ?? '')))
  check(`${tag}: no sideways scroll (main)`, !(await wide()))
  await p.screenshot({ path: `${out}/websites-main-${tag}.png` })
  if (w > 500) {
    const menu = await p.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))
    check(`${tag}: one menu item (My websites), no separate Mini-sites / My Portal`, menu.includes('/app/websites') && !menu.includes('/app/mini-sites') && !menu.includes('/app/my-portal'), menu.filter((x) => /websites|mini|portal/.test(x ?? '')))
  }
  await go('/app/websites?site=mini')
  check(`${tag}: mini-sites tab lists the sites (or says there are none)`, !!(await p.$('[data-mini-list]')) || await p.evaluate(() => /No mini-sites yet/.test(document.body.textContent ?? '')))
  check(`${tag}: no sideways scroll (mini)`, !(await wide()))
  await p.screenshot({ path: `${out}/websites-mini-${tag}.png` })
  await go('/app/websites?site=orders')
  const orders = await p.evaluate(() => [...document.querySelectorAll('[data-order-site]')].map((e) => e.textContent))
  check(`${tag}: orders from all sites say which site`, orders.length === 0 || orders.every(Boolean), orders.slice(0, 5))
  await p.screenshot({ path: `${out}/websites-orders-${tag}.png` })

  await go('/app/my-portal'); check(`${tag}: /app/my-portal → main tab`, (await where()).includes('/app/websites?site=main'), await where())
  await go('/app/my-portal?tab=products'); check(`${tag}: /app/my-portal?tab=products keeps its tab`, /site=main/.test(await where()) && /tab=products/.test(await where()), await where())
  await go('/app/my-portal?tab=orders'); check(`${tag}: /app/my-portal?tab=orders → orders tab`, (await where()).includes('site=orders'), await where())
  await go('/app/mini-sites'); check(`${tag}: /app/mini-sites → mini-sites tab`, (await where()).includes('site=mini'), await where())
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
