// Transfer search on a car / transfer mini-site (2 Dec 2026, City Guide UAE): pickup → drop, date, passengers, bags → distance and the
// car classes that fit, each "Book on our website" (or view & book) + "Enquire" with the trip filled in. Desktop and phone.
// Usage: node tests/e2e/minitransfer.mjs <outDir> [base] [slug]   (default site: cityguide-uae-transfers, must be live)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082', slug = process.argv[4] || 'cityguide-uae-transfers'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
// the floating chat button sits bottom-left on phones: bring each box to the middle of the screen first
const mid = async (el) => { await el.evaluate((e) => e.scrollIntoView({ block: 'center' })); await wait(150); return el }
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const errs = []
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
  const p = await br.newPage(); p.on('pageerror', (e) => errs.push(e.message))
  await p.setViewport({ width: w, height: h, isMobile: w < 500 })
  await p.goto(`${B}/e/${slug}`, { waitUntil: 'networkidle2' }); await wait(1500)
  check(`${tag}: search box on the car site`, !!(await p.$('[data-mini-transfer-search]')))
  // round trip: the switch shows a Return date & time
  await (await mid(await p.$('[data-trip="round"]'))).click(); await wait(300)
  check(`${tag}: round trip asks for the return`, !!(await p.$('[data-mini-return]')))
  const ins = await p.$$('[data-mini-transfer-search] input:not([type=datetime-local]):not([type=number])')
  await (await mid(ins[0])).type('Dubai International Airport'); await wait(400); await p.keyboard.press('Escape')
  await (await mid(ins[1])).type('Dubai Marina'); await wait(400); await p.keyboard.press('Escape')
  const nums = await p.$$('[data-mini-transfer-search] input[type=number]')
  await (await mid(nums[0])).evaluate((e) => { e.focus(); e.select() }); await nums[0].type('5')
  await (await mid(nums[1])).evaluate((e) => { e.focus(); e.select() }); await nums[1].type('5')
  await nums[1].press('Enter'); await wait(2500)
  const r = await p.evaluate(() => ({
    result: !!document.querySelector('[data-mini-transfer-result]'), cars: [...document.querySelectorAll('[data-mini-transfer-car]')].map((e) => e.querySelector('p')?.textContent),
    km: /about \d+ km/.test(document.querySelector('[data-mini-transfer-result]')?.textContent ?? ''), wide: document.documentElement.scrollWidth,
    enq: document.querySelector('[data-mini-transfer-car] a[href*="enquiry"]')?.getAttribute('href') ?? '',
    map: !!document.querySelector('[data-mini-route-map] .gm-style, [data-mini-route-map] .leaflet-container'), round: /Round trip/.test(document.querySelector('[data-mini-transfer-result]')?.textContent ?? ''),
  }))
  check(`${tag}: result with the distance`, r.result && r.km, r)
  check(`${tag}: route map shown`, r.map, r)
  check(`${tag}: result says round trip`, r.round, r)
  check(`${tag}: only cars for 5 people and 5 bags`, r.cars.length > 0 && r.cars.every((c) => !/Comfort|Business ·|Luxury/.test(c ?? '')), r.cars)
  check(`${tag}: enquiry link carries the trip`, r.enq.includes('msg=') && r.enq.includes('pax=5'), r.enq)
  check(`${tag}: no sideways scroll`, r.wide <= w + 2, r.wide)
  await (await p.$('[data-mini-transfer-search]')).screenshot({ path: `${out}/minitransfer-${tag}.png` })
  if (tag === 'desk') {
    await p.goto(B + r.enq, { waitUntil: 'networkidle2' }); await wait(1200)
    const msg = await p.$eval('textarea', (t) => t.value).catch(() => '')
    check('the enquiry form is filled with the trip', msg.includes('Transfer (round trip):') && msg.includes('5 passenger'), msg)
  }
  await p.close()
}
await br.close()
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
