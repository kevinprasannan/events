// Brand setting (EventGaruda phase 3): Admin → All settings → Brand & logo saves the name, contact and colours in one place; the
// public website and the portal take the name and the main colour from it at once. Puts the defaults back at the end.
// Run on a normally started API. Usage: node tests/e2e/brandsettings.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const ag = await login('test.basic@test.m4t', 'Demo@1234')
const H = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t })
const view = await (await fetch(B + '/api/admin/brand/settings', { headers: H(admin) })).json()
const defaults = view.defaults
const put = (t, body) => fetch(B + '/api/admin/brand/settings', { method: 'PUT', headers: H(t), body: JSON.stringify(body) })

check('agencies cannot change the brand', (await put(ag, { ...defaults, name: 'Nope' })).status === 403)
check('a bad colour is refused', (await put(admin, { ...defaults, primary: 'red' })).status === 400)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t) }, admin)
  await p.goto(B + '/admin/settings', { waitUntil: 'networkidle2' }); await wait(800)
  check('All settings has the Brand & logo card', !!(await p.$('[data-hub-item="Brand & logo"]')))
  await p.goto(B + '/admin/branding', { waitUntil: 'networkidle2' }); await wait(800)
  check('the brand form shows the current name', await p.$eval('[data-brand-field="name"]', (e) => e.value) === view.settings.name)
  await p.click('[data-brand-field="name"]', { clickCount: 3 }); await p.type('[data-brand-field="name"]', 'ShowKart Test')
  await p.$eval('[data-brand-color="primary"]', (e) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, '#7a1fa2'); e.dispatchEvent(new Event('input', { bubbles: true })) })
  await p.click('[data-brand-settings] button[type="submit"]'); await wait(1500)
  const pub = await (await fetch(B + '/api/public/brand')).json()
  check('saved: the public brand has the new name and colour', pub.name === 'ShowKart Test' && pub.primary === '#7a1fa2', pub)
  await p.screenshot({ path: `${out}/brand-settings.png`, fullPage: true })

  const w = await br.newPage(); await w.setViewport({ width: 1366, height: 900 })
  await w.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1000)
  const look = await w.evaluate(() => ({ alt: document.querySelector('header img')?.getAttribute('alt'), brand: getComputedStyle(document.documentElement).getPropertyValue('--brand-c').trim() }))
  check('the public website uses the new name and colour', look.alt === 'ShowKart Test' && look.brand === '#7a1fa2', look)
  check('no page errors', errors.length === 0, errors)
} finally {
  await put(admin, defaults)
  await br.close()
}
const back = await (await fetch(B + '/api/public/brand')).json()
check('the defaults are back', back.name === defaults.name && back.primary === defaults.primary, back)
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
