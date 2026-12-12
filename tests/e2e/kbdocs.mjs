// Help documents (30 Nov 2026): Admin → Support help → Documents (PDF / Word) tab opens, upload form + list, 390 px.
// Normal API. Usage: node tests/e2e/kbdocs.mjs <outDir>
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
await p.goto(B + '/admin/knowledge', { waitUntil: 'networkidle2' }); await wait(1200)
for (const t of await p.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent ?? '')).includes('Documents')) { await t.click(); break }
await wait(1000)
check('Documents tab with the upload form', !!(await p.$('[data-kb-documents]')) && !!(await p.$('[data-kb-doc-file]')) && !!(await p.$('[data-kb-doc-upload]')))
await p.screenshot({ path: `${out}/kbdocs.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await wait(500)
check('fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
