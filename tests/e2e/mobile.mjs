// Mobile check: every main screen at 390x844, report horizontal overflow and the widest offending elements.
import puppeteer from 'puppeteer-core'
const BASE = 'http://localhost:5082'
const out = process.argv[2] ?? 'mob'
import('node:fs').then((fs) => fs.mkdirSync(out, { recursive: true }))
const only = process.argv[3]
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
await page.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36')
const cache = {}
async function tokenFor(id, pw) {
  if (cache[id]) { const ok = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${cache[id]}` } }); if (ok.ok) return cache[id] }
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })
  if (!r.ok) throw new Error(`login ${id}: ${r.status}`)
  cache[id] = (await r.json()).token; return cache[id]
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function login(id, pw = 'Demo@1234') {
  const token = id ? await tokenFor(id, pw) : null
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); if (t) localStorage.setItem('m4t.token', t) }, token)
}
async function check(name, url) {
  if (only && !name.includes(only)) return
  await page.goto(BASE + url, { waitUntil: 'networkidle0' }).catch(() => {})
  await wait(700)
  const r = await page.evaluate(() => {
    const W = document.documentElement.clientWidth
    const sw = document.documentElement.scrollWidth
    const bad = []
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 || b.right <= W + 1) continue
      // skip things inside a horizontal scroller
      let p = el.parentElement, inScroll = false
      while (p && p !== document.body) { const s = getComputedStyle(p); if ((s.overflowX === 'auto' || s.overflowX === 'scroll' || s.overflowX === 'hidden') && p.getBoundingClientRect().right <= W + 1) { inScroll = true; break } p = p.parentElement }
      if (inScroll) continue
      bad.push(`${el.tagName.toLowerCase()}.${(el.className?.baseVal ?? el.className ?? '').toString().slice(0, 70)} r=${Math.round(b.right)} "${(el.textContent || '').trim().slice(0, 40)}"`)
    }
    return { sw, W, bad: bad.slice(-4) }
  })
  console.log(`${r.sw > r.W + 1 ? 'WIDE' : 'ok  '} ${name} scroll=${r.sw}`)
  if (r.sw > r.W + 1) r.bad.forEach((b) => console.log('       ', b))
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false })
}
await login(null)
for (const [n, u] of [['pub-home', '/'], ['pub-flights', '/flights'], ['pub-search', '/search'], ['pub-become', '/become-an-agent'], ['site-wander', '/p/wanderlust'], ['pub-planner', '/planner'], ['site-planner', '/p/wanderlust/planner']]) await check(n, u)
await login('coastal@demo.m4t')
for (const [n, u] of [['a-dash', '/app'], ['a-market', '/app/marketplace'], ['a-item', '/app/marketplace/1'], ['a-search', '/app/search'], ['a-flights', '/app/flights'], ['a-trips', '/app/trips'], ['a-sales', '/app/sales'], ['a-inv', '/app/inventory'], ['a-invnew', '/app/inventory/new'], ['a-crm', '/app/crm'], ['a-visas', '/app/visas'], ['a-net', '/app/network'], ['a-plans', '/app/plans'], ['a-profile', '/app/profile'], ['a-trequests', '/app/transfer-requests'], ['a-complaints', '/app/complaints'], ['a-supreq', '/app/supplier-requests'], ['a-tickets', '/app/tickets'], ['a-portal', '/app/my-portal'], ['a-fees', '/app/platform-fees'], ['a-trust', '/app/trust'], ['a-planner', '/app/planner']]) await check(n, u)
await login('admin@marketplace4travel.com', 'Admin@1234')
for (const [n, u] of [['ad-dash', '/admin'], ['ad-agents', '/admin/agents'], ['ad-eagle', '/admin/live-monitor'], ['ad-sla', '/admin/sla'], ['ad-planner', '/admin/planner']]) await check(n, u)
await browser.close()
