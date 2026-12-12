// Home page redesign (22 Nov 2026): screenshots on desktop and phone, no page errors, nothing wider than the phone,
// the scroll reveals show every section, the fare strip scrolls, and nothing animates for visitors who ask for less motion.
// Usage: node tests/e2e/home.mjs [outDir]   (API on 5082 with the built frontend)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })

async function visit(name, viewport, reduced = false) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport(viewport)
  if (reduced) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' })
  // Scroll down slowly so every section reveals, then back to the top.
  const h = await page.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < h; y += 400) { await page.evaluate((v) => window.scrollTo(0, v), y); await new Promise((r) => setTimeout(r, 90)) }
  await new Promise((r) => setTimeout(r, 1500))
  await page.evaluate(() => window.scrollTo(0, 0))
  await new Promise((r) => setTimeout(r, 400))
  const r = await page.evaluate(() => ({
    hidden: [...document.querySelectorAll('.reveal, .reveal-pop')].filter((e) => getComputedStyle(e).opacity !== '1').length,
    reveals: document.querySelectorAll('.reveal, .reveal-pop').length,
    wide: document.documentElement.scrollWidth > window.innerWidth + 1,
    h1: document.querySelector('h1')?.textContent?.trim(),
    marquee: getComputedStyle(document.querySelector('.m4t-marquee') ?? document.body).animationName,
    words: getComputedStyle(document.querySelector('.m4t-word') ?? document.body).animationName,
  }))
  await page.screenshot({ path: `${out}/home-${name}.png`, fullPage: true })
  await page.close()
  return { ...r, errors }
}

const desk = await visit('desktop', { width: 1440, height: 900 })
check('desktop: no page errors', desk.errors.length === 0, desk.errors)
check('desktop: title is there', !!desk.h1, desk.h1)
check('desktop: every section revealed after scrolling', desk.reveals > 20 && desk.hidden === 0, desk)
check('desktop: the fare strip scrolls', desk.marquee === 'm4t-marquee', desk.marquee)
const phone = await visit('phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
check('phone: no page errors', phone.errors.length === 0, phone.errors)
check('phone: nothing wider than the phone', !phone.wide, phone)
check('phone: every section revealed', phone.hidden === 0, phone)
const calm = await visit('reduced', { width: 1440, height: 900 }, true)
check('less motion: no title or fare-strip animation, everything visible', calm.words === 'none' && calm.marquee === 'none' && calm.hidden === 0, calm)

// ---- Every other public page: the purple page banner, no errors, phone width, everything revealed ----
for (const path of ['/about', '/contact', '/become-an-agent', '/terms', '/search', '/search?cat=Hotel', '/flights', '/no-such-page']) {
  for (const [label, vp] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewport(vp)
    await page.goto(BASE + path, { waitUntil: 'networkidle2' })
    const h = await page.evaluate(() => document.body.scrollHeight)
    for (let y = 0; y < h; y += 500) { await page.evaluate((v) => window.scrollTo(0, v), y); await new Promise((r) => setTimeout(r, 80)) }
    await new Promise((r) => setTimeout(r, 1200))
    const r = await page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent?.trim(),
      banner: !!document.querySelector('main .m4t-grid-bg') || location.pathname === '/no-such-page',
      hidden: [...document.querySelectorAll('.reveal, .reveal-pop')].filter((e) => getComputedStyle(e).opacity !== '1').length,
      wide: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))
    const name = path.replace(/[^a-z]/gi, '') || 'home'
    if (label === 'desktop') await page.evaluate(() => window.scrollTo(0, 0)), await page.screenshot({ path: `${out}/page-${name}.png` })
    check(`${path} (${label}): banner + title, nothing hidden, ${label === 'phone' ? 'fits the phone, ' : ''}no errors`,
      !errors.length && !!r.h1 && r.banner && r.hidden === 0 && !(label === 'phone' && r.wide), { ...r, errors })
    await page.close()
  }
}

await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
