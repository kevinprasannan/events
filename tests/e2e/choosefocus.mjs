// "Choose your seats" (2 Dec 2026: "need a good focus, some places it's showing hidden"): tapping it on an event page must bring the seat
// map into view below the sticky header, not under it, and mark it. Phone + desktop.
// Usage: node tests/e2e/choosefocus.mjs <outDir> <item url>
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', url = process.argv[3]
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[390, 844, 'phone'], [1440, 900, 'desk']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  await p.goto(url, { waitUntil: 'networkidle2' }); await wait(2000)
  const btn = await p.$('[data-choose-seats]')
  check(`${tag}: "Choose your seats" button`, !!btn)
  if (!btn) { await p.close(); continue }
  await btn.evaluate((e) => e.scrollIntoView({ block: 'center' })); await wait(300)
  await btn.click(); await wait(1500)
  const r = await p.evaluate(() => {
    const header = [...document.querySelectorAll('header')].map((e) => e.getBoundingClientRect()).filter((b) => getComputedStyle(document.querySelector('header')).position !== 'static').reduce((m, b) => Math.max(m, b.bottom), 0)
    const banner = document.querySelector('[data-mini-preview]')?.getBoundingClientRect().bottom ?? 0
    const top = Math.max(header, banner)
    const target = document.querySelector('[data-seat-picker]') ?? document.querySelector('[data-seat-scroller]')
    const t = target?.getBoundingClientRect()
    return { top: Math.round(top), targetTop: t ? Math.round(t.top) : null, inView: !!t && t.top >= top - 2 && t.top < innerHeight - 80, focus: !!document.querySelector('[data-seat-focus="on"]') }
  })
  check(`${tag}: seat picker in view below the header`, r.inView, r)
  check(`${tag}: seat picker highlighted`, r.focus, r)
  await p.screenshot({ path: `${out}/choosefocus-${tag}.png` })
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
