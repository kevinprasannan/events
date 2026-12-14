// A seller's join link (owner, 25 Nov 2026): the card on Handshakes (link, Copy, WhatsApp, settings), the public /join/CODE page (sign up / I
// have an account), the sign-up banner, and an agent with an account connecting from the portal. Run on a normally started API with demo data.
// Usage: node tests/e2e/joinlink.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: 'Demo@1234' }) })).json()).token
const seller = await login('himalaya@eventgaruda.com')
const buyer = await login('globe@eventgaruda.com')
const code = (await (await fetch(B + '/api/join/mine', { headers: { Authorization: 'Bearer ' + seller } })).json()).code

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
for (const [w, h] of [[1366, 900], [390, 844]]) {
  await p.setViewport({ width: w, height: h, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)
  await p.goto(`${B}/app/network`, { waitUntil: 'networkidle2' }); await wait(800)
  const card = await p.evaluate(() => ({ link: document.querySelector('[data-join-link]')?.textContent, wide: document.documentElement.scrollWidth }))
  check(`${w}px: Handshakes shows the join link`, card.link?.endsWith('/join/' + code) && card.wide <= w, card)
  if (w > 500) {
    await p.click('[data-join-settings]'); await wait(400)
    check('settings open (approve, customer type, terms)', await p.evaluate(() => /I approve each agent first/.test(document.body.innerText)))
    await p.screenshot({ path: `${out}/join-settings.png` })
    await p.keyboard.press('Escape')
  }
  // logged out: the public page
  await p.evaluate(() => localStorage.removeItem('m4t.token'))
  await p.goto(`${B}/join/${code}`, { waitUntil: 'networkidle2' }); await wait(700)
  const pub = await p.evaluate(() => ({ text: document.querySelector('[data-join-page]')?.innerText ?? '', wide: document.documentElement.scrollWidth }))
  check(`${w}px: public page: agency name, "I'm new: sign up", "I have an account"`, /Himalaya/i.test(pub.text) && /sign up/.test(pub.text) && /I have an account/.test(pub.text) && pub.wide <= w, pub)
  await p.screenshot({ path: `${out}/join-page-${w}.png` })
  if (w > 500) {
    await p.evaluate(() => [...document.querySelectorAll('[data-join-page] a')].find((a) => /sign up/.test(a.textContent))?.click()); await wait(1200)
    const banner = await p.evaluate(() => ({ url: location.pathname + location.search, b: document.querySelector('[data-join-banner]')?.textContent }))
    check('sign-up opens with "You are joining as an agent of …"', banner.url.includes('join=' + code) && /Himalaya/i.test(banner.b ?? ''), banner)
    // an agent with an account, logged in
    await p.evaluate((t) => localStorage.setItem('m4t.token', t), buyer)
    await p.goto(`${B}/app/join/${code}`, { waitUntil: 'networkidle2' }); await wait(800)
    await p.click('[data-join-connect]'); await wait(1500)
    const done = await p.evaluate(() => document.querySelector('[data-join-done]')?.textContent)
    check('logged-in agent presses Connect: connected', /connected to/i.test(done ?? ''), done)
  }
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
