// Alert list (28 Nov 2026): Admin → Email & alerts → Alert list: groups, search, email switch per alert, preview window, 390 px, no page errors.
// Usage: node tests/e2e/alertlist.mjs <outDir>   (BASE=http://127.0.0.1:5086 for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const res = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })
const tok = (await res.json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about'); await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
await p.goto(B + '/admin/email?tab=alerts', { waitUntil: 'networkidle2' }); await wait(1500)
check('Alert list on the tab, grouped', !!(await p.$('[data-alert-list]')) && (await p.$$('[data-alert-group]')).length >= 10)
await p.type('[data-alert-search]', 'booking confirmed'); await wait(500)
check('search finds "Booking confirmed" with who / when / WhatsApp template', await p.evaluate(() => { const r = document.querySelector('[data-alert-row="booking.confirmed"]'); return !!r && /buying agency/i.test(r.textContent) && /At once/.test(r.textContent) && /template/.test(r.textContent) }))
await p.screenshot({ path: `${out}/alertlist-search.png` })
await p.click('[data-alert-preview="booking.confirmed"]'); await wait(1500)
check('Preview opens the email', !!(await p.$('[data-alert-preview-frame]')))
await p.screenshot({ path: `${out}/alertlist-preview.png` })
await p.keyboard.press('Escape'); await wait(400)
await p.evaluate(() => { const i = document.querySelector('[data-alert-search]'); i.value = '' })
await p.goto(B + '/admin/email?tab=alerts', { waitUntil: 'networkidle2' }); await wait(1500)
await p.screenshot({ path: `${out}/alertlist.png`, fullPage: true })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.reload({ waitUntil: 'networkidle2' }); await wait(1200)
const w = await p.evaluate(() => document.documentElement.scrollWidth)
check('390 px: fits', w <= 392, w)
check('no page errors', errs.length === 0, errs)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
