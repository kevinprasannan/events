// Ticket fees screens (EventGaruda phase 4): admin's "Who pays and where" card (who pays, website sales, monthly cap per plan) and the
// seller's Platform fees page. Run on a normally started API with sample data. Usage: node tests/e2e/ticketfees.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const seller = await login('test.premiumplusapi@test.m4t', 'Demo@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, admin)
  await p.goto(B + '/admin/platform-fees', { waitUntil: 'networkidle2' }); await wait(1000)
  const tabs = await p.$$eval('button, a', (els) => els.map((e) => e.textContent.trim()).filter((x) => /settings/i.test(x)))
  if (!(await p.$('[data-fee-models]'))) { for (const b of await p.$$('main button')) { if ((await b.evaluate((e) => e.textContent.trim())) === 'Settings') { await b.click(); break } } await wait(800) }
  check('admin: "Who pays and where" card with 3 choices and a cap per plan', !!(await p.$('[data-fee-models]')) && (await p.$$('[data-fee-payer]')).length === 3 && (await p.$$('[data-fee-cap]')).length === 5, tabs)
  await p.screenshot({ path: `${out}/fees-admin.png`, fullPage: true })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, seller)
  await p.goto(B + '/app/platform-fees', { waitUntil: 'networkidle2' }); await wait(1000)
  check('seller: the fee page explains website sales', !!(await p.$('[data-fee-extras]')))
  check('no page errors', errors.length === 0, errors)
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
