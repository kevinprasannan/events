// AI Travel Planner (owner, 27 Nov 2026): agent page (new trip → workspace, map, drag to reorder, assistant diff → apply), public page
// (plan + save with name and mobile), agency website page (plan + send to the agency), print page, admin settings page, 390 px, no page errors.
// Needs an API with Ai__Simulated=true and Planner__GoogleSimulated=true (no real Google / AI) and sample data.
// Usage: node tests/e2e/planner.mjs [outDir]   (BASE=http://127.0.0.1:5107 for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, tok, body) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); return [r.status, t ? JSON.parse(t) : null] }
const login = async (id, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: id, password: pw }))[1].token
const seller = await login('test.premiumplusapi@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
// generous limits for this run
const s0 = (await call('GET', '/admin/planner/settings', admin))[1]
await call('PUT', '/admin/planner/settings', admin, { ...s0, agencyDaily: 500, publicIpDaily: 500, siteIpDaily: 500, platformDaily: 100000, public: true, sites: true, agents: true, enabled: true, pricing: 'free' })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const go = async (url, w = 1366, tok) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  if (tok !== undefined) {
    await p.goto(B + '/about', { waitUntil: 'networkidle2' })
    await p.evaluate((t) => { if (t) localStorage.setItem('m4t.token', t); else localStorage.removeItem('m4t.token'); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  }
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
const wide = () => p.evaluate(() => document.documentElement.scrollWidth)
const create = async (text) => {
  await p.waitForSelector('[data-planner-text]')
  await p.type('[data-planner-text]', text)
  await Promise.all([p.waitForSelector('[data-planner-trip]', { timeout: 60000 }), p.click('[data-planner-create]')])
  await wait(1500)
}
const stops = (day) => p.$$eval(`[data-planner-day="${day}"] [data-planner-stop]`, (els) => els.map((e) => e.getAttribute('data-planner-stop')))

// ---- agent ----
await go('/app/planner', 1366, seller)
check('agent: AI Trip Planner page with the new-trip form and the sample trips', !!(await p.$('[data-planner-new]')) && (await p.$$('[data-planner-card]')).length >= 2)
check('agent: in the menu', await p.evaluate(() => [...document.querySelectorAll('a[href="/app/planner"]')].length > 0))
await create('Plan a 5-day family trip from Chennai to Kerala. Budget ₹35,000. Include waterfalls, sightseeing and affordable hotels.')
check('agent: the trip opens with 5 days', (await p.$$('[data-planner-day]')).length === 5, p.url())
await wait(1500)
check('agent: the map shows (OpenStreetMap / Google)', await p.evaluate(() => !!document.querySelector('[data-planner-map] .leaflet-container, [data-planner-map] .gm-style')))
await p.screenshot({ path: `${out}/planner-agent.png`, fullPage: true })
// drag the last stop of day 2 to the top
const before = await stops(2)
await p.evaluate((src, dst) => {
  const dt = new DataTransfer()
  const a = document.querySelector(`[data-planner-stop="${src}"]`), b = document.querySelector(`[data-planner-stop="${dst}"]`)
  a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
  b.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
  b.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  a.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }))
}, before[before.length - 1], before[0])
await wait(2500)
const after = await stops(2)
check('agent: drag a stop to reorder the day', after[0] === before[before.length - 1] && after.length === before.length, { before, after })
// assistant: proposal as a diff, then apply
const count = (await p.$$('[data-planner-stop]')).length
await p.evaluate(() => [...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Assistant')?.click()); await wait(500)
await p.evaluate(() => [...document.querySelectorAll('[data-planner-example]')].find((b) => /waterfall/.test(b.textContent))?.click())
await p.waitForSelector('[data-planner-diff]', { timeout: 30000 }).catch(() => null)
check('agent: the assistant shows the proposed changes first (diff)', !!(await p.$('[data-planner-change="added"]')))
await p.screenshot({ path: `${out}/planner-diff.png` })
await p.click('[data-planner-apply]'); await wait(2000)
await p.evaluate(() => [...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Itinerary')?.click()); await wait(500)
check('agent: Apply → one more stop, dialog closed', (await p.$$('[data-planner-stop]')).length === count + 1 && !(await p.$('[data-planner-diff]')))
// matching listings + budget tab
await p.click('[data-planner-matches="2"]'); await wait(1500)
check('agent: matching listings panel opens', !!(await p.$('[data-planner-matches-panel="2"]')))
await p.evaluate(() => [...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Budget')?.click()); await wait(500)
check('agent: budget estimate tab', !!(await p.$('[data-planner-budget]')))
const key = await p.$eval('[data-planner-trip]', (e) => e.getAttribute('data-planner-trip'))
// phone
await go(`/app/planner/${key}`, 390)
check('phone (390 px): no sideways scroll on the trip', (await wide()) <= 390, await wide())
await p.click('[data-planner-map-toggle]'); await wait(1200)
check('phone: Show map toggles the map', await p.evaluate(() => !!document.querySelector('[data-planner-map] .leaflet-container, [data-planner-map] .gm-style')))
check('phone: still no sideways scroll with the map', (await wide()) <= 390, await wide())
await p.screenshot({ path: `${out}/planner-phone.png`, fullPage: true })
await go('/app/planner', 390)
check('phone: planner list fits 390 px', (await wide()) <= 390, await wide())

// ---- print ----
await go(`/planner/print/${key}`, 1366)
check('print page: days and budget, Print / Save PDF button', !!(await p.$('[data-planner-print-page]')) && !!(await p.$('[data-planner-print-btn]')) && await p.evaluate(() => /Budget estimate/.test(document.body.textContent)))

// ---- public website ----
await go('/planner', 1366, '')
check('public: /planner with the banner and the form', !!(await p.$('[data-planner-new]')) && await p.evaluate(() => /Plan your trip in plain words/.test(document.body.textContent)))
await create('Plan a 4-day trip from Delhi to Rajasthan with forts and food, 2 adults')
check('public: the trip opens (draft, save buttons)', !!(await p.$('[data-planner-save]')) && !!(await p.$('[data-planner-send]')))
await p.click('[data-planner-save]'); await wait(500)
await p.type('.fixed input:not([type="email"]):not([type="tel"])', 'Asha Traveller').catch(() => null)
const inputs = await p.$$('[role="dialog"] input')
if (inputs.length >= 2) { await inputs[0].click({ clickCount: 3 }); await inputs[0].type('Asha Traveller'); await inputs[1].type('9876543210') }
await p.click('[data-planner-save-submit]'); await wait(1500)
check('public: saved with name and mobile', await p.evaluate(() => /Saved\./.test(document.body.textContent)) && !(await p.$('[data-planner-save]')))
await go('/planner', 390)
check('public: 390 px, remembered trip shown', (await wide()) <= 390 && await p.evaluate(() => /Your trips on this device/.test(document.body.textContent)), await wide())

// ---- agency website ----
await go('/p/wanderlust/planner', 1366, '')
check('agency website: "Plan a trip" in the header and the form', await p.evaluate(() => [...document.querySelectorAll('header a')].some((a) => /Plan a trip/.test(a.textContent))) && !!(await p.$('[data-planner-new]')))
await create('3-day trip from Chennai to Pondicherry, 2 adults, beaches')
check('agency website: the trip opens with "Save & send to the agency"', !!(await p.$('[data-planner-send]')))
await p.setViewport({ width: 390, height: 900, isMobile: true }); await wait(800)
check('agency website trip: 390 px', (await wide()) <= 390, await wide())

// ---- admin ----
await go('/admin/planner', 1366, admin)
check('admin: AI Travel Planner settings page', !!(await p.$('[data-planner-admin-save]')) && !!(await p.$('[data-planner-setting="pricing"]')))
await go('/admin/settings', 1366)
check('admin: All settings has the AI Travel Planner card', await p.evaluate(() => [...document.querySelectorAll('a[href="/admin/planner"]')].length > 0))

check('no page errors', errors.length === 0, errors)
await call('PUT', '/admin/planner/settings', admin, s0)
await br.close()
console.log('\nFAILURES: ' + (fails.length ? fails.join(', ') : 'none'))
process.exit(fails.length ? 1 : 0)
