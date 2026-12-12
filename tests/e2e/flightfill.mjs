// "Fill" right next to the Flight No. box (owner, 25 Nov 2026: "Fill from flight number, next to flight no will be great"): a seller adds
// a flight listing, types a flight number and presses Fill (or Enter): the airline, times and route are filled from an earlier listing of
// the same flight, or the airline from its code. Run on a normally started API with sample data. Usage: node tests/e2e/flightfill.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'coastal@demo.m4t', password: 'Demo@1234' }) })).json()).token

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
for (const [w, h] of [[1366, 900], [390, 844]]) {
  await p.setViewport({ width: w, height: h, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(`${B}/app/inventory/new`, { waitUntil: 'networkidle2' }); await wait(1000)
  await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Airline')?.click()); await wait(600)
  const layout = await p.evaluate(() => {
    const box = document.querySelector('[data-flight-no] input'); const btn = document.querySelector('[data-flight-fill]')
    if (!box || !btn) return null
    const a = box.getBoundingClientRect(), b = btn.getBoundingClientRect()
    return { sameRow: Math.abs(a.top - b.top) < 6, rightOf: b.left >= a.right - 1, old: [...document.querySelectorAll('main button')].some((x) => x.textContent.includes('Fill from flight number')), wide: document.documentElement.scrollWidth }
  })
  check(`${w}px: Fill button sits right next to the Flight No. box`, layout?.sameRow && layout?.rightOf, layout)
  check(`${w}px: the old separate button is gone, page fits`, layout && !layout.old && layout.wide <= w, layout)
  if (w > 500) {
    await p.type('[data-flight-no] input', '6E 1461')
    await p.click('[data-flight-fill]'); await wait(1500)
    const filled = await p.evaluate(() => ({ msg: document.querySelector('[data-flight-no] p')?.textContent, airline: [...document.querySelectorAll('main input')].find((i) => i.labels?.[0]?.textContent?.startsWith('Airline'))?.value }))
    check('typing 6E 1461 and pressing Fill fills the airline (IndiGo)', /IndiGo/i.test(filled.airline ?? ''), filled)
    await p.screenshot({ path: `${out}/flight-fill.png` })
  } else await p.screenshot({ path: `${out}/flight-fill-phone.png` })
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
