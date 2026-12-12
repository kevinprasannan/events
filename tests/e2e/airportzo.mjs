// Airportzo, the second live airport-services supplier (owner, 27 Nov 2026): Search → Airport services with the flight details (flight number +
// the airport at the other end), Airportzo cards next to Airssist ones (labelled), the Airportzo booking window (date of birth, journey, flight
// e-ticket upload, cancellation policy), the admin section "MP4's Airportzo account" and the AIRPORTZO type card, and 390 px phones.
// Uses the SIMULATED Airportzo only: start the API with Airportzo__Simulated=true Airssist__Simulated=true. Switches things on for the test and
// off again. Usage: node tests/e2e/airportzo.mjs [outDir]      (BASE=http://127.0.0.1:5106 for another copy)
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'
import path from 'node:path'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), buyer = await login('test.basic@test.m4t')
const req = (m, url, tok, body) => fetch(B + '/api' + url, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })
const PASS = 'e2e-azo-secret-pass'
const r1 = await req('PUT', '/admin/airportzo/mp4', admin, { enabled: true, environment: 'Test', marginPercent: 10, marginFixed: 0, username: 'e2e-user', password: PASS })
const m1 = await r1.json()
check("admin switches on MP4's Airportzo account (simulated)", r1.ok && m1.simulated && m1.status === 'Live', m1)
await req('PUT', '/admin/airport/mp4', admin, { enabled: true, environment: 'Test', marginPercent: 10, marginFixed: 0, key: 'e2e-azo-airssist' })
const pdf = path.join(out, 'azo-eticket.pdf')
fs.writeFileSync(pdf, '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1200)
}
const searchDel = async () => {
  const input = await p.$('[data-airport-search] input')
  await input.click(); await input.type('DEL'); await wait(500); await p.keyboard.press('Escape')
  const [fno, other] = await p.$$('[data-airport-flight-search] input')
  await fno.type('6E 368'); await other.type('BOM')
  await p.evaluate(() => [...document.querySelectorAll('[data-airport-search] button[type=submit]')][0]?.click())
  await p.waitForSelector('[data-airport-results]', { timeout: 30000 }).catch(() => null); await wait(800)
}
const openAzo = async () => { await p.evaluate(() => [...document.querySelectorAll('[data-airport-supplier="Airportzo"] button')].find((b) => b.textContent.trim() === 'Book')?.click()); await wait(1500) }

await as(buyer, '/app/search?cat=AirportService')
check('search form: flight number and "flying from" fields (for Airportzo)', !!(await p.$('[data-airport-flight-search]')) && await p.evaluate(() => /Flying from/.test(document.querySelector('[data-airport-flight-search]').textContent)))
await searchDel()
const azo = await p.$$('[data-airport-supplier="Airportzo"]'), air = await p.$$('[data-airport-supplier="Airssist"]')
check('results: Airportzo cards next to Airssist cards, each labelled with the supplier', azo.length >= 4 && air.length >= 3
  && await p.evaluate(() => /Airportzo/.test(document.querySelector('[data-airport-supplier="Airportzo"]').textContent)), { azo: azo.length, air: air.length })
check('Airportzo card shows the cancellation policy', await p.evaluate(() => !!document.querySelector('[data-airport-supplier="Airportzo"] [data-airport-policy]')))
await p.screenshot({ path: `${out}/airportzo-search.png`, fullPage: true })
await openAzo()
check('booking window: date of birth, journey prefilled (BOM → DEL), e-ticket upload, policy, total', !!(await p.$('[data-airportzo-book]')) && !!(await p.$('[data-azo-dob]'))
  && await p.evaluate(() => { const l = document.querySelector('[data-airportzo-leg="0"]'); return !!l && [...l.querySelectorAll('input')].some((i) => i.value === 'BOM') })
  && !!(await p.$('[data-airportzo-eticket]')) && !!(await p.$('[data-airportzo-policy]')) && !!(await p.$('[data-airportzo-total]')))
check('Book stays off until the e-ticket is uploaded', await p.evaluate(() => [...document.querySelectorAll('[data-airportzo-book] button[type=submit]')][0]?.disabled === true))
const file = await p.$('[data-airportzo-eticket] input[type=file]')
await file.uploadFile(pdf)
await p.waitForSelector('[data-airportzo-eticket-ok]', { timeout: 15000 }).catch(() => null)
check('e-ticket uploads (file name shown, Book enabled)', !!(await p.$('[data-airportzo-eticket-ok]')) && await p.evaluate(() => [...document.querySelectorAll('[data-airportzo-book] button[type=submit]')][0]?.disabled === false))
await p.screenshot({ path: `${out}/airportzo-book.png`, fullPage: true })

await as(admin, '/admin/supplier-apis?tab=airportzo')
await wait(800)
check("admin: \"MP4's Airportzo account\" section (Live, password never shown)", !!(await p.$('[data-airportzo-admin]'))
  && await p.evaluate((pw) => /Live/.test(document.querySelector('[data-airportzo-admin]').textContent) && !document.body.innerHTML.includes(pw), PASS))
check('admin: Airportzo type card says the address is not yet confirmed as test or live', await p.evaluate(() => /Airportzo airport services/.test(document.body.textContent) && /confirm with Airportzo/i.test(document.querySelector('[data-airportzo-type]')?.textContent ?? '')))
await p.screenshot({ path: `${out}/airportzo-admin.png`, fullPage: true })

await as(buyer, '/app/search?cat=AirportService', 390)
await searchDel()
const w1 = await p.evaluate(() => document.documentElement.scrollWidth)
await openAzo()
const w2 = await p.evaluate(() => document.documentElement.scrollWidth)
check('phone 390 px: search, results and the booking window fit', w1 <= 392 && w2 <= 392, { w1, w2 })
await p.screenshot({ path: `${out}/airportzo-phone.png`, fullPage: true })

await req('PUT', '/admin/airportzo/mp4', admin, { enabled: false, environment: 'Test', marginPercent: 10, marginFixed: 0 })
await req('PUT', '/admin/airport/mp4', admin, { enabled: false, environment: 'Test', marginPercent: 10, marginFixed: 0 })
fs.rmSync(pdf, { force: true })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
