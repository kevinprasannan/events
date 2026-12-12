// Alert email templates (28 Nov 2026): Alert list → Edit opens the editor; typing the subject / badge / colour updates the live preview;
// a placeholder button inserts at the cursor; Save marks the row "Own template"; Back to normal clears it. 390 px, no page errors.
// Usage: node tests/e2e/alerttemplate.mjs <outDir>   (BASE=http://127.0.0.1:5086 for another copy)
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const res = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })
const tok = (await res.json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await autoAccept(p)
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about'); await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
await p.goto(B + '/admin/email?tab=alerts', { waitUntil: 'networkidle2' }); await wait(1500)
await p.type('[data-alert-search]', 'low stock'); await wait(500)
await p.click('[data-alert-edit="stock.low"]'); await wait(1500)
check('Edit opens the template editor with a preview', !!(await p.$('[data-tpl-editor]')) && !!(await p.$('[data-tpl-preview]')))
await p.type('[data-tpl-field="subject"]', 'Low stock: ')
await p.click('[data-tpl-var="{title}"]'); await wait(200)
await p.type('[data-tpl-field="badge"]', 'Stock alert')
await p.click('[data-tpl-tone="bad"]')
await p.type('[data-tpl-field="intro"]', 'Hello from {agency}.')
await wait(1800)
check('placeholder inserted at the cursor', await p.$eval('[data-tpl-field="subject"]', (e) => e.value) === 'Low stock: {title}')
check('preview follows: subject and badge', await p.evaluate(() => /Low stock:/.test(document.querySelector('[data-tpl-subject]')?.textContent ?? '') && /Stock alert/.test(document.querySelector('[data-tpl-preview]')?.getAttribute('srcdoc') ?? '')))
await p.screenshot({ path: `${out}/alerttemplate.png` })
await p.click('[data-tpl-mode="whole"]'); await wait(400)
check('"Write the whole email" shows the body box and the {message} warning', !!(await p.$('[data-tpl-field="body"]')) && !!(await p.$('[data-tpl-warn]')))
await p.click('[data-tpl-mode="around"]'); await wait(300)
await p.click('[data-tpl-save]'); await wait(1500)
check('saved: the row shows "Own template"', await p.evaluate(() => /Own template/.test(document.querySelector('[data-alert-row="stock.low"]')?.textContent ?? '')))
await p.click('[data-alert-edit="stock.low"]'); await wait(1200)
check('reopened with the saved text', await p.$eval('[data-tpl-field="badge"]', (e) => e.value) === 'Stock alert')
await p.click('[data-tpl-reset]'); await wait(1800)
check('Back to normal: the mark is gone', await p.evaluate(() => !/Own template/.test(document.querySelector('[data-alert-row="stock.low"]')?.textContent ?? '')))
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.reload({ waitUntil: 'networkidle2' }); await wait(1000)
await p.type('[data-alert-search]', 'low stock'); await wait(400)
await p.click('[data-alert-edit="stock.low"]'); await wait(1200)
const w = await p.evaluate(() => document.documentElement.scrollWidth)
check('390 px: the editor fits', w <= 392, w)
await p.screenshot({ path: `${out}/alerttemplate-phone.png` })
check('no page errors', errs.length === 0, errs)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
