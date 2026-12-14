// Guided tours (24 Nov 2026, Driver.js): the welcome tour starts once on the dashboard and points at the menu in every layout (side menu,
// top bar, phone), "Guide" (compass) runs the page's tour, the Guided tours page, the getting started list ticks itself, admin tour + switches.
// Run on a normally started API with fresh demo data. Usage: node tests/e2e/guide.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const get = async (t, path) => (await fetch(B + '/api' + path, { headers: { Authorization: 'Bearer ' + t } })).json()
const admin = await login('admin@eventgaruda.com', 'Admin@1234'); const globe = await login('globe@eventgaruda.com'); const coastal = await login('coastal@eventgaruda.com')
for (const t of [admin, globe, coastal]) await fetch(B + '/api/tours/reset', { method: 'POST', headers: { Authorization: 'Bearer ' + t } })
await fetch(B + '/api/admin/tours', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify({ enabled: true, autoStart: true, checklist: true }) })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t, layout = 'side') => p.evaluate((x, l) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', l); localStorage.setItem('m4t.tours.force', '1') }, t, layout)
const pop = () => p.evaluate(() => { const d = document.querySelector('.driver-popover.m4t-tour'); return d ? { title: d.querySelector('.driver-popover-title')?.textContent, progress: d.querySelector('.driver-popover-progress-text')?.textContent } : null })
// Walks a running tour to the end: for each step, the title and whether a real element (not the centre placeholder) is lit.
async function walk() {
  const steps = []
  for (let i = 0; i < 20; i++) {
    const s = await p.evaluate(() => {
      const d = document.querySelector('.driver-popover.m4t-tour'); if (!d) return null
      const el = document.querySelector('.driver-active-element')
      const r = d.getBoundingClientRect()
      return { title: d.querySelector('.driver-popover-title')?.textContent, lit: !!el && el.id !== 'driver-dummy-element', inView: r.left >= 0 && r.right <= innerWidth + 1, last: d.querySelector('.driver-popover-next-btn')?.textContent?.includes('Done') }
    })
    if (!s) break
    steps.push(s)
    await p.evaluate(() => document.querySelector('.driver-popover-next-btn').click()); await wait(450)
  }
  return steps
}

// 1. Buyer, side menu: the welcome tour starts by itself on the dashboard
await as(globe)
await p.goto(`${B}/app`, { waitUntil: 'networkidle2' }); await wait(2600)
const first = await pop()
check('welcome tour starts on the first visit to the dashboard', first?.title === 'Welcome to Marketplace4Travel', first)
await p.screenshot({ path: `${out}/guide-welcome.png` })
await p.evaluate(() => document.querySelector('.driver-popover-next-btn').click()); await wait(500)
await p.screenshot({ path: `${out}/guide-step.png` })
const steps = await walk()
const lit = (t) => steps.find((s) => s.title === t)?.lit
check('side menu: Search, Marketplace, My Trips, Payments are pointed at', ['Search', 'Marketplace', 'My Trips', 'Payments follow-up'].every(lit), steps)
check('...and the to-do, bell and guide button', ['Your to-do', 'Notifications', 'Help on any page'].every(lit), steps)
check('finished: no tour on screen', !(await pop()))
await wait(600)
check('finished is saved for this person', (await get(globe, '/tours')).progress['welcome-buyer'] === 'done')
await p.goto(`${B}/app`, { waitUntil: 'networkidle2' }); await wait(2600)
check('it does not start again', !(await pop()))

// Getting started list ticks itself
const gs = await p.evaluate(() => ({ shown: !!document.querySelector('[data-tour="getting-started"]'), tour: !!document.querySelector('[data-checklist="tour"][data-done]') }))
check('getting started list on the dashboard, "Take the welcome tour" ticked', gs.shown && gs.tour, gs)
await p.screenshot({ path: `${out}/guide-getting-started.png` })

// 2. "Guide" button runs the page's tour
await p.goto(`${B}/app/crm`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.click('[data-tour="guide"]'); await wait(1200)
const crm = await walk()
check('compass on CRM: the CRM guide, pointing at New lead and the My leads filter', crm[0]?.title === 'New lead' && crm[0].lit && crm.find((s) => s.title === 'Everyone or My leads')?.lit, crm)
await p.goto(`${B}/app/payments`, { waitUntil: 'networkidle2' }); await wait(1500)
await p.click('[data-tour="guide"]'); await wait(1200)
const pay = await walk()
check('compass on Payments follow-up: the tabs are pointed at', pay[0]?.title === 'To collect / To pay' && pay[0].lit, pay)

// 3. Guided tours page: start a tour that lives on another page
await p.goto(`${B}/app/tours`, { waitUntil: 'networkidle2' }); await wait(1200)
const cards = await p.evaluate(() => [...document.querySelectorAll('[data-tour-card]')].map((c) => c.getAttribute('data-tour-card')))
check('Guided tours page lists the buyer\'s tours (no seller tours)', cards.includes('welcome-buyer') && cards.includes('page-search') && !cards.includes('page-sales') && !cards.includes('welcome-seller'), cards)
check('Guided tours in the Help menu', await p.evaluate(() => !!document.querySelector('aside a[href="/app/tours"]')))
await p.evaluate(() => [...document.querySelectorAll('[data-tour-card="page-search"] button')].find((b) => b.textContent.includes('Start'))?.click()); await wait(2200)
check('Start opens Search and runs its tour on the product tiles', p.url().endsWith('/app/search') && (await pop())?.title === 'Pick the product' && await p.evaluate(() => !!document.querySelector('[data-search-tabs].driver-active-element')))
await p.keyboard.press('Escape'); await wait(500)
check('Esc closes it (saved as skipped)', !(await pop()) && (await get(globe, '/tours')).progress['page-search'] === 'skipped')

// 4. Seller, top menu bar: menu items inside drop-downs point at the group
await as(coastal, 'top')
await p.goto(`${B}/app`, { waitUntil: 'networkidle2' }); await wait(2600)
check('seller gets the seller welcome tour', (await pop())?.title === 'Welcome to Marketplace4Travel')
const top = await walk()
check('top bar: every menu step points at something on screen', top.filter((s) => ['Search and buy', 'My Inventory', 'Sales', 'Handshakes', 'Payments follow-up', 'CRM'].includes(s.title)).every((s) => s.lit) && top.length >= 10, top)

// 5. Phone
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.evaluate(() => fetch('/api/tours/reset', { method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('m4t.token') } }))
await p.goto(`${B}/app`, { waitUntil: 'networkidle2' }); await wait(2600)
check('phone: the welcome tour starts', (await pop())?.title === 'Welcome to Marketplace4Travel')
await p.evaluate(() => document.querySelector('.driver-popover-next-btn').click()); await wait(500)
await p.screenshot({ path: `${out}/guide-phone.png` })
const phone = await walk()
check('phone: every step fits the screen and the menu steps point at the tab bar or the menu button', phone.every((s) => s.inView) && ['Search and buy', 'Sales'].every((t) => phone.find((s) => s.title === t)?.lit), phone)
check('phone: page still fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390))
await p.setViewport({ width: 1366, height: 900 })

// 6. Admin: own welcome tour, switches and numbers
await as(admin)
await p.goto(`${B}/admin`, { waitUntil: 'networkidle2' }); await wait(2600)
check('admin gets the admin welcome tour', (await pop())?.title === 'Welcome, MP4 team')
const adm = await walk()
check('admin tour points at Live Monitor, Content health, Agents, All settings', ['Live Monitor', 'Content health', 'Agents', 'All settings'].every((t) => adm.find((s) => s.title === t)?.lit), adm)
await p.goto(`${B}/admin/tours`, { waitUntil: 'networkidle2' }); await wait(1500)
check('admin Guided tours: switches and who took the tours', await p.evaluate(() => document.querySelectorAll('[data-tour-setting]').length === 3 && document.querySelector('[data-tour-stats]')?.textContent.includes('Welcome tour')))
await p.screenshot({ path: `${out}/guide-admin.png`, fullPage: true })
await p.evaluate(() => document.querySelector('[data-tour-setting="enabled"]').click())
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Save').click()); await wait(1200)
await as(globe)
await p.goto(`${B}/app/crm`, { waitUntil: 'networkidle2' }); await wait(1500)
check('tours switched off: no compass button', await p.evaluate(() => !document.querySelector('[data-tour="guide"]')))
await fetch(B + '/api/admin/tours', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify({ enabled: true, autoStart: true, checklist: true }) })

check('no page errors', errors.length === 0, errors)
// Back to the default (owner, 25 Nov 2026: "guide tour when I click only need to come"): no tour starts by itself.
await fetch(B + '/api/admin/tours', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify({ enabled: true, autoStart: false, checklist: true }) })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.tours.force', '1') }, await login('tickethub@eventgaruda.com'))
await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(2500)
check('auto-start off (default): the dashboard opens without a tour', !(await p.evaluate(() => !!document.querySelector('.driver-popover'))))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
