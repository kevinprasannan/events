// The mini-site editor on a phone (390 px, 2 Dec 2026): every tab without sideways scroll, the Save bar reachable, the list page too.
// Usage: node tests/e2e/minieditphone.mjs <outDir> [base]   (normal API with sample data: Test Agency - Premium Plus API's sample sites)
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
const sites = (await (await fetch(B + '/api/mini-sites', { headers: { Authorization: 'Bearer ' + tok } })).json()).sites
const site = sites.find((s) => s.kind === 'Event') ?? sites[0]
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' }); await p.evaluate((x) => localStorage.setItem('m4t.token', x), tok)
const wide = () => p.evaluate(() => {
  const w = document.documentElement.clientWidth
  const over = [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 2 && getComputedStyle(e).position !== 'fixed' })
    .filter((e) => !e.closest('.overflow-x-auto, .no-scrollbar, [role=tablist]')).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').slice(0, 3).join('.')} (${Math.round(e.getBoundingClientRect().right)})`)
  return { scroll: document.documentElement.scrollWidth, over }
})
await p.goto(B + '/app/mini-sites', { waitUntil: 'networkidle2' }); await wait(1000)
let w = await wide(); check('list page fits the phone', w.scroll <= 392, w)
await p.screenshot({ path: `${out}/minieditphone-list.png` })
await p.goto(`${B}/app/mini-sites/${site.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
for (const tab of ['Basics', 'Products', 'Notices', 'Page content', 'Look', 'Address & booking']) {
  const [b] = await p.$$(`xpath/.//*[@role="tab" and starts-with(normalize-space(.), "${tab}")] | .//button[starts-with(normalize-space(.), "${tab}")]`)
  if (!b) { check(`tab ${tab} found`, false); continue }
  await b.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' })); await b.click(); await wait(600)
  w = await wide()
  check(`${tab}: no sideways scroll`, w.scroll <= 392 && w.over.length === 0, w)
  await p.screenshot({ path: `${out}/minieditphone-${tab.replace(/\W+/g, '').toLowerCase()}.png`, fullPage: true })
}
const save = await p.$('[data-mini-save]')
const sb = save && await save.evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight } })
check('Save button visible on screen', !!sb && sb.top >= 0 && sb.bottom <= sb.h, sb)
await br.close()
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
