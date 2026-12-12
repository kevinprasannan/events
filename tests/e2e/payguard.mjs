// Payments & payouts (tiles first, tabs with counts, settings last) and Email & alerts → Protection & mailboxes (28 Nov 2026): desktop + 390 px,
// no page errors. Usage: node tests/e2e/payguard.mjs <outDir> (normal API, Development)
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
await p.goto(B + '/admin/payments', { waitUntil: 'networkidle2' }); await wait(1200)
check('payments: 4 summary tiles on top', (await p.$$('[data-pay-tile]')).length === 4)
check('payments: settings not on the first tab', !(await p.evaluate(() => /How MP4 collects/.test(document.body.textContent))))
await p.screenshot({ path: `${out}/pay-top.png` })
await p.click('[data-pay-tile="attempts"]'); await wait(1000)
check("payments: Didn't go through tab with the note", !!(await p.$('[data-pay-attempt-note]')))
await p.screenshot({ path: `${out}/pay-attempts.png` })
await p.goto(B + '/admin/payments?tab=settings', { waitUntil: 'networkidle2' }); await wait(1200)
check('payments: Settings tab has the cards', !!(await p.$('[data-attempt-settings]')) && await p.evaluate(() => /How MP4 collects/.test(document.body.textContent)))
await p.goto(B + '/admin/email?tab=guard', { waitUntil: 'networkidle2' }); await wait(1500)
check('email: Protection & mailboxes tab', !!(await p.$('[data-mail-guard]')) && !!(await p.$('[data-guard-settings]')))
await p.screenshot({ path: `${out}/mail-guard.png`, fullPage: true })
await p.setViewport({ width: 390, height: 844, isMobile: true })
for (const u of ['/admin/payments', '/admin/payments?tab=attempts', '/admin/email?tab=guard']) {
  await p.goto(B + u, { waitUntil: 'networkidle2' }); await wait(1000)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`390 px: ${u} fits`, w <= 392, w)
}
await p.goto(B + '/admin/payments', { waitUntil: 'networkidle2' }); await wait(800)
await p.screenshot({ path: `${out}/pay-phone.png` })
check('no page errors', errs.length === 0, errs)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
