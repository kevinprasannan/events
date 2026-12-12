// Zoom in / zoom out (30 Nov 2026): Accounts drill-down (profit & loss line → ledger → voucher → the booking; Back / "Zoom out" one level up)
// and the header A− / A+ screen zoom. Normal API with sample data. Usage: node tests/e2e/acctzoom.mjs <outDir>
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.removeItem('m4t.appearance') }, tok)
await p.goto(B + '/app/accounts?tab=pl', { waitUntil: 'networkidle2' }); await wait(2000)
await p.screenshot({ path: `${out}/acctzoom-pl.png` })
const row = await p.$('[data-acct-pl] [data-acct-zoom-row="4000"]') ?? await p.$('[data-acct-pl] [data-acct-zoom-row]')
check('profit & loss lines can be clicked', !!row)
if (row) { await row.click(); await wait(1500) }
check('zoom in: the account\'s ledger with a breadcrumb', /tab=ledger/.test(p.url()) && !!(await p.$('[data-acct-zoom]')) && !!(await p.$('[data-acct-ledger]')), p.url())
const lrow = await p.$('[data-acct-ledger-row]')
check('ledger has lines', !!lrow)
if (lrow) { await lrow.click(); await wait(1500) }
check('zoom in: the voucher with its lines', !!(await p.$('[data-acct-entry]')) && (await p.$$('[data-acct-entry-account]')).length >= 2)
check('…and where it came from, with a link', await p.evaluate(() => !!document.querySelector('[data-acct-entry-source]')?.textContent?.trim()) && !!(await p.$('[data-acct-entry-link]')))
await p.screenshot({ path: `${out}/acctzoom-voucher.png` })
await p.goBack(); await wait(1000)
check('Back closes the voucher (zoom out one level)', !(await p.$('[data-acct-entry]')) && /tab=ledger/.test(p.url()), p.url())
await p.click('[data-acct-zoom-out]'); await wait(1200)
check('"Zoom out" goes back to profit & loss', /tab=pl/.test(p.url()) && !!(await p.$('[data-acct-pl]')), p.url())
await p.goto(B + '/app/accounts?tab=receivables', { waitUntil: 'networkidle2' }); await wait(1200)
const party = await p.$('[data-acct-party-row]')
if (party) { await party.click(); await wait(1200); check('receivables: a party opens its ledger', /party=/.test(p.url()) && /account=1100/.test(p.url()), p.url()) }
else console.log('SKIP receivables party (nothing outstanding)')
// screen zoom
const size = () => p.evaluate(() => document.documentElement.dataset.size)
check('header zoom control', !!(await p.$('[data-zoom-control]')))
const before = await size()
await p.click('[data-zoom-in]'); await wait(300)
check('A+ makes the text bigger', await size() === 'large', [before, await size()])
await p.keyboard.down('Control'); await p.keyboard.press('Minus'); await p.keyboard.up('Control'); await wait(300)
check('Ctrl − zooms out', await size() === 'normal', await size())
await p.click('[data-zoom-out]'); await wait(300)
check('A− makes the text smaller', await size() === 'small', await size())
await p.reload({ waitUntil: 'networkidle2' }); await wait(800)
check('remembered after reload', await size() === 'small')
await p.evaluate(() => localStorage.removeItem('m4t.appearance'))
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.goto(B + '/app/accounts?tab=pl', { waitUntil: 'networkidle2' }); await wait(800)
check('Accounts fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth) <= 392)
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
