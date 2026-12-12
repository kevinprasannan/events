// View pages per product (owner, 27 Nov 2026: "hotel also view page needed ... build as per table"). Checks: hotels, cruise, events, MICE,
// charter, visa and helicopter have the Classic / Showcase switch and a Showcase page (hero, facts, sections, Book opens the booking window);
// insurance / car / bus / flights keep their page (no switch); Search → Hotels, Cruise, Events and Visa open the view page first with a
// Book now shortcut. Run on a normally started API with sample data. Usage: node tests/e2e/viewpages.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.basic@test.m4t', password: 'Demo@1234' }) })).json()).token
const list = await (await fetch(B + '/api/marketplace?pageSize=300', { headers: { Authorization: 'Bearer ' + tok } })).json()
const items = Array.isArray(list) ? list : list.items ?? []
const first = (cat) => items.find((x) => x.category === cat && /^ALL - /.test(x.title)) ?? items.find((x) => x.category === cat)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.appearance', JSON.stringify({ tripTemplate: '2' })) }, tok)

for (const cat of ['Hotel', 'Cruise', 'Event', 'Mice', 'Charter', 'Visa', 'Helicopter']) {
  const it = first(cat)
  if (!it) { check(`${cat}: a sample listing`, false); continue }
  await p.goto(`${B}/app/marketplace/${it.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
  const v = await p.evaluate(() => ({
    t2: !!document.querySelector('[data-trip-template="2"]'), sw: !!document.querySelector('[data-template-switch]'), hero: !!document.querySelector('.tt-hero h1'),
    facts: document.querySelectorAll('[data-tt-facts] > div').length, sections: [...document.querySelectorAll('[data-tt-section]')].map((x) => x.dataset.ttSection),
  }))
  check(`${cat} "${it.title.slice(0, 40)}": Showcase page (${v.sections.join(', ')})`, v.t2 && v.sw && v.hero && v.facts >= 1 && v.sections.length >= 2, v)
  if (['Hotel', 'Cruise', 'Event'].includes(cat)) await p.screenshot({ path: `${out}/view-${cat.toLowerCase()}.png` })
  const book = await p.$('[data-tt-book]')
  if (book) { await book.click(); await wait(800); check(`${cat}: Book opens the booking window`, !!(await p.$('[role=dialog]'))); await p.keyboard.press('Escape'); await wait(300) }
}
for (const cat of ['Insurance', 'Car', 'Bus', 'Airline']) {
  const it = first(cat); if (!it) continue
  await p.goto(`${B}/app/marketplace/${it.id}`, { waitUntil: 'networkidle2' }); await wait(800)
  check(`${cat}: keeps its page (no switch)`, !(await p.$('[data-template-switch]')) && !(await p.$('[data-trip-template="2"]')))
}

// Search: view first with a Book now shortcut
async function search(cat, place) {
  await p.goto(`${B}/app/search?cat=${cat}`, { waitUntil: 'networkidle2' }); await wait(900)
  if (place) await p.evaluate((src) => {
    const re = new RegExp(src)
    const sel = [...document.querySelectorAll('form select')].find((s) => [...s.options].some((o) => re.test(o.text)))
    if (!sel) return
    const o = [...sel.options].find((x) => re.test(x.text))
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value)
    sel.dispatchEvent(new Event('change', { bubbles: true }))
  }, place.source)
  await wait(200)
  await p.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].pop()?.click()); await wait(2200)
}
for (const [cat, place] of [['Hotel', /listing/], ['Cruise'], ['Event'], ['Visa', /^Singapore/]]) {
  await search(cat, place)
  const btn = await p.$('[data-view-trip]')
  check(`Search ${cat}: View details + Book now`, !!btn && !!(await p.$('[data-book-shortcut]')))
  if (btn) {
    await btn.click(); await wait(1500)
    check(`Search ${cat}: opens the view page, no booking window`, /\/app\/marketplace\/\d+/.test(p.url()) && !p.url().includes('book=1') && !(await p.$('[role=dialog]')), p.url())
  }
}
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
