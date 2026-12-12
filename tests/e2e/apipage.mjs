// API & partners page (owner, 26 Nov 2026): Network menu → API & partners with tabs (Your API key, Partner keys, Callbacks log, Docs);
// generate the own key, set a callback to a local receiver, send a test, delivery log, old addresses redirect, 390 px, no page errors.
// Normal API in Development (http://localhost callbacks allowed) with sample data. Usage: node tests/e2e/apipage.mjs
import http from 'node:http'
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token

// a tiny callback receiver
const got = []
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push({ event: req.headers['x-m4t-event'], sig: req.headers['x-m4t-signature'], b }); res.writeHead(200); res.end('ok') }) })
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const hook = `http://127.0.0.1:${srv.address().port}/hook`

const seller = await login('test.premiumplusapi@test.m4t')
// start clean (the test can run twice on one database)
await fetch(B + '/api/my-api/callback', { method: 'DELETE', headers: { Authorization: 'Bearer ' + seller } }).catch(() => null)
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
await autoAccept(p)
p.on('pageerror', (e) => errors.push(e.message))
const as = async (url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, seller)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1000)
}
const text = () => p.evaluate(() => document.body.innerText)

await as('/app')
const clicked = await p.evaluate(() => { const a = [...document.querySelectorAll('a')].find((x) => x.textContent.trim() === 'API & partners'); a?.click(); return !!a })
await wait(1200)
check('Network menu has "API & partners"', clicked && p.url().includes('/app/network/api'), p.url())
const tabs = await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()))
check('four tabs', ['Your API key', 'Partner keys', 'Callbacks log', 'Docs'].every((t) => tabs.includes(t)), tabs)

await p.waitForSelector('[data-gen-key]', { timeout: 15000 }).catch(() => null)
await p.click('[data-gen-key]'); await p.waitForSelector('[data-own-key]', { timeout: 10000 }).catch(() => null)
const key = await p.evaluate(() => document.querySelector('[data-own-key]')?.textContent ?? '')
check('generate own key (shown once)', key.startsWith('m4t_'), key)
const own = await (await fetch(B + '/api/v1/distribution/catalog', { headers: { 'X-Api-Key': key } })).json()
check('the new key works on the v1 catalog', typeof own.count === 'number', own)

await p.type('[data-callback-form] input[placeholder^="https"]', hook)
await p.evaluate(() => document.querySelector('[data-callback-form] button[type=submit]').click()); await wait(1500)
const secret = await p.evaluate(() => document.querySelector('[data-callback-secret]')?.textContent ?? '')
check('callback saved, secret shown once', secret.startsWith('whsec_'), secret)
await p.keyboard.press('Escape'); await wait(400)
await p.evaluate(() => document.querySelector('[data-send-test]')?.click()); await wait(2500)
const res = await p.evaluate(() => document.querySelector('[data-test-result]')?.getAttribute('data-test-result'))
check('Send test callback: delivered', res === 'ok' && got.some((g) => g.event === 'ping' && g.sig?.startsWith('sha256=')), { res, got: got.length })

await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('Callbacks log'))?.click()); await wait(1200)
check('delivery log lists the ping', (await p.$('[data-callback-log]')) && (await text()).includes('ping') && (await text()).includes('Delivered'))

await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('Partner keys'))?.click()); await wait(1200)
check('Partner keys tab shows the partner screen', (await text()).includes('Add partner') || (await text()).includes('No partners yet'))
await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === 'Docs')?.click()); await wait(800)
check('Docs tab with base URLs and signature', (await text()).includes('/api/v1/distribution') && (await text()).includes('X-M4T-Signature'))

await as('/app/api')
check('/app/api → Your API key tab', p.url().includes('/app/network/api?tab=key'), p.url())
await as('/app/partner-api')
check('/app/partner-api → Partner keys tab', p.url().includes('/app/network/api?tab=partners'), p.url())
await as('/app/settings')
check('All settings cards point to the new page', await p.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.getAttribute('href')?.startsWith('/app/network/api?tab='))))

for (const t of ['key', 'partners', 'log', 'docs']) {
  await as(`/app/network/api?tab=${t}`, 390)
  const w = await p.evaluate(() => document.documentElement.scrollWidth)
  check(`phone: ${t} tab fits 390 px`, w <= 392, w)
}

check('no page errors', errors.length === 0, errors)
await br.close(); srv.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
