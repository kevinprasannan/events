// Multilingual (29 Nov 2026): language switch on the public website and agency websites, Arabic right to left, AI drafts shown, a listing's
// texts translated with "Show original", Admin → Translations, and the agent portal staying English / left to right.
// API with Ai__Simulated=true and sample data. Usage: node tests/e2e/i18n.mjs <outDir>   (BASE= for another copy)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const call = async (m, p, t, b) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return x ? JSON.parse(x) : null }
const login = async (i, pw = 'Demo@1234') => (await call('POST', '/auth/login', null, { identifier: i, password: pw })).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const agent = await login('test.premiumplusapi@test.m4t')
// AI drafts for every screen text in Arabic (simulated: "[ar] …")
for (let i = 0; i < 6; i++) { const r = await call('POST', '/admin/i18n/translate', admin, { lang: 'ar', kind: 'ui', max: 1000 }); if (!r?.left) break }

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1200)
check('language picker on the public website', !!(await p.$('[data-lang-switch]')))
await p.select('[data-lang-switch]', 'ar'); await wait(2500)
check('Arabic: page right to left', await p.evaluate(() => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar'))
check('Arabic: screen texts translated (AI drafts)', await p.evaluate(() => /\[ar\]/.test(document.body.innerText)))
check('disclaimer bar: translated automatically', await p.$eval('[data-translation-note]', (x) => x.getAttribute('data-translation-note')).catch(() => null) === 'auto')
await p.goto(B + '/terms', { waitUntil: 'networkidle2' }); await wait(1500)
check('legal page: English version is binding', await p.$eval('[data-translation-note]', (x) => x.getAttribute('data-translation-note')).catch(() => null) === 'legal')
await p.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1500)
const w1 = await p.evaluate(() => document.documentElement.scrollWidth)
check('Arabic home: no sideways scroll (1440)', w1 <= 1442, w1)
await p.screenshot({ path: `${out}/i18n-home-ar.png` })
await p.goto(B + '/search', { waitUntil: 'networkidle2' }); await wait(1500)
check('public search in Arabic', await p.evaluate(() => document.documentElement.dir === 'rtl' && /\[ar\]/.test(document.body.innerText)))
await p.screenshot({ path: `${out}/i18n-search-ar.png` })
await p.goto(B + '/p/wanderlust', { waitUntil: 'networkidle2' }); await wait(1800)
check('agency website: picker + Arabic', !!(await p.$('[data-lang-switch]')) && await p.evaluate(() => document.documentElement.dir === 'rtl'))
await p.screenshot({ path: `${out}/i18n-site-ar.png` })
const item = await p.$('a[href*="/p/wanderlust/item/"]')
if (item) {
  await item.click(); await wait(3000)
  check('agency listing: translated + Show original', !!(await p.$('[data-show-original]')))
  await p.screenshot({ path: `${out}/i18n-item-ar.png` })
}
await p.setViewport({ width: 390, height: 844, isMobile: true })
for (const u of ['/', '/search', '/p/wanderlust']) {
  await p.goto(B + u, { waitUntil: 'networkidle2' }); await wait(1500)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`390 px Arabic fits: ${u}`, w <= 392, w)
}
await p.screenshot({ path: `${out}/i18n-phone-ar.png` })
await p.click('[data-translation-english]'); await wait(1500)
check('Show English: back to English, left to right', await p.evaluate(() => document.documentElement.dir === 'ltr' && !document.querySelector('[data-translation-note]')))
// The agent portal stays English, left to right, whatever the visitor picked
await p.setViewport({ width: 1440, height: 900 })
await p.evaluate((x) => localStorage.setItem('m4t.token', x), agent)
await p.goto(B + '/app/search', { waitUntil: 'networkidle2' }); await wait(1800)
check('agent portal stays English, left to right', await p.evaluate(() => document.documentElement.dir !== 'rtl' && !/\[ar\]/.test(document.body.innerText)))
await p.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
await p.goto(B + '/admin/translations', { waitUntil: 'networkidle2' }); await wait(1500)
check('Admin → Translations: languages + rows', (await p.$$('[data-i18n-lang]')).length === 3 && (await p.$$('[data-i18n-row]')).length > 0)
await p.screenshot({ path: `${out}/i18n-admin.png` })
await p.evaluate(() => localStorage.setItem('m4t.lang', 'en'))
check('no page errors', errs.length === 0, errs.slice(0, 3))
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
