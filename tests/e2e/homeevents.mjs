// Home page for the new concept (14 Dec 2026: "home network website, need here more good"): a hero with an event search, the events on
// sale (type / city chips, cards with Buy tickets to the organiser's checkout), buying-tickets points, the organiser section, questions;
// none of the old network / handshake / credit pitch. Phones: the events are a swipe row, the page is no wider than the screen.
// Normal API with sample data. Usage: node tests/e2e/homeevents.mjs <outDir> [base]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 1000 })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(2500)

check('hero has an event search box', !!(await p.$('[data-hero-search]')))
const cards = (await p.$$('[data-home-event]')).length
check('events on sale are listed', cards >= 3, cards)
check('type chips', (await p.$$('[data-home-types] button')).length >= 2)
check('city chips', (await p.$$('[data-home-cities] button')).length >= 2)
const old = await p.evaluate(() => document.body.innerText.match(/handshake|partners who|on credit|whole network|open network/gi))
check('no old network / handshake pitch', !old, old)
check('organiser section', !!(await p.$('#organisers')))
const href = await p.$eval('[data-home-buy]', (a) => a.getAttribute('href'))
check('Buy tickets goes to the organiser checkout', /^\/events\/eg-\d+\/item\/\d+/.test(href ?? ''), href)

// A type chip filters the cards
const before = (await p.$$('[data-home-event]')).length
await (await p.$$('[data-home-types] button'))[1].click(); await wait(600)
const after = (await p.$$('[data-home-event]')).length
check('a type chip filters the events', after > 0 && after <= before, { before, after })

await p.click('[data-home-buy]'); await wait(2500)
check('Buy tickets opens the event page', /\/events\/eg-\d+\/item\//.test(p.url()) && !!(await p.$('[data-issued-by]')), p.url())

await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
await p.type('[data-hero-search] input', 'comedy'); await p.keyboard.press('Enter'); await wait(2500)
check('hero search opens the event search filled in', p.url().includes('/search?q=comedy') && (await p.$eval('[data-filter="q"]', (i) => i.value).catch(() => '')) === 'comedy', p.url())

await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(2500)
check('phone: no sideways page scroll', !(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)))
check('phone: events are a swipe row', await p.$eval('[data-home-grid]', (g) => getComputedStyle(g).display === 'flex' && g.scrollWidth > g.clientWidth))
await p.screenshot({ path: `${out}/homeevents-phone.png` })
check('no page errors', errs.length === 0, errs)
await br.close()
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL OK')
process.exit(fails.length ? 1 : 0)
