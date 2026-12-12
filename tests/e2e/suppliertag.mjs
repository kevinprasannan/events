// Supplier tag (owner, 27 Nov 2026: "agency name, handshake or instant like symbol need to show on view page and avail page wherever it's
// available"): search results (classic + showcase) and the view page (classic + showcase) show the selling agency with 🤝 Handshake and
// ⚡ Instant / Seller confirms. Buyer Test Agency - Basic has a handshake with Test Agency - Premium Plus API. Run on a normally started API
// with sample data. Usage: node tests/e2e/suppliertag.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.basic@test.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const setLook = (look) => p.evaluate((t, l) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.appearance', JSON.stringify({ searchLook: l, tripTemplate: l })) }, tok, look)
const tags = () => p.evaluate(() => [...document.querySelectorAll('[data-supplier-tag]')].map((t) => ({
  name: t.querySelector('span')?.textContent ?? '', hs: !!t.querySelector('[data-handshake]'), instant: !!t.querySelector('[data-tag-instant]'), confirm: !!t.querySelector('[data-tag-confirm]'), own: !!t.querySelector('[data-tag-own]'),
})))
async function search(cat, place) {
  await p.goto(`${B}/app/search?cat=${cat}`, { waitUntil: 'networkidle2' }); await wait(900)
  if (place) await p.evaluate((src) => {
    const re = new RegExp(src)
    const sel = [...document.querySelectorAll('form select')].find((s) => [...s.options].some((o) => re.test(o.text)))
    if (!sel) return
    const o = [...sel.options].find((x) => re.test(x.text))
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value)
    sel.dispatchEvent(new Event('change', { bubbles: true }))
  }, place.source)
  await wait(200)
  await p.evaluate(() => [...document.querySelectorAll('form button[type=submit]')].pop()?.click()); await wait(2200)
}
for (const look of ['1', '2']) {
  await setLook(look)
  const name = look === '1' ? 'Classic' : 'Showcase'
  for (const [cat, place] of [['Hotel', /listing/], ['Holidays', /^Kochi/], ['Cruise'], ['Event'], ['Visa', /^Singapore/]]) {
    await search(cat, place)
    const t = await tags()
    check(`${name} · ${cat}: agency name + symbols on results (${t.length})`, t.length > 0 && t.every((x) => x.name.length > 1 && (x.hs || x.instant || x.confirm || x.own)), t.slice(0, 3))
    if (cat === 'Holidays' || cat === 'Event') check(`${name} · ${cat}: handshake supplier marked 🤝`, t.some((x) => x.hs), t.slice(0, 3))
    if (look === '2' && cat === 'Holidays') await p.screenshot({ path: `${out}/tag-search.png` })
  }
}
// view page
const list = await (await fetch(B + '/api/marketplace?pageSize=300', { headers: { Authorization: 'Bearer ' + tok } })).json()
const items = Array.isArray(list) ? list : list.items ?? []
const hol = items.find((x) => x.category === 'Holidays' && /Kerala Complete/.test(x.title))
for (const look of ['1', '2']) {
  await setLook(look)
  await p.goto(`${B}/app/marketplace/${hol.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
  const t = await tags()
  check(`view page ${look === '1' ? 'Classic' : 'Showcase'}: "${t[0]?.name}" with 🤝${look === '2' ? ' and ⚡ Instant' : ''}`, t.length > 0 && t[0].name.includes('Test Agency') && t[0].hs && (look === '1' || t[0].instant), t)
  await p.screenshot({ path: `${out}/tag-view-${look}.png` })
}
// ---- own stock (★ Your stock) and "My agent" (👤 My agent) ----
const api = async (m, path, t, body) => (await fetch(B + '/api' + path, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined })).json()
const seller = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.appearance', JSON.stringify({ searchLook: '2' })) }, seller)
await search('Holidays', /^Kochi/)
let t = await tags()
check('seller searching: its own listing shows ★ Your stock', t.some((x) => x.own), t.slice(0, 3))
await p.screenshot({ path: `${out}/tag-own.png` })

const conns = await api('GET', '/connections?role=buyers', seller)
const rows = Array.isArray(conns) ? conns : conns.items ?? []
const c = rows.find((x) => /Test Agency - Basic$/.test(x.buyerName ?? x.buyer?.agencyName ?? x.otherName ?? '') || x.buyerId != null && /Basic$/.test(JSON.stringify(x).match(/"(buyer\w*|other\w*)":"Test Agency - Basic"/)?.[0] ?? ''))
  ?? rows.find((x) => JSON.stringify(x).includes('"Test Agency - Basic"'))
if (!c) check('found the handshake with Test Agency - Basic', false, rows.slice(0, 2))
else {
  const put = (kind) => api('PUT', `/connections/${c.id}/terms`, seller, { markupType: c.markupType ?? 'Percent', markupValue: c.markupValue ?? 2, creditLimit: c.creditLimit ?? 1000000, kind })
  await put('MyAgent')
  await p.evaluate((tk) => { localStorage.setItem('m4t.token', tk) }, tok)
  await search('Holidays', /^Kochi/)
  t = await tags()
  check('buyer marked "My agent": 👤 My agent on the results', await p.evaluate(() => !!document.querySelector('[data-supplier-tag] [data-tag-myagent]')), t.slice(0, 3))
  await p.screenshot({ path: `${out}/tag-myagent.png` })
  await p.goto(`${B}/app/marketplace/${hol.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
  check('…and on the view page', await p.evaluate(() => !!document.querySelector('[data-supplier-tag] [data-tag-myagent]')))
  await put('Handshake')
}
check('no page errors', errors.length === 0, errors.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
