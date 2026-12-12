// Support answers from MP4's help (30 Nov 2026): the website help bubble (ask, answer with sources, 👍), Admin → Support help (try box, articles,
// add an FAQ, questions), the "Draft from our help" button on a ticket; 390 px. API with Ai__Simulated=true and sample data.
// Usage: node tests/e2e/kb.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message)); autoAccept(p)
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1200)
check('website: help bubble', !!(await p.$('[data-help-bubble]')))
await p.click('[data-help-bubble]'); await wait(400)
await p.type('[data-help-input]', 'How do I join as a travel agent?'); await p.click('[data-help-send]'); await wait(3500)
check('visitor gets an answer from the help', !!(await p.$('[data-help-answer]')), await p.$eval('[data-help-panel]', (x) => x.textContent.slice(0, 200)).catch(() => null))
await p.screenshot({ path: `${out}/kb-bubble.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await wait(600)
check('bubble fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, admin)
await p.goto(B + '/admin/knowledge', { waitUntil: 'networkidle2' }); await wait(1500)
check('admin: Support help page with articles', Number(await p.$eval('[data-kb-articles]', (x) => x.textContent)) > 50)
await p.type('[data-kb-try]', 'How do I announce a better deal to my agents?'); await p.click('[data-kb-try-ask]'); await wait(3000)
check('admin: try a question', !!(await p.$('[data-kb-try-answer]')))
await p.screenshot({ path: `${out}/kb-admin.png`, fullPage: true })
await p.goto(B + '/admin/support', { waitUntil: 'networkidle2' }); await wait(1200)
const replyBtn = await p.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reply'))
if (replyBtn.asElement()) {
  await replyBtn.asElement().click(); await wait(600)
  check('ticket reply: Draft from our help button', !!(await p.$('[data-kb-draft]')))
} else console.log('     (no ticket to reply to: skipped)')
await p.goto(B + '/admin/settings', { waitUntil: 'networkidle2' }); await wait(800)
check('All settings card', !!(await p.$('a[href="/admin/knowledge"]')))
await p.setViewport({ width: 390, height: 844, isMobile: true })
await p.goto(B + '/admin/knowledge', { waitUntil: 'networkidle2' }); await wait(1200)
check('admin page fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
