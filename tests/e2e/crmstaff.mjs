// CRM "Assigned to" from Staff logins + customer mobile with the country code (24 Nov 2026), in the browser: the drop-down lists the owner
// and staff, a local mobile gets +91 on leaving the box, a staff login opens on "My leads", the booking form needs the mobile.
// Run on a normally started API with fresh demo data (test servers add the staff logins). Usage: node tests/e2e/crmstaff.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
let karan
for (let i = 0; i < 60 && !karan; i++) { karan = await login('karan@eventgaruda.com'); if (!karan) await wait(5000) }
const sky = await login('skyline@eventgaruda.com')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const field = (label) => p.evaluate((l) => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); const lab = [...d.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(l)); const c = lab?.control; if (!c) return null; c.id ||= 'f' + Math.random().toString(36).slice(2); return '#' + c.id }, label)
const typeIn = async (sel, v) => { await p.click(sel, { clickCount: 3 }); await p.type(sel, v) }

await as(sky)
await p.goto(`${B}/app/crm`, { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('New lead')).click()); await wait(800)
const opts = await p.evaluate(() => [...document.querySelectorAll('[data-crm-assigned] select option')].map((o) => o.textContent))
check('Assigned to: nobody, the owner (me), the staff logins, someone else', opts[0] === 'Nobody yet' && opts.some((o) => o.includes('(owner)') && o.includes('me')) && opts.some((o) => o.startsWith('Karan')) && opts.at(-1).startsWith('Someone else'), opts)
await typeIn(await field('Customer name'), 'Divya Nair')
const mob = await field('Mobile')
check('the mobile is required, with the country code hint', await p.evaluate((s) => document.querySelector(s).required, mob) && await p.evaluate(() => document.body.textContent.includes('With the country code')))
await typeIn(mob, '9845066777'); await p.click(await field('Destination')); await wait(300)
check('a local mobile gets +91 on leaving the box', await p.evaluate((s) => document.querySelector(s).value, mob) === '+91 98450 66777', await p.evaluate((s) => document.querySelector(s).value, mob))
const sel = await p.evaluate(() => { const s = document.querySelector('[data-crm-assigned] select'); s.id ||= 'assign'; return '#' + s.id })
const kv = await p.evaluate(() => [...document.querySelectorAll('[data-crm-assigned] select option')].find((o) => o.textContent.startsWith('Karan')).value)
await p.select(sel, kv); await wait(200)
await p.screenshot({ path: `${out}/crmstaff-new.png` })
await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].pop().querySelector('button[type=submit]').click()); await wait(1500)
const leads = await (await fetch(B + '/api/crm/leads', { headers: { Authorization: 'Bearer ' + sky } })).json()
const made = leads.find((l) => l.contactName === 'Divya Nair')
check('lead saved, assigned to Karan, mobile +91', made && made.assignedTo.startsWith('Karan') && made.assignedStaffId && made.contactPhone === '+91 98450 66777', made)

await as(karan)
await p.goto(`${B}/app/crm`, { waitUntil: 'networkidle2' }); await wait(1500)
check('a staff login opens on "My leads"', await p.evaluate(() => document.querySelector('[data-crm-assigned-filter]')?.value === '__mine'))
check('...and sees the lead assigned to them', await p.evaluate(() => document.body.textContent.includes('Divya Nair')))
await p.screenshot({ path: `${out}/crmstaff-mine.png` })

await as(sky)
await p.goto(`${B}/app/marketplace/1?book=1`, { waitUntil: 'networkidle2' }); await wait(1500)
check('booking form: the customer mobile is required', await p.evaluate(() => { const i = document.querySelector('input[data-phone]'); return !!i && i.required }))
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(`${B}/app/crm`, { waitUntil: 'networkidle2' }); await wait(800)
check('phone: CRM fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
