// Left menu shrink / open (owner, 25 Nov 2026: "left layout menu hide, I mean shrink and open"): with the left side menu, the button by the
// logo shrinks it to icons (names on hover, a dot for counts), the button at the top opens it again, the choice stays after a reload; the
// phone menu is always full. Run on a normally started API. Usage: node tests/e2e/sidemini.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const ag = await login('coastal@demo.m4t'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.removeItem('m4t.nav.mini') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
const asideW = () => p.evaluate(() => Math.round(document.querySelector('aside')?.getBoundingClientRect().width ?? 0))
for (const [who, tok, url] of [['agency', ag, '/app/sales'], ['admin', admin, '/admin']]) {
  await as(tok, url)
  check(`${who}: full menu at first`, (await asideW()) >= 250 && !!(await p.$('aside [data-side-menu=full]')), await asideW())
  await p.click('aside [data-side-toggle]'); await wait(500)
  const w = await asideW()
  check(`${who}: shrinks to icons only`, w <= 70 && !!(await p.$('aside [data-side-menu=mini]')) && await p.evaluate(() => !document.querySelector('aside input') && [...document.querySelectorAll('aside a[aria-label]')].length > 8), w)
  check(`${who}: page uses the space`, await p.evaluate(() => document.querySelector('main').getBoundingClientRect().left < 200))
  check(`${who}: the current page is still marked`, await p.evaluate((u) => !!document.querySelector(`aside a[aria-label][href="${u}"].bg-brand`), url))
  await p.screenshot({ path: `${out}/sidemini-${who}.png` })
  await p.click(`aside a[aria-label][href="${who === 'agency' ? '/app/marketplace' : '/admin/agents'}"]`); await wait(900)
  check(`${who}: an icon opens its page, menu stays small`, p.url().includes(who === 'agency' ? '/app/marketplace' : '/admin/agents') && (await asideW()) <= 70)
  await p.reload({ waitUntil: 'networkidle2' }); await wait(800)
  check(`${who}: stays small after a reload`, (await asideW()) <= 70)
  await p.click('aside [data-side-toggle]'); await wait(500)
  check(`${who}: opens again`, (await asideW()) >= 250 && !!(await p.$('aside input')))
}
await p.evaluate(() => localStorage.setItem('m4t.nav.mini', '1'))
await p.setViewport({ width: 390, height: 800, isMobile: true }); await p.goto(B + '/app', { waitUntil: 'networkidle2' }); await wait(800)
await p.click('[data-tour=menu]'); await wait(400)
check('phone: the menu opens full even when shrunk on the computer', !!(await p.$('.fixed aside [data-side-menu=full]')))
check('no page errors', errors.length === 0, errors)
await p.evaluate(() => localStorage.removeItem('m4t.nav.mini'))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
