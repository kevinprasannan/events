// Events-first wording (EventGaruda phase 5): opens the main agency, admin and public pages and reports travel words still on screen
// (trips, travellers, flights, hotels, holidays, PNR) and page errors. Run on a normally started API with sample data.
// Usage: node tests/e2e/eventwords.mjs   (sample data like CRM leads may still mention travel: listed, not failed, with SOFT=1)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const WORDS = /\b(trips?|travell?ers?|travel|flights?|hotels?|holidays?|PNR|airlines?)\b/gi
const pages = {
  visitor: ['/', '/about', '/become-an-agent', '/search'],
  agent: ['/app', '/app/trips', '/app/upcoming', '/app/before-travel', '/app/sales', '/app/inventory', '/app/marketplace', '/app/search', '/app/customers', '/app/payments', '/app/platform-fees'],
  admin: ['/admin', '/admin/agents', '/admin/before-travel', '/admin/platform-fees', '/admin/settings'],
}
const tokens = { visitor: null, agent: await login('test.premiumplusapi@test.m4t', 'Demo@1234'), admin: await login('admin@marketplace4travel.com', 'Admin@1234') }
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  for (const [who, list] of Object.entries(pages)) {
    const p = await br.newPage(); const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.setViewport({ width: 1366, height: 900 })
    await p.goto(B + '/about', { waitUntil: 'networkidle2' })
    await p.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tokens[who])
    for (const url of list) {
      await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(800)
      const text = await p.evaluate(() => document.body.innerText)
      const hits = [...text.matchAll(WORDS)].map((m) => text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' '))
      check(`${who} ${url}: no travel words`, hits.length === 0 || process.env.SOFT === '1', hits.slice(0, 4))
      if (hits.length && process.env.SOFT === '1') console.log('     ', hits.slice(0, 4).join(' | '))
    }
    check(`${who}: no page errors`, errors.length === 0, errors.slice(0, 3))
    await p.close()
  }
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
