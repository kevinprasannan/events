// One Settings gear at the top right for agencies and admin (owner, 25 Nov 2026: Appearance hidden under Account for agencies, under
// "System" in admin's top bar, "not feel good"). Top-bar layout: the gear opens Appearance + the other settings; admin's top bar has no
// System menu any more; the side menu has a Settings section. Run on a normally started API. Usage: node tests/e2e/settingsmenu.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
for (const [who, pw, home, want] of [['coastal@demo.m4t', 'Demo@1234', '/app', ['All settings', 'Appearance', 'My Profile']], ['admin@marketplace4travel.com', 'Admin@1234', '/admin', ['All settings', 'Appearance', 'Admin Team']]]) {
  const tok = await login(who, pw)
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + home, { waitUntil: 'networkidle2' }); await wait(800)
  const bar = await p.evaluate(() => [...document.querySelectorAll('header [data-tour-section]')].map((b) => b.getAttribute('data-tour-section')))
  check(`${who}: top bar has a Settings gear, no System menu`, bar.includes('Settings') && !bar.includes('System'), bar)
  await p.click('header [data-tour-section="Settings"]'); await wait(400)
  const items = await p.evaluate(() => [...document.querySelectorAll('[data-settings-menu] a')].map((a) => a.textContent.trim()))
  check(`${who}: the gear opens ${want.join(', ')}`, want.every((w) => items.includes(w)), items)
  await p.screenshot({ path: `${out}/settings-${home.slice(1)}.png` })
  // a real mouse press + click (a click in code skips the press, which is what closed the menu before the link opened)
  const at = await p.evaluate(() => { const a = [...document.querySelectorAll('[data-settings-menu] a')].find((x) => x.textContent.trim() === 'Appearance'); const b = a?.getBoundingClientRect(); return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null })
  if (at) { await p.mouse.move(at.x, at.y, { steps: 5 }); await p.mouse.click(at.x, at.y) }
  await wait(1000)
  check(`${who}: Appearance opens from it`, /appearance$/.test(await p.evaluate(() => location.pathname)))
  await p.evaluate(() => localStorage.setItem('m4t.menuLayout', 'side'))
  await p.goto(B + home, { waitUntil: 'networkidle2' }); await wait(800)
  check(`${who}: side menu has a Settings section with Appearance`, await p.evaluate(() => { const s = document.querySelector('aside [data-tour-section="Settings"]'); return !!s && !!document.querySelector('aside a[href$="/appearance"]') }))
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
