// Home page product orbit (owner, 27 Nov 2026). Checks: the hero shows the orbit (MP4 in the centre, 3 rings, every product once, each a link to
// its search where searchable), the rings turn, phone width fits (icons only), less motion = still; no page errors. Usage: node tests/e2e/orbit.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(2500)
check('hero shows the orbit with MP4 in the centre', !!(await p.$('[data-hero-orbit] [data-product-orbit]')) && !!(await p.$('[data-orbit-centre] img')))
const items = await p.$$eval('[data-orbit-item]', (els) => els.map((e) => e.dataset.orbitItem))
check('every product once (16 categories)', items.length === 16 && new Set(items).size === 16, items)
check('3 rings', (await p.$$('.m4t-orbit-ring')).length === 3)
const links = await p.$$eval('a[data-orbit-item]', (els) => els.map((e) => e.getAttribute('href')))
check('chips link to the search', links.length >= 10 && links.every((h) => h.startsWith('/search?cat=')), links.slice(0, 3))
// Every disc is clickable: the element under each icon's centre is its own link (decorations must not cover them).
const blocked = await p.evaluate(() => [...document.querySelectorAll('a[data-orbit-item]')].filter((a) => {
  const r = a.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
  return e?.closest('a') !== a
}).map((a) => a.dataset.orbitItem))
check('every icon can be clicked (nothing on top)', blocked.length === 0, blocked)
const hol = await p.$('a[data-orbit-item="Holidays"]'); const hb = await hol.boundingBox()
await p.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2); await wait(1800)
check('clicking Holidays opens Search on the Holidays tab', p.url().endsWith('/search?cat=Holidays'), p.url())
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
const t1 = await p.$eval('.m4t-orbit-ring', (e) => getComputedStyle(e).transform); await wait(1200)
const t2 = await p.$eval('.m4t-orbit-ring', (e) => getComputedStyle(e).transform)
check('the rings turn', t1 !== t2, [t1, t2])
await (await p.$('[data-hero-orbit]')).screenshot({ path: `${out}/orbit.png` })
await p.screenshot({ path: `${out}/orbit-hero.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(2000)
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await (await p.$('[data-hero-orbit]')).screenshot({ path: `${out}/orbit-phone.png` })
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
check('less motion: still', (await p.$eval('.m4t-orbit-ring', (e) => getComputedStyle(e).animationName)) === 'none')
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
