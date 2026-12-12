// "Pick on map" in Search → Transfers: opens the map window, a click drops a pin, "Use this point" names it and fills the box.
// Works on any server; on live it logs in as the Super admin and switches into a test agency (nothing is booked or changed).
// Usage: node tests/e2e/mappick.mjs <outDir> [base]   (base default http://127.0.0.1:5082)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const H = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 M4T-check' }
const sa = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ identifier: 'prasannan@shreyastechsolutions.com', password: 'password@123' }) })).json()).token
const ags = await (await fetch(B + '/api/admin/switch/agencies', { headers: { ...H, Authorization: 'Bearer ' + sa } })).json()
const list = Array.isArray(ags) ? ags : (ags.items ?? [])
const target = list.find((a) => /Test Agency - Basic\b/.test(a.agencyName ?? a.name ?? '')) ?? list[0]
const sw = await (await fetch(B + '/api/admin/switch/' + target.id, { method: 'POST', headers: { ...H, Authorization: 'Bearer ' + sa } })).json()
const tok = sw.token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = [], cons = []
p.on('pageerror', (e) => errs.push(e.message))
p.on('console', (m) => { if (m.type() === 'error') cons.push(m.text().slice(0, 400)) })
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.searchTab', 'Car') }, tok)
await p.goto(B + '/app/search', { waitUntil: 'networkidle2' }); await wait(2000)
const [tab] = await p.$$('xpath/.//button[normalize-space(.)="Transfers"] | .//a[normalize-space(.)="Transfers"] | .//*[@role="tab" and normalize-space(.)="Transfers"]')
if (tab) { await tab.click(); await wait(2000) }
const [btn] = await p.$$('xpath/.//button[contains(., "Pick pickup on map")]')
check('Search → Transfers shows "Pick pickup on map"', !!btn)
if (btn) { await btn.click(); await wait(4000) }
const box = await p.evaluate(() => {
  const d = [...document.querySelectorAll('[role=dialog]')].find((x) => /on the map/i.test(x.textContent ?? ''))
  if (!d) return null
  const m = d.querySelector('.gm-style, .leaflet-container')
  const r = m?.getBoundingClientRect()
  return { kind: m?.classList.contains('gm-style') ? 'google' : m ? 'osm' : 'none', w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0, x: r ? r.left + r.width / 2 : 0, y: r ? r.top + r.height / 2 : 0,
    error: /can't load google maps|for development purposes/i.test(d.textContent ?? '') }
})
check('the map window opens with a map inside', !!box && box.kind !== 'none' && box.w > 200 && box.h > 150, box)
check('no Google error inside the map', box && !box.error, box)
await p.screenshot({ path: `${out}/mappick-open.png` })
if (box && box.kind !== 'none') {
  await p.mouse.click(box.x + 30, box.y + 20); await wait(800)
  const [use] = await p.$$('xpath/.//button[contains(., "Use this point")]')
  check('"Use this point" is there after clicking the map', !!use)
  if (use) {
    const disabled = await use.evaluate((b) => b.disabled)
    check('…and enabled (a pin was dropped)', !disabled)
    await use.click(); await wait(3000)
    const val = await p.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value).find((v) => v.includes('@')) ?? '')
    check('the pickup box gets the named point', val.length > 5, val)
    await p.screenshot({ path: `${out}/mappick-done.png` })
  }
}
check('no page errors', errs.length === 0, errs.slice(0, 3))
if (cons.length) console.log('console errors:', cons.slice(0, 5))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
