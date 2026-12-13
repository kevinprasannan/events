// CRM "About this customer" + Book for this customer (owner, 27 Nov 2026). Checks: an email from a registered MP4 agency opens with the panel
// (level, MP4 enquiry → booking ratio card); "Book for this customer" goes to Search with the banner; the listing booking window has the customer
// filled in; no page errors. Run on a normally started API with sample data. Usage: node tests/e2e/crminsight.mjs [outDir]
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const j = async (m, u, t, b) => (await fetch(B + '/api' + u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json()
const admin = (await j('POST', '/auth/login', null, { identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' })).token
const agent = (await j('POST', '/auth/login', null, { identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' })).token
const basic = (await j('POST', '/auth/login', null, { identifier: 'test.basic@test.m4t', password: 'Demo@1234' })).token
const ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const cur = await j('GET', '/admin/mail-in', admin)
await j('PUT', '/admin/mail-in', admin, { ...cur, enabled: true, mode: 'Mailgun', plans: ALL, inboundDomain: cur.inboundDomain || 'in.test.m4t', localPart: 'enquiry', imapPassword: null })
await j('PUT', '/crm/mail-in', agent, { enabled: true })
const me = await j('GET', '/auth/me', agent)
const buyer = await j('GET', '/auth/me', basic)
// Test Agency - Basic (its handshake buyer with bookings) writes by email.
await j('POST', '/admin/mail-in/test', admin, { agencyId: me.id, fromAddress: buyer.email, subject: `Group seats for the Chennai concert ${Date.now().toString(36)}`, body: 'Please quote 12 seats together for the Chennai concert in February.' })
const lead = (await j('GET', '/crm/leads?folder=email', agent)).find((l) => l.contactEmail === buyer.email.toLowerCase())
check('lead filled from the MP4 profile (company + mobile)', lead && lead.company === buyer.agencyName && !!lead.contactPhone, lead)
const listing = (await j('GET', '/marketplace', agent)).items?.find?.((i) => i.category === 'Event') ?? (await j('GET', '/marketplace', agent)).find?.((i) => i.category === 'Event')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
await autoAccept(p)
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 950 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.crm.view', 'board') }, agent)
await p.goto(B + `/app/crm?lead=${lead.id}`, { waitUntil: 'networkidle2' }); await wait(2000)
check('panel "About this customer" with a level', !!(await p.$('[data-customer-insight] [data-insight-level]')))
check('MP4 card with the enquiry → booking ratio', !!(await p.$('[data-insight-mp4] [data-mp4-ratio]')))
check('own history: handshake / sales shown as good points', await p.$$eval('[data-insight-good] li', (els) => els.some((e) => /Handshake|Bought from you|Registered MP4 agency/.test(e.textContent))))
await (await p.$('[data-customer-insight]')).screenshot({ path: `${out}/crm-insight.png` })
await p.click('[data-insight-book]'); await wait(2000)
check('Book for this customer → Search with the banner', p.url().includes('/app/search') && !!(await p.$(`[data-book-for="${lead.id}"]`)), p.url())
await p.screenshot({ path: `${out}/crm-bookfor-search.png` })
if (listing) {
  await p.goto(B + `/app/marketplace/${listing.id}?book=1`, { waitUntil: 'networkidle2' }); await wait(2000)
  const filled = await p.evaluate((name) => [...document.querySelectorAll('input')].some((i) => i.value === name), lead.contactName)
  check('booking window: the customer is filled in', filled, lead.contactName)
  await p.screenshot({ path: `${out}/crm-bookfor-form.png` })
} else check('an event listing to open', false)
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
