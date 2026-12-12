// Agency onboarding (owner, 26 Nov 2026): sign-up "How did you come to know about us?", admin Agents → Manager + filters, Admin → Account
// managers (report + settings), the agency's "Your account manager" card, phone width. Normal API. Usage: node tests/e2e/onboarding.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, tok, body) => (await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined })).json()
const login = async (id, pw = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: id, password: pw })).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setRequestInterception(false)
p.on('dialog', (d) => d.accept())
const setSel = (sel, v) => p.evaluate((s, v) => { const e = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('change', { bubbles: true })) }, sel, v)
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { if (t) localStorage.setItem('m4t.token', t); else localStorage.removeItem('m4t.token'); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}

// ---- sign-up form ----
await as(null, '/become-an-agent')
check('sign-up: "How did you come to know about us?" drop-down', !!(await p.$('[data-heard-from] select')))
await setSel('[data-heard-from] select', 'Other'); await wait(200)
check('sign-up: "Other" opens a text box', (await p.$$('[data-heard-from] input')).length === 1)
await p.evaluate(() => document.querySelector('[data-heard-from]')?.scrollIntoView()); await p.screenshot({ path: `${out}/onb-signup.png` })

// ---- admin: Account managers page ----
await as(admin, '/admin/onboarding')
check('admin: Account managers page with both tables', !!(await p.$('[data-onboard-table="manager"]')) && !!(await p.$('[data-onboard-table="source"]')))
check('admin: menu item', !!(await p.$('aside a[href="/admin/onboarding"]')))
check('admin: settings card', !!(await p.$('[data-onboard-settings]')))
await p.screenshot({ path: `${out}/onb-admin.png`, fullPage: true })

// ---- admin: Agents → Manager ----
await as(admin, '/admin/agents')
check('Agents: manager / source column and filters', !!(await p.$('[data-agent-manager]')) && !!(await p.$('[data-filter-manager]')) && !!(await p.$('[data-filter-source]')))
const first = await p.$eval('[data-set-manager]', (e) => e.getAttribute('data-set-manager'))
await p.evaluate(() => document.querySelector('[data-set-manager]').click()); await wait(500)
check('Manager dialog opens', !!(await p.$('[data-manager-modal]')))
const adminId = (await api('GET', '/auth/me', admin)).id
await setSel('[data-manager-select]', String(adminId)); await wait(100)
await p.evaluate(() => [...document.querySelectorAll('[data-manager-modal] button')].find((b) => b.textContent.trim() === 'Save').click()); await wait(1200)
check('Manager saved: row shows the manager', await p.evaluate((id, aid) => document.querySelector(`[data-set-manager="${id}"]`)?.closest('tr')?.querySelector('[data-agent-manager]')?.getAttribute('data-agent-manager') === String(aid), first, adminId))
await setSel('[data-filter-manager]', 'me'); await wait(1200)
check('"My agencies" filter', await p.evaluate((aid) => { const r = [...document.querySelectorAll('[data-agent-manager]')]; return r.length > 0 && r.every((x) => x.getAttribute('data-agent-manager') === String(aid)) }, adminId))

// ---- the agency sees its manager ----
const agTok = await login('test.basic@test.m4t')
const ag = await api('GET', '/auth/me', agTok)
await api('PUT', `/admin/users/${ag.id}/manager`, admin, { managerId: adminId })
await as(agTok, '/app')
check('agency Dashboard: "Your account manager"', !!(await p.$('[data-account-manager]')))
await p.screenshot({ path: `${out}/onb-agency.png` })
await as(agTok, '/app/profile')
check('agency My Profile: account manager card', !!(await p.$('[data-account-manager]')))

// ---- phone ----
await as(admin, '/admin/onboarding', 390)
check('phone: Account managers page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 392), await p.evaluate(() => document.documentElement.scrollWidth))
await as(null, '/become-an-agent', 390)
check('phone: sign-up fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 392))

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
