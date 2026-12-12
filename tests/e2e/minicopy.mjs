// "Copy from a website" in the mini-site editor (2 Dec 2026): paste a link, Copy, "Fill empty boxes" → the title, tagline, about text and
// pictures land in the editor. Needs the internet (reads https://cityguideuae.com/ by default). Nothing is saved.
// Usage: node tests/e2e/minicopy.mjs <outDir> [base] [url]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082', URL = process.argv[4] || 'https://cityguideuae.com/'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'test.premiumplusapi@test.m4t', password: 'Demo@1234' }) })).json()).token
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' }); await p.evaluate((x) => localStorage.setItem('m4t.token', x), tok)
await p.goto(B + '/app/mini-sites/new?kind=Product', { waitUntil: 'networkidle2' }); await wait(1200)
const box = await p.$('[data-mini-copy] input')
check('editor has "Copy from a website"', !!box)
await box.type(URL); await (await p.$('[data-copy-go]')).click()
await p.waitForSelector('[data-mini-copy-result]', { timeout: 120000 }).catch(() => null)
const found = await p.$eval('[data-mini-copy-result]', (e) => e.textContent).catch(() => '')
check('it reports what it found', /Found: .*title/.test(found ?? ''), found)
await (await p.$('[data-copy-fill]')).click(); await wait(500)
const title = await p.$eval('input[required]', (e) => e.value).catch(() => '')
check('filling does not save the site by itself', p.url().endsWith('/new?kind=Product') && !(await p.evaluate(() => document.body.innerText.includes('no longer need'))), p.url())
check('the title box is filled', title.length > 3, title)
await p.screenshot({ path: `${out}/minicopy.png` })
const [look] = await p.$$('xpath/.//*[@role="tab" and normalize-space(.)="Look"] | .//button[normalize-space(.)="Look"]')
if (look) { await look.click(); await wait(500) }
check('the big picture was copied onto our server', await p.$$eval('img', (is) => is.some((i) => i.getAttribute('src')?.startsWith('/uploads/'))))
await br.close()
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
