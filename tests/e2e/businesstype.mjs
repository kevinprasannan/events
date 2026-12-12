// Business type (EventGaruda phase 4): sign-up asks Organiser / Venue / Promoter / Agency; it sets the dashboard and menu order (rights
// still come from the plan); admin sees and filters it on Agents. Run on a normally started API with sample data (Development).
// Usage: node tests/e2e/businesstype.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const post = async (path, body, t) => { const r = await fetch(B + '/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => null)] }
const get = async (path, t) => (await fetch(B + '/api' + path, { headers: { Authorization: 'Bearer ' + t } })).json()
const login = async (identifier, password) => (await post('/auth/login', { identifier, password }))[1]
const n = Date.now() % 1000000
const base = { title: 'Ms.', firstName: 'Type', lastName: 'Test', password: 'Events#2026x', city: 'Chennai', country: 'India', marketCode: 'IN', heardFrom: 'Google search', interest: { wants: 'sell' } }
let [st, r] = await post('/auth/register', { ...base, agencyName: `No Type ${n}`, email: `notype${n}@type.test`, phone: `+91 98${String(n).padStart(8, '0')}` })
check('sign-up without a business type is refused', st === 400 && /kind of business/.test(r?.message ?? ''), [st, r])
;[st, r] = await post('/auth/register', { ...base, businessType: 'Venue', agencyName: `Hall ${n}`, email: `venue${n}@type.test`, phone: `+91 97${String(n).padStart(8, '0')}` })
check('sign-up as a venue is accepted', st === 200 || st === 202, [st, r?.message])

const admin = (await login('admin@marketplace4travel.com', 'Admin@1234')).token
const orgLogin = await login('test.premiumplusapi@test.m4t', 'Demo@1234')
const org = orgLogin.token
const agency = (await login('test.basic@test.m4t', 'Demo@1234')).token
check('demo: the event seller is an organiser', orgLogin.user?.businessType === 'Organiser', orgLogin.user?.businessType)
const venues = await get('/admin/users?type=Venue&q=' + encodeURIComponent(`Hall ${n}`), admin)
check('the venue sign-up was saved as a venue', venues.items?.length === 1, venues.items?.map((u) => u.businessType))
const orgs = await get('/admin/users?type=Organiser', admin), ags = await get('/admin/users?type=Agency', admin)
check('admin filter by business type', orgs.items?.length > 0 && orgs.items.every((u) => u.businessType === 'Organiser') && ags.items?.length > 0 && ags.items.every((u) => u.businessType === 'Agency'), [orgs.items?.length, ags.items?.length])

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/become-an-agent', { waitUntil: 'networkidle2' }); await wait(800)
  check('the sign-up form asks the business type (4 choices)', (await p.$$('[data-business-type]')).length === 4)
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, org)
  await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(1200)
  const tiles = await p.$$eval('[data-dash-quick] a', (as) => as.map((a) => a.textContent.trim()))
  check('organiser dashboard starts with events, website and gate', tiles[0] === 'My events' && tiles.includes('My website') && tiles.includes('Gate check-in'), tiles)
  const order = await p.evaluate(() => [...document.querySelectorAll('aside *')].map((e) => e.childElementCount === 0 ? e.textContent.trim().toLowerCase() : '').filter((x) => x === 'search & book' || x === 'my inventory'))
  check('organiser menu: My inventory before Search & book', order[0] === 'my inventory', order)
  await p.screenshot({ path: `${out}/dash-organiser.png` })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, agency)
  await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(1200)
  const tiles2 = await p.$$eval('[data-dash-quick] a', (as) => as.map((a) => a.textContent.trim()))
  check('agency dashboard starts with search and explore', tiles2[0] === 'Search' && tiles2[1] === 'Explore', tiles2)
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, admin)
  await p.goto(B + '/admin/agents?type=Organiser', { waitUntil: 'networkidle2' }); await wait(1200)
  check('Agents page shows the type and the filter', !!(await p.$('[data-filter-type]')) && !!(await p.$('[data-agent-type]')))
  check('no page errors', errors.length === 0, errors)
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
