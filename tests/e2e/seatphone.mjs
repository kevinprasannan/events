// Event seat selection on a phone (2 Dec 2026: "seat selection on mobile very bad"): the map opens centred with a swipe hint and
// − / + / Fit zoom; seats keep their size when picked (the 44 px tap rule no longer blows them up); a seat can be picked and un-picked.
// Usage: node tests/e2e/seatphone.mjs <outDir> <item url>   (an agency-website / mini-site event item page with a seat map)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', url = process.argv[3]
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(url, { waitUntil: 'networkidle2' }); await wait(2500)
await p.$eval('[data-seat-scroller]', (e) => e.scrollIntoView({ block: 'center' })).catch(() => {}); await wait(600)
const s0 = await p.evaluate(() => {
  const sc = document.querySelector('[data-seat-scroller]')
  const seats = [...document.querySelectorAll('button[data-seat]:not([disabled])')]
  const sizes = seats.slice(0, 40).map((b) => Math.round(b.getBoundingClientRect().width))
  return { has: !!sc, centred: sc ? Math.abs(sc.scrollLeft - (sc.scrollWidth - sc.clientWidth) / 2) < 4 : false, overflow: sc ? sc.scrollWidth > sc.clientWidth : false,
    hint: !!document.querySelector('[data-seat-hint]'), zoom: !!document.querySelector('[data-seat-zoom]'), maxSeat: Math.max(...sizes), minSeat: Math.min(...sizes), page: document.documentElement.scrollWidth }
})
check('seat map shown', s0.has, s0)
check('opens centred on the stage', s0.centred, s0)
check('swipe hint + zoom buttons', s0.hint && s0.zoom, s0)
check('seats big enough to tap (≥ 16 px)', s0.minSeat >= 16, s0)
check('page itself does not scroll sideways', s0.page <= 392, s0.page)
// pick a seat in view: it must keep its size (no 44 px blow-up)
const pick = await p.evaluate(() => {
  const sc = document.querySelector('[data-seat-scroller]').getBoundingClientRect()
  const b = [...document.querySelectorAll('button[data-seat]:not([disabled])')].find((x) => { const r = x.getBoundingClientRect(); return r.left > sc.left + 10 && r.right < sc.right - 10 && r.top > 80 })
  return b ? b.getAttribute('data-seat') : null
})
const seat = await p.$(`button[data-seat="${pick}"]`)
const before = await seat.evaluate((b) => Math.round(b.getBoundingClientRect().width))
await seat.tap(); await wait(600)
const after = await p.$eval(`button[data-seat="${pick}"]`, (b) => ({ w: Math.round(b.getBoundingClientRect().width), mine: !!b.querySelector('svg') }))
check('a tapped seat is picked and keeps its size', after.mine && Math.abs(after.w - before) <= 1, { before, after })
await p.screenshot({ path: `${out}/seatphone-picked.png` })
await (await p.$('[data-seat-fit]')).tap(); await wait(600)
const fit = await p.$eval('[data-seat-scroller]', (e) => e.scrollWidth <= e.clientWidth + 2)
check('Fit shows the whole hall', fit)
await p.screenshot({ path: `${out}/seatphone-fit.png` })
await br.close()
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
