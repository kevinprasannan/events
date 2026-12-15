// The payment assistant (1 Dec 2026): default "Ask Sakha" with the guide character; admin edits its name, subtitle and picture
// (Admin → All settings → Assistant) and agencies, the support chat and the website bubble use it. Normal API. Usage: node tests/e2e/askvimal.mjs <outDir>
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) })).json()).token
const call = (method, path, tok, body) => fetch(B + '/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })
const agency = await login('starter@eventgaruda.com')
const admin = await login('admin@eventgaruda.com', 'Admin@1234')
const orig = await (await call('GET', '/admin/assistant-profile', admin)).json()
await call('PUT', '/admin/assistant-profile', admin, { name: 'Sakha', subtitle: 'Your EventGaruda assistant', image: '/guide/mascot.webp' })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
await p.evaluate((x) => localStorage.setItem('m4t.token', x), agency)
await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(1500)
check('button says "Ask Sakha" with the guide picture', await p.evaluate(() => document.querySelector('.pay-fab')?.textContent?.trim() === 'Ask Sakha' && !!document.querySelector('.pay-fab [data-assistant-avatar]')))
await p.click('.pay-fab'); await wait(2000)
const panel = await p.evaluate(() => document.querySelector('[role=dialog][aria-label="Ask Sakha"]')?.textContent ?? '')
check('panel titled Sakha with the subtitle', panel.includes('Sakha') && panel.includes('Your EventGaruda assistant') && panel.includes('payments, bookings, products and help'), panel.slice(0, 120))
check('greeting introduces Sakha', panel.includes("I'm Sakha"), panel.slice(0, 200))
await p.screenshot({ path: `${out}/askvimal.png` })

// admin renames it on the settings screen
await p.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
await p.goto(B + '/admin/assistant', { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: Assistant page with the name & picture editor', !!(await p.$('[data-admin-assistant-page]')) && !!(await p.$('[data-assistant-profile]')))
const inp = await p.$('[data-assistant-name-input]')
await inp.click({ clickCount: 3 }); await inp.type('Asha')
await p.click('[data-assistant-profile-save]'); await wait(1200)
await (await p.$('[data-assistant-profile]')).screenshot({ path: `${out}/askvimal-admin.png` })
check('saved', (await (await call('GET', '/payassist/profile', agency)).json()).name === 'Asha')
check('a bad name is refused', (await call('PUT', '/admin/assistant-profile', admin, { name: '<x>', subtitle: '', image: null })).status === 400)
check('an outside picture address is refused', (await call('PUT', '/admin/assistant-profile', admin, { name: 'Asha', subtitle: '', image: 'https://evil.example/x.png' })).status === 400)
check('agencies cannot change it', (await call('PUT', '/admin/assistant-profile', agency, { name: 'Hack', subtitle: '', image: null })).status === 403)

await p.evaluate((x) => localStorage.setItem('m4t.token', x), agency)
await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(1500)
check('agency now sees "Ask Asha"', await p.evaluate(() => document.querySelector('.pay-fab')?.textContent?.trim() === 'Ask Asha'))
await p.evaluate(() => localStorage.removeItem('m4t.token'))
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
const bubble = await p.evaluate(() => document.querySelector('[data-help-bubble]')?.textContent?.trim() ?? '(no bubble)')
check('website help bubble uses the same name and picture', bubble === 'Ask Asha' && !!(await p.$('[data-help-avatar]')), bubble)
await p.setViewport({ width: 390, height: 844, isMobile: true }); await wait(500)
check('fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
await call('PUT', '/admin/assistant-profile', admin, orig)
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
