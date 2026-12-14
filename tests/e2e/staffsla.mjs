// Staff SLA (owner, 26 Nov 2026) in the browser: /app/staff-sla tabs (Overview, Open work, Settings), the hand-over window (reason required),
// settings saved by the owner, a Staff login sees only their own row and can't edit settings, Read-only gets no hand-over buttons,
// the All settings card, the Productivity link + staff-level card, the admin's read-only view, 390 px phones, no page errors.
// Run on a normally started API with sample data (test servers add the staff logins and the Staff SLA sample).
// Usage: BASE=http://127.0.0.1:5082 node tests/e2e/staffsla.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || process.env.M4T_BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login1 = async (i, p) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
// The login limiter allows a few logins a minute: wait and try again.
const login = async (i, p = 'Demo@1234') => { for (let k = 0; k < 8; k++) { const t = await login1(i, p); if (t) return t; await new Promise((r) => setTimeout(r, 10000)) } }
const api = async (t, path, opts = {}) => (await fetch(B + '/api' + path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t } })).json()
let ravi
for (let i = 0; i < 60 && !ravi; i++) { ravi = await login1('ravi@eventgaruda.com', 'Demo@1234'); if (!ravi) await wait(5000) }
const owner = await login('networkapi@eventgaruda.com')
const neha = await login('neha@eventgaruda.com')
const admin = await login('admin@eventgaruda.com', 'Admin@1234')

// Make sure it is on (the sample data switches it on; an earlier run may have changed it).
const cur = await api(owner, '/staff-sla/settings')
await api(owner, '/staff-sla/settings', { method: 'PUT', body: JSON.stringify({ ...cur.settings, enabled: true, remindBeforeMins: 30 }) })
// A lead for Ravi so there is work he can hand over.
const people = await api(owner, '/crm/people')
const raviId = people.people.find((x) => x.name.startsWith('Ravi')).staffId
const tag = String(Date.now()).slice(-6)
await api(owner, '/crm/leads', { method: 'POST', body: JSON.stringify({ title: `E2E SLA ${tag}`, contactName: 'E2E', contactPhone: '+91 98451 ' + tag.slice(0, 5), currency: 'INR', priority: 2, tags: [], source: 'Phone', assignedStaffId: raviId }) })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const tab = (name) => p.evaluate((n) => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.trim().startsWith(n))?.click(), name)
const count = (sel) => p.evaluate((s) => document.querySelectorAll(s).length, sel)

// ---------------- Owner ----------------
await as(owner)
await p.goto(`${B}/app/staff-sla`, { waitUntil: 'networkidle2' }); await wait(1500)
check('page opens on Overview with the totals', await count('[data-sla-stats]') === 1 && await count('[role=tab]') === 3)
check('per-person table lists the owner and staff', await count('[data-sla-person]') >= 2, await count('[data-sla-person]'))
await p.screenshot({ path: `${out}/staffsla-overview.png` })
await p.evaluate(() => document.querySelector('[data-sla-person]')?.click()); await wait(1200)
check('clicking a person shows their items', await count('[data-sla-items]') === 1)
await tab('Open work'); await wait(1200)
check('Open work lists items with time left / late by', await count('[data-sla-item]') >= 1, await count('[data-sla-item]'))
check('the owner gets a Hand over button on every item', await count('[data-sla-handover-btn]') === await count('[data-sla-item]'))
const key = await p.evaluate((t) => [...document.querySelectorAll('[data-sla-item]')].find((x) => x.textContent.includes(t))?.getAttribute('data-sla-item'), `E2E SLA ${tag}`)
check('the new lead is open work for Ravi', !!key, key)
await p.evaluate((k) => document.querySelector(`[data-sla-handover-btn="${k}"]`).click(), key); await wait(600)
check('the hand-over window opens', await count('[data-sla-handover]') === 1)
check('"Hand over" is disabled until a reason is typed', await p.evaluate(() => document.querySelector('[data-sla-handover-go]').disabled))
check('the window says the deadline does not reset', await p.evaluate(() => document.querySelector('[data-sla-handover]').textContent.includes("doesn't reset")))
await p.type('[data-sla-reason]', 'Ravi is at the airport desk today')
await p.screenshot({ path: `${out}/staffsla-handover.png` })
await p.click('[data-sla-handover-go]'); await wait(1800)
check('after the hand-over the item says "Handed over from Ravi"', await p.evaluate((k) => document.querySelector(`[data-sla-item="${k}"] [data-sla-handed]`)?.textContent.includes('Ravi'), key))
await tab('Settings'); await wait(1000)
check('Settings tab: the form is editable for the owner', await count('[data-sla-settings]') === 1 && !(await p.evaluate(() => document.querySelector('[data-sla-limit=remindBeforeMins]').disabled)))
await p.click('[data-sla-limit=remindBeforeMins]', { clickCount: 3 }); await p.type('[data-sla-limit=remindBeforeMins]', '45')
await p.click('[data-sla-save]'); await wait(1500)
check('settings saved (reminder 45 min)', (await api(owner, '/staff-sla/settings')).settings.remindBeforeMins === 45)
await api(owner, '/staff-sla/settings', { method: 'PUT', body: JSON.stringify({ ...(await api(owner, '/staff-sla/settings')).settings, remindBeforeMins: 30 }) })
await p.screenshot({ path: `${out}/staffsla-settings.png` })

await p.goto(`${B}/app/settings`, { waitUntil: 'networkidle2' }); await wait(1000)
check('All settings has a "Staff SLA" card', await count('[data-hub-item="Staff SLA"]') === 1)
await p.goto(`${B}/app/productivity`, { waitUntil: 'networkidle2' }); await wait(1200)
check('Productivity links to Staff SLA', await count('[data-prod-sla-link] a') === 1)
await tab('Staff'); await wait(1500)
check('Productivity (staff level) shows the Staff SLA card', await count('[data-prod-sla]') === 1 && await count('[data-prod-sla] [data-sla-people]') === 1)

// ---------------- Staff login ----------------
await as(ravi)
await p.goto(`${B}/app/staff-sla`, { waitUntil: 'networkidle2' }); await wait(1500)
check('Staff login: only his own row', await count('[data-sla-person]') === 1)
await tab('Settings'); await wait(800)
check('Staff login: settings are read only', await p.evaluate(() => document.querySelector('[data-sla-limit=remindBeforeMins]').disabled) && await count('[data-sla-save]') === 0)
await tab('Open work'); await wait(1000)
const mine = await p.evaluate(() => [...document.querySelectorAll('[data-sla-item]')].map((x) => ({ k: x.getAttribute('data-sla-item'), btn: !!x.querySelector('[data-sla-handover-btn]'), who: x.textContent })))
check('Staff login: hand-over only on his own items', mine.every((x) => !x.btn || x.who.includes('with Ravi')), mine.slice(0, 5))

// ---------------- Read-only ----------------
await as(neha)
await p.goto(`${B}/app/staff-sla?tab=open`, { waitUntil: 'networkidle2' }); await wait(1500)
check('Read-only: no hand-over buttons', await count('[data-sla-handover-btn]') === 0)

// ---------------- Phone ----------------
await as(owner)
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
for (const t of ['overview', 'open', 'settings']) {
  await p.goto(`${B}/app/staff-sla?tab=${t}`, { waitUntil: 'networkidle2' }); await wait(1000)
  check(`phone: ${t} fits 390 px`, await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
}
await p.screenshot({ path: `${out}/staffsla-phone.png` })

// ---------------- Admin, read only ----------------
await p.setViewport({ width: 1366, height: 900 })
await as(admin)
await p.goto(`${B}/admin/productivity`, { waitUntil: 'networkidle2' }); await wait(1500)
await tab('Agency staff'); await wait(2500)
check('Admin → User productivity (agency staff) shows Staff SLA per agency', await count('[data-admin-sla]') === 1 && await count('[data-admin-sla-agency]') === 1)
check('admin view has no hand-over buttons', await count('[data-admin-sla] [data-sla-handover-btn]') === 0)
await p.screenshot({ path: `${out}/staffsla-admin.png` })

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
