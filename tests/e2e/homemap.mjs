// Home page network map: live day / night (4 Dec 2026): the night half is shaded, the sun is drawn, the legend counts the countries in daylight /
// at night, bubbles pulse, and hovering a country in the list focuses it on the map. Desktop + phone, no sideways scroll, no page errors.
// Usage: node tests/e2e/homemap.mjs <outDir> [base, default http://localhost:5082]   (needs the home showcase map on, i.e. sample data)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500, hasTouch: w < 500 })
  await p.goto(base + '/', { waitUntil: 'networkidle2' })
  const legend = await p.waitForSelector('[data-map-daynight]', { timeout: 15000 }).catch(() => null)
  check(`${tag}: day / night legend on the map`, !!legend)
  if (!legend) { await p.close(); continue }
  await p.evaluate(() => document.querySelector('[data-map-daynight]').scrollIntoView({ block: 'center' })); await p.waitForSelector('.m4t-bub', { timeout: 15000 }).catch(() => null); await wait(2500)
  const info = await p.evaluate(() => ({
    legend: document.querySelector('[data-map-daynight]')?.textContent ?? '',
    night: document.querySelectorAll('.leaflet-overlay-pane path').length,
    sun: !!document.querySelector('.m4t-sun'),
    pulse: document.querySelectorAll('.m4t-bub-pulse').length,
    wide: document.documentElement.scrollWidth > innerWidth + 1,
  }))
  check(`${tag}: legend counts daylight / night`, /in daylight/.test(info.legend) && /at night/.test(info.legend), info.legend)
  check(`${tag}: night shading and the sun drawn (OpenStreetMap)`, info.night > 0 && info.sun, info)
  check(`${tag}: bubbles pulse`, info.pulse > 0, info.pulse)
  check(`${tag}: no sideways scroll`, !info.wide)
  if (w > 500) {
    const li = await p.$('[data-map-daynight]')
    const row = await p.evaluateHandle(() => document.querySelector('[data-map-daynight]')?.closest('section')?.querySelector('ul li'))
    if (row && row.asElement()) { await row.asElement().hover(); await wait(1500) }
    check(`${tag}: hovering a country focuses it on the map`, (await p.evaluate(() => document.querySelectorAll('.m4t-bub-focus').length)) === 1)
    await p.screenshot({ path: `${out}/home-map-focus-${tag}.png` })
    await p.mouse.move(5, 5); await wait(1200)
    check(`${tag}: leaving the list clears the focus`, (await p.evaluate(() => document.querySelectorAll('.m4t-bub-focus').length)) === 0)
  }
  await p.screenshot({ path: `${out}/home-map-${tag}.png` })
  check(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2))
  await p.close()
}
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
