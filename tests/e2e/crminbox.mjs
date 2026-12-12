// CRM inbox, labels, spam and dashboard (owner, 27 Nov 2026). Checks: Inbox view with folders, labels and the reading pane; opening a lead marks it read;
// labels from the lead; report spam from the lead (moves to the Spam folder); the Dashboard with the usage / SLA levels and charts; admin CRM usage;
// phone width; no page errors. Run on a normally started API with sample data. Usage: node tests/e2e/crminbox.mjs [outDir]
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
// One email lead to read: switch email enquiries on and send one through the admin test.
const ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const cur = await j('GET', '/admin/mail-in', admin)
await j('PUT', '/admin/mail-in', admin, { ...cur, enabled: true, mode: 'Mailgun', plans: ALL, inboundDomain: cur.inboundDomain || 'in.test.m4t', localPart: 'enquiry', imapPassword: null })
await j('PUT', '/crm/mail-in', agent, { enabled: true })
const me = await j('GET', '/auth/me', agent)
const run = Date.now().toString(36)
await j('POST', '/admin/mail-in/test', admin, { agencyId: me.id, fromAddress: `meera.${run}@example.com`, fromName: 'Meera Nair', subject: 'Andaman honeymoon in January', body: 'Hi, we are a couple looking for 5 nights in Havelock and Port Blair in January. Budget 1.2 lakh. Please share options.' })
await j('POST', '/admin/mail-in/test', admin, { agencyId: me.id, fromAddress: `offers.${run}@example.net`, fromName: 'SEO Team', subject: 'Rank your website on Google', body: 'We offer SEO services and backlinks.' })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
await autoAccept(p)
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1440, height: 950 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.crm.view', 'inbox') }, agent)
await p.goto(B + '/app/crm', { waitUntil: 'networkidle2' }); await wait(1500)
check('Inbox view with folders', !!(await p.$('[data-crm-inbox]')) && !!(await p.$('[data-folder="spam"]')))
const row = await p.$$eval('[data-inbox-lead]', (els) => els.map((e) => ({ id: e.dataset.inboxLead, unread: e.dataset.unread, text: e.textContent })).find((x) => x.text.includes('Andaman')))
check('the new email lead is in the inbox, unread', row && row.unread === '1', row)
check('the spam email is not in the inbox', !(await p.$$eval('[data-inbox-lead]', (els) => els.some((e) => e.textContent.includes('Rank your website')))))
await p.screenshot({ path: `${out}/crm-inbox.png` })
await p.click(`[data-inbox-lead="${row.id}"]`); await wait(1500)
check('reading pane shows the lead with its email', !!(await p.$(`[data-reading-pane] [data-lead-body="${row.id}"]`)) && !!(await p.$('[data-reading-pane] [data-thread-email="In"]')))
check('opened = read', (await p.$eval(`[data-inbox-lead="${row.id}"]`, (e) => e.dataset.unread)) !== '1')
await p.click('[data-reading-pane] [data-lead-add-label]'); await wait(300)
await p.click('[data-reading-pane] [data-pick-label="Honeymoon"]'); await wait(1500)
check('label added from the lead', !!(await p.$('[data-reading-pane] [data-crm-label="Honeymoon"]')))
await p.screenshot({ path: `${out}/crm-inbox-lead.png` })
await p.click('[data-folder="spam"]'); await wait(1200)
check('Spam folder holds the SEO email (automatic guess)', await p.$$eval('[data-inbox-lead]', (els) => els.some((e) => e.textContent.includes('Rank your website'))))
await p.screenshot({ path: `${out}/crm-spam.png` })
// Report spam from the lead
await p.click('[data-folder="all"]'); await wait(1000)
await p.click(`[data-inbox-lead="${row.id}"]`); await wait(1200)
await p.click('[data-reading-pane] [data-lead-spam]'); await wait(400)
await p.click('[data-spam-confirm]'); await wait(1500)
check('report spam: gone from the inbox', !(await p.$(`[data-inbox-lead="${row.id}"]`)))
await p.click('[data-folder="spam"]'); await wait(1200)
check('… and in Spam', !!(await p.$(`[data-inbox-lead="${row.id}"]`)))
await p.click(`[data-inbox-lead="${row.id}"]`); await wait(1200)
await p.click('[data-reading-pane] [data-lead-notspam]'); await wait(1500)
await p.click('[data-folder="all"]'); await wait(1200)
check('not spam: back in the inbox', !!(await p.$(`[data-inbox-lead="${row.id}"]`)))

// Dashboard
await p.click('[data-crm-view="dashboard"]'); await wait(2500)
check('dashboard: usage and SLA levels, charts, people table', !!(await p.$('[data-usage-level]')) && !!(await p.$('[data-sla-level]')) && !!(await p.$('[data-chart="funnel"]')) && !!(await p.$('[data-chart="heat"]')) && !!(await p.$('[data-people-table]')))
await p.screenshot({ path: `${out}/crm-dashboard.png`, fullPage: true })

// Phone
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.evaluate(() => localStorage.setItem('m4t.crm.view', 'inbox'))
await p.goto(B + '/app/crm', { waitUntil: 'networkidle2' }); await wait(1500)
check('phone: inbox fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await p.screenshot({ path: `${out}/crm-inbox-phone.png` })
await p.evaluate(() => localStorage.setItem('m4t.crm.view', 'dashboard'))
await p.goto(B + '/app/crm', { waitUntil: 'networkidle2' }); await wait(2000)
check('phone: dashboard fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)

// Admin
await p.setViewport({ width: 1440, height: 950 })
await p.evaluate((t) => localStorage.setItem('m4t.token', t), admin)
await p.goto(B + '/admin/crm', { waitUntil: 'networkidle2' }); await wait(2500)
check('admin: CRM usage table', !!(await p.$('[data-admin-crm-usage]')) && (await p.$$('[data-usage-row]')).length > 0)
await p.screenshot({ path: `${out}/admin-crm-usage.png` })
await p.click('[data-usage-row]'); await wait(2500)
check("admin: an agency's dashboard", !!(await p.$('[data-admin-crm-agency] [data-crm-dashboard]')))
await p.click('[data-admin-crm-tab="data"]').catch(() => {})

check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
