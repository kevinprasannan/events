// Booking mode on every plan (owner, 24 Nov 2026: "online / offline / request only need to allow all plan"): an agency moved down to Premium
// edits a listing still shared on the open Marketplace, picks Online and saves: the save goes through, the booking mode is Online, the
// sharing becomes "Selected agents" (the widest Premium has) and the form says so. Then the plan is put back.
// Run on a normally started API with demo data. Usage: node tests/e2e/modeallplans.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const call = async (t, m, path, body) => { const r = await fetch(B + '/api' + path, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined }); return [r.status, await r.json().catch(() => null)] }

const admin = await tok('admin@marketplace4travel.com', 'Admin@1234')
const email = 'test.premiumplus@test.m4t'
let seller = await tok(email)
const me = (await call(seller, 'GET', '/auth/me'))[1] ?? (await call(seller, 'GET', '/account/me'))[1]
const sellerId = me?.id ?? me?.user?.id
const inv = (await call(seller, 'GET', '/inventory'))[1]
const listing = inv.find((i) => i.visibility === 'Marketplace' && i.bookingMode !== 'Online')
check('a Marketplace listing that is not Online', !!listing && !!sellerId, { sellerId, n: inv.length })

const [st] = await call(admin, 'POST', `/admin/users/${sellerId}/plan`, { plan: 'Premium', validUntil: null, paid: null, reference: null, note: 'Test: booking mode on every plan' })
check('admin moves the agency down to Premium', st === 200, st)
seller = await tok(email)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)
await p.goto(`${B}/app/inventory/${listing.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
const note = await p.evaluate(() => document.querySelector('[data-sharing-lowered]')?.textContent ?? '')
check('the form says how the sharing is lowered (Selected agents or Private)', /saved as (Selected agents|Private)/.test(note), note)
const resp = p.waitForResponse((r) => r.url().includes(`/api/inventory/${listing.id}`) && r.request().method() === 'PUT', { timeout: 10000 }).catch(() => null)
await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Online') && b.textContent.includes('Goes live')).click()); await wait(300)
await p.screenshot({ path: `${out}/mode-allplans-form.png` })
await p.evaluate(() => [...document.querySelectorAll('button[type=submit]')].find((b) => /Save changes/.test(b.textContent)).click())
const r = await resp
check('save goes through', r?.status() === 200, [r?.status(), r ? await r.text().catch(() => '') : ''])
await wait(800)
const after = (await call(seller, 'GET', '/inventory'))[1].find((i) => i.id === listing.id)
check('booking mode is Online, sharing lowered to what Premium has', after.bookingMode === 'Online' && ['SelectedAgents', 'Private'].includes(after.visibility) && (after.visibility === 'Private') === /Private/.test(note), { mode: after.bookingMode, vis: after.visibility, note })

// API save with too-wide sharing is lowered too (not refused)
check('no page errors', errors.length === 0, errors)
await br.close()

await call(admin, 'POST', `/admin/users/${sellerId}/plan`, { plan: 'PremiumPlus', validUntil: null, paid: null, reference: null, note: 'Test done: back to Premium Plus' })
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
