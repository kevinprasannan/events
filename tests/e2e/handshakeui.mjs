// Handshake indicator + supplier filter (owner, 24 Nov 2026: "need a filter supplier and hints of indicator of handshake agents all"):
// Marketplace: Supplier drop-down (handshake suppliers first, 🤝), "Handshake" tag + credit chip on cards; Search results: Supplier filter
// and the chip on offers; booking more than the credit says it goes as a request. Run on a normally started API with sample data.
// Usage: node tests/e2e/handshakeui.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const buyer = await tok('test.basic@test.m4t')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, buyer)

await p.goto(`${B}/app/marketplace`, { waitUntil: 'networkidle2' }); await wait(1500)
const opts = await p.evaluate(() => [...document.querySelectorAll('[data-supplier-filter] option')].map((o) => ({ v: o.value, t: o.textContent })))
check('Marketplace: supplier drop-down with suppliers', opts.length > 2, opts.length)
check('...handshake supplier listed first with 🤝', opts[1]?.t.startsWith('🤝 Test Agency - Premium Plus API'), opts.slice(0, 3))
await p.select('[data-supplier-filter]', opts[1].v); await wait(1500)
const cards = await p.evaluate(() => ({ url: location.search, badges: document.querySelectorAll('[data-handshake-badge]').length, chips: document.querySelectorAll('main [data-handshake]').length, cards: document.querySelectorAll('main a[href^="/app/marketplace/"]').length }))
check('picking a supplier shows only its listings', cards.url.includes('sellerId=') && cards.cards > 0, cards)
check('cards carry the Handshake tag and credit chip', cards.badges > 0 && cards.chips > 0, cards)
await p.screenshot({ path: `${out}/handshake-market.png` })

await p.goto(`${B}/app/search?cat=Event`, { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => { for (const sel of document.querySelectorAll('main form select')) { const o = [...sel.options].find((x) => /Kodaikanal/.test(x.textContent)) ?? [...sel.options].find((x) => x.value); if (o) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) } } }); await wait(500)
await p.evaluate(() => { for (const sel of document.querySelectorAll('main form select')) { if (!sel.value) { const o = [...sel.options].find((x) => x.value); if (o) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) } } } }); await wait(300)
await p.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /^Search/.test(b.textContent.trim()))?.click()); await wait(2500)
const sr = await p.evaluate(() => ({ filter: !!document.querySelector('[data-supplier-filter]'), chips: document.querySelectorAll('main [data-handshake]').length, opts: [...document.querySelectorAll('[data-supplier-filter] option')].map((o) => o.textContent) }))
check('Search results: supplier filter and handshake chip', sr.filter && sr.chips > 0, sr)
await p.screenshot({ path: `${out}/handshake-search.png` })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
