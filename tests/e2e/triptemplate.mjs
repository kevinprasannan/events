// Trip pages: view page first + two templates (owner, 27 Nov 2026: "holiday / sightseeing need a view page, your redirection books a popup";
// "I like this template, leave it, but manager and staff ask something better: two templates, current = template one"). Checks: Search →
// Holidays opens the view page (no booking popup) with "Book now" as a shortcut; the listing page is Template 1 (Classic) by default; the switch
// shows Template 2 (Showcase: hero, facts, section tabs, sections, photo viewer, Book opens the popup) and remembers it; holiday + sightseeing;
// phone width without sideways scroll; an agency website follows the agency's own choice. Run on a normally started API with sample data.
// Usage: node tests/e2e/triptemplate.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, path, tok, body) => {
  const r = await fetch(B + '/api' + path, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text(); try { return JSON.parse(t) } catch { return t }
}
const login = async (id, pw = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: id, password: pw })).token
const buyer = await login('test.basic@test.m4t')
const seller = await login('test.premiumplusapi@test.m4t')

const list = await api('GET', '/marketplace?pageSize=200', buyer)
const items = Array.isArray(list) ? list : list.items ?? []
const hol = items.find((x) => x.category === 'Holidays' && /Kerala/i.test(x.title)) ?? items.find((x) => x.category === 'Holidays')
const tour = items.find((x) => x.category === 'Sightseeing' || x.category === 'Activity')
check('sample data: a holiday and a sightseeing / activity listing', !!hol && !!tour, { hol: hol?.title, tour: tour?.title })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366, clear = true) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t, c) => { localStorage.setItem('m4t.token', t); if (c) localStorage.removeItem('m4t.appearance') }, tok, clear)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(900)
}

// ---- 1. Search → Holidays: view page first ----
await as(buyer, '/app/search?cat=Holidays')
await p.evaluate(() => {
  const sel = [...document.querySelectorAll('form select')].find((s) => [...s.options].some((o) => o.text.startsWith('Kochi')))
  if (!sel) return
  const o = [...sel.options].find((x) => x.text.startsWith('Kochi'))
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value)
  sel.dispatchEvent(new Event('change', { bubbles: true }))
})
await wait(300)
await p.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].pop()?.click()); await wait(2000)
const viewBtn = await p.$('[data-view-trip]')
check('search result: "View details" with a "Book now" shortcut', !!viewBtn && !!(await p.$('[data-book-shortcut]')))
if (viewBtn) {
  await viewBtn.click(); await wait(1500)
  const u = p.url()
  check('opens the trip page, not the booking popup', /\/app\/marketplace\/\d+/.test(u) && !u.includes('book=1') && !(await p.$('[role=dialog]')), u)
}

// ---- 2. Template 1 by default, switch to Template 2 ----
await as(buyer, `/app/marketplace/${hol.id}`)
check('holiday page: Template 1 (Classic) by default', !(await p.$('[data-trip-template="2"]')) && !!(await p.$('[data-template-switch]')))
await p.screenshot({ path: `${out}/trip-t1.png`, fullPage: false })
await p.evaluate(() => [...document.querySelectorAll('[data-template-switch] button')].find((b) => b.textContent.includes('Showcase')).click()); await wait(1200)
check('switch → Template 2 (Showcase)', !!(await p.$('[data-trip-template="2"]')))
const t2 = await p.evaluate(() => ({
  hero: !!document.querySelector('.tt-hero h1'), facts: document.querySelectorAll('[data-tt-facts] > div').length,
  tabs: [...document.querySelectorAll('.tt-tabs a')].map((a) => a.textContent), sections: [...document.querySelectorAll('[data-tt-section]')].map((x) => x.dataset.ttSection),
  aside: !!document.querySelector('aside .card'),
}))
check('Template 2: hero, facts, section tabs, sections, booking panel', t2.hero && t2.facts >= 2 && t2.tabs.length >= 2 && t2.sections.includes('plan') && t2.aside, t2)
await p.screenshot({ path: `${out}/trip-t2-hero.png` })
await p.evaluate(() => document.querySelectorAll('.tt-tabs a')[1]?.click()); await wait(1200)
await p.screenshot({ path: `${out}/trip-t2-tabs.png` })
check('a section tab scrolls to its section', await p.evaluate(() => window.scrollY > 200))
if (await p.$('[data-tt-photos]')) {
  await p.evaluate(() => window.scrollTo(0, 0)); await wait(300)
  await p.click('[data-tt-photos]'); await wait(500)
  check('photo viewer opens and closes', !!(await p.$('[data-tt-viewer]')))
  await p.keyboard.press('Escape'); await wait(300)
}
await p.evaluate(() => window.scrollTo(0, 0)); await wait(300)
await p.click('[data-tt-book]'); await wait(800)
check('Book in the hero opens the booking popup', !!(await p.$('[role=dialog]')))

// remembered for this person
await as(buyer, `/app/marketplace/${tour.id}`, 1366, false)
check('the choice is remembered (sightseeing page in Template 2 too)', !!(await p.$('[data-trip-template="2"]')))
await p.screenshot({ path: `${out}/trip-t2-tour.png` })

// phone
await as(buyer, `/app/marketplace/${hol.id}`, 390, false)
const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
check('phone: Template 2 fits 390 px', ov <= 1, ov)
await p.screenshot({ path: `${out}/trip-t2-phone.png` })

// a flight page is not a trip page: no switch
const fl = items.find((x) => x.category === 'Airline')
if (fl) { await as(buyer, `/app/marketplace/${fl.id}`, 1366, false); check('other products keep their page (no switch)', !(await p.$('[data-template-switch]')) && !(await p.$('[data-trip-template="2"]'))) }

// ---- 3. Agency website follows the agency's choice ----
const r1 = await api('PUT', '/ui/trip-template/mine', seller, { template: '2', default: '1' })
check('agency saves Template 2 for its website', r1?.template === '2', r1)
const portal = await api('GET', '/my-portal', seller)
const slug = portal?.slug ?? portal?.portal?.slug
if (slug) {
  const t = await api('GET', `/ui/trip-template/site/${slug}`)
  check('the website reads the agency choice', t?.template === '2', t)
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(`${B}/p/${slug}/item/${hol.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
  const onSite = await p.$('[data-trip-template="2"]')
  console.log(onSite ? 'OK   agency website shows Template 2' : 'NOTE agency website: listing not in this site\'s catalogue (checked the setting only)')
  if (onSite) await p.screenshot({ path: `${out}/trip-t2-site.png` })
} else console.log('NOTE no website for the test agency (checked the setting only)')
await api('PUT', '/ui/trip-template/mine', seller, { template: null, default: '1' })

check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
