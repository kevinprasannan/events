// Accounts (owner, 25 Nov 2026: "small accounting software, all levels"): the agency's Accounts screen (Money → Accounts) with every
// report tab, a voucher, CSV / Tally / Zoho / QuickBooks export buttons, and MP4's own books for admin. Run on a normally started API with
// sample data. Usage: node tests/e2e/accounts.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500)
}
const tab = async (label) => { await p.evaluate((l) => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.trim() === l)?.click(), label); await wait(1500) }

await as(seller, '/app/accounts')
check('Money → Accounts in the menu', !!(await p.$('aside a[href="/app/accounts"]')))
check('overview: income, profit, to receive, cash & bank', !!(await p.$('[data-acct-overview]')) && /To receive/.test(await p.evaluate(() => document.body.textContent)))
await p.screenshot({ path: `${out}/acct-overview.png`, fullPage: true })
await tab('Day book'); check('day book lists entries', await p.evaluate(() => document.querySelectorAll('[data-acct-daybook] > div').length > 0))
await tab('Profit & loss'); check('profit & loss', !!(await p.$('[data-acct-pl]')))
await tab('Balance sheet'); check('balance sheet balances', await p.evaluate(() => document.querySelector('[data-acct-balanced]')?.getAttribute('data-acct-balanced') === 'true'))
await p.screenshot({ path: `${out}/acct-bs.png`, fullPage: true })
await tab('Trial balance'); check('trial balance balanced', await p.evaluate(() => document.querySelector('[data-acct-trial]')?.getAttribute('data-acct-trial') === 'balanced'))
await tab('Receivables'); check('receivables with ageing', !!(await p.$('[data-acct-ageing="receivables"]')) || /Nothing outstanding/.test(await p.evaluate(() => document.body.textContent)))
await tab('Tax'); check('tax summary', !!(await p.$('[data-acct-tax]')))
await tab('Ledgers & cash / bank'); check('ledger with account and party pickers', !!(await p.$('[data-acct-ledger]')))
await tab('New voucher')
check('voucher form + add account', !!(await p.$('[data-acct-voucher]')) && !!(await p.$('[data-acct-newaccount]')))
check('export buttons: Excel / CSV, Tally, Zoho Books, QuickBooks', (await p.$$('[data-acct-export-fmt]')).length === 4)
await as(seller, '/app/accounts?tab=settings')
check('agency Settings tab: book settings, automatic posting, opening balances', !!(await p.$('[data-acct-book-settings]')) && !!(await p.$('[data-acct-auto]')) && !!(await p.$('[data-acct-opening]')))
await p.screenshot({ path: `${out}/acct-settings.png`, fullPage: true })
await as(admin, '/admin/accounts?tab=settings')
check('admin Settings tab: per-agency access, exports, tax rules, MP4 book settings', !!(await p.$('[data-acct-agencies]')) && !!(await p.$('[data-acct-exports]')) && !!(await p.$('[data-acct-tax-rules]')) && !!(await p.$('[data-acct-book-settings]')))
await p.screenshot({ path: `${out}/acct-admin-settings.png`, fullPage: true })
await as(admin, '/admin/accounts')
check("admin: MP4's books with Settings tab", await p.evaluate(() => document.querySelector('[data-accounts]')?.getAttribute('data-accounts') === 'mp4' && [...document.querySelectorAll('[role=tab]')].some((t) => t.textContent.trim() === 'Settings')))
await as(seller, '/app/accounts', 390)
check('phone: fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
