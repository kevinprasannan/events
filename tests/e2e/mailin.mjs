// Email enquiries (owner, 25 Nov 2026): admin page (way in, webhook address, test), the agency's "Email enquiries" window (address, on / off,
// Gmail / Outlook steps, emails received) and a lead's email thread with "Reply by email". Run on a normally started API with demo data.
// Usage: node tests/e2e/mailin.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@eventgaruda.com', 'Admin@1234'), ag = await login('himalaya@eventgaruda.com')
const J = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t })
const all = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const v = await (await fetch(B + '/api/admin/mail-in', { method: 'PUT', headers: J(admin), body: JSON.stringify({ enabled: true, mode: 'Mailgun', plans: all, inboundDomain: 'in.agency.test', localPart: 'enquiry', imapPort: 993, imapSsl: true, useAi: true, replyFromCrm: true }) })).json()
const token = v.webhookUrl.split('/').pop()
await fetch(B + '/api/crm/mail-in', { method: 'PUT', headers: J(ag), body: JSON.stringify({ enabled: true }) })
const mine = await (await fetch(B + '/api/crm/mail-in', { headers: J(ag) })).json()
const run = Math.random().toString(36).slice(2, 7)
const form = new URLSearchParams({ recipient: mine.address, from: `Meera Iyer <meera.${run}@example.com>`, subject: 'Manali snow trip', 'body-plain': 'Hello, 2 adults want Manali 4 nights in January with snow activities. Budget 50,000. Mobile 98450 22334.', 'Message-Id': `<${run}@ex.com>`, 'message-headers': '[]' })
await fetch(B + `/api/mail-in/${token}`, { method: 'POST', body: form })
const lead = (await (await fetch(B + '/api/crm/leads?kind=Email', { headers: J(ag) })).json()).find((l) => l.contactEmail === `meera.${run}@example.com`)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
await as(admin, '/admin/mail-in')
check('admin page: settings, webhook address, example address', await p.evaluate(() => !!document.querySelector('[data-admin-mailin]') && /\/api\/mail-in\//.test(document.querySelector('[data-mailin-webhook]')?.textContent ?? '') && /enquiry\+abc123@in\.test\.m4t/.test(document.querySelector('[data-mailin-example]')?.textContent ?? '')))
check('admin page: emails received list', await p.evaluate(() => /Manali snow trip/.test(document.body.innerText)))
await p.screenshot({ path: `${out}/mailin-admin.png`, fullPage: true })

await as(ag, '/app/crm?mail=1')
const box = await p.evaluate(() => ({ addr: document.querySelector('[data-mailin-address]')?.textContent, on: document.querySelector('[data-mailin-on]')?.getAttribute('aria-checked') === 'true', recent: document.querySelector('[data-mailin-recent]')?.textContent ?? '' }))
check('agency window: own address, switched on, the email received with "New lead"', box.addr?.startsWith('enquiry+') && box.on && /Manali snow trip/.test(box.recent) && /New lead/.test(box.recent), box)
await p.screenshot({ path: `${out}/mailin-agency.png` })
await as(ag, `/app/crm?lead=${lead?.id}`)
check('the lead shows its email', await p.evaluate(() => /Manali 4 nights/.test(document.querySelector('[data-lead-emails]')?.textContent ?? '')))
await p.click('[data-lead-reply]'); await wait(400)
await p.evaluate(() => [...document.querySelectorAll('[data-lead-reply-form] button')].find((b) => b.textContent.includes('Here is your quote'))?.click()); await wait(200)
await p.click('[data-lead-reply-form] button[type=submit]'); await wait(1500)
const thread = await p.evaluate(() => document.querySelector('[data-lead-emails]')?.textContent ?? '')
check('Reply by email (template) is sent and shown in the thread', await p.evaluate(() => !!document.querySelector('[data-thread-email="Out"]')) && /quote/.test(thread), thread.slice(0, 200))
await p.screenshot({ path: `${out}/mailin-lead.png` })
await as(ag, '/app/crm?mail=1', 390)
check('phone: the window fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await fetch(B + '/api/crm/mail-in', { method: 'PUT', headers: J(ag), body: JSON.stringify({ enabled: false }) })
await fetch(B + '/api/admin/mail-in', { method: 'PUT', headers: J(admin), body: JSON.stringify({ enabled: false, mode: 'Mailgun', plans: all, inboundDomain: 'in.agency.test', localPart: 'enquiry', imapPort: 993, imapSsl: true, useAi: true, replyFromCrm: true }) })
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
