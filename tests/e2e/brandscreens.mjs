// Brand on screens (EventGaruda phase 3): opens public, agency and admin pages and reports any old name left on screen
// ("Marketplace4Travel", "MP4", "TripGaruda") and page errors. Run on a normally started API. Usage: node tests/e2e/brandscreens.mjs
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const OLD = /Marketplace4Travel|\bMP4\b|TripGaruda/g
const pages = {
  visitor: ['/', '/about', '/contact', '/become-an-agent', '/search', '/terms'],
  agent: ['/app', '/app/addons', '/app/whatsapp', '/app/settings', '/app/marketplace', '/app/complaints', '/app/gift-cards', '/app/accounts'],
  admin: ['/admin', '/admin/addons', '/admin/settings', '/admin/gift-cards', '/admin/whatsapp', '/admin/email', '/admin/branding'],
}
const tokens = { visitor: null, agent: await login('test.premiumplusapi@test.m4t', 'Demo@1234'), admin: await login('admin@marketplace4travel.com', 'Admin@1234') }
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  for (const [who, list] of Object.entries(pages)) {
    const p = await br.newPage(); const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.setViewport({ width: 1366, height: 900 })
    await p.goto(B + '/about', { waitUntil: 'networkidle2' })
    await p.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t) }, tokens[who])
    for (const url of list) {
      await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(700)
      const text = await p.evaluate(() => document.body.innerText + ' ' + document.title)
      const left = [...new Set(text.match(OLD) ?? [])]
      const ctx = left.length ? text.slice(Math.max(0, text.search(OLD) - 60), text.search(OLD) + 60).replace(/\s+/g, ' ') : ''
      check(`${who} ${url}: no old name on screen`, left.length === 0, ctx)
    }
    check(`${who}: no page errors`, errors.length === 0, errors.slice(0, 3))
    await p.close()
  }
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
