// Modern pop-ups, action notices and the product health screen (24 Nov 2026): the in-app confirm / prompt (password) dialogs instead of the
// browser's, a toast after every action, Admin → Product health (view; "take off sale" asks a remark in the app's dialog), phone width.
// Run on a normally started API with fresh demo data. Usage: node tests/e2e/dialogs.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (i, p = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const admin = await login('admin@eventgaruda.com', 'Admin@1234'); const globe = await login('globe@eventgaruda.com')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []; let native = 0
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => { native++; void d.dismiss() })
await p.setViewport({ width: 1366, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const as = (t) => p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, t)
const clickText = (sel, text) => p.evaluate((s, t) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim() === t || b.textContent.includes(t))?.click(), sel, text)

// Admin team: "Set password" opens the app's own password dialog
await as(admin)
await p.goto(`${B}/admin/team`, { waitUntil: 'networkidle2' }); await wait(1000)
await clickText('button', 'Set password'); await wait(500)
check('Set password: the app\'s own dialog (no browser pop-up)', await p.evaluate(() => document.querySelector('[data-dialog=prompt]')?.textContent.includes('Set a new password')) && native === 0)
check('...with a hidden password field', await p.evaluate(() => document.querySelector('[data-dialog-input]')?.type === 'password'))
await p.type('[data-dialog-input]', 'short')
check('...too short: the button stays off', await p.evaluate(() => document.querySelector('[data-dialog-ok]').disabled))
await p.screenshot({ path: `${out}/dialog-password.png` })
await p.keyboard.press('Escape'); await wait(300)
check('Esc closes it', await p.evaluate(() => !document.querySelector('[data-dialog]')))

// Product health
await p.goto(`${B}/admin/product-health`, { waitUntil: 'networkidle2' }); await wait(1500)
check('Product health in the admin menu', await p.evaluate(() => !![...document.querySelectorAll('nav a')].find((a) => a.getAttribute('href') === '/admin/product-health')))
check('health tiles and the listing table', await p.evaluate(() => !!document.querySelector('[data-health-tiles]') && document.querySelectorAll('[data-health-table] tbody tr').length > 3))
await p.screenshot({ path: `${out}/health.png` })
await p.evaluate(() => { const rows = [...document.querySelectorAll('[data-health-table] tbody tr')]; (rows.find((r) => !r.textContent.includes('Off sale')) ?? rows[0]).click() }); await wait(1200)
check('detail with the day-by-day chart', await p.evaluate(() => !!document.querySelector('[data-health-chart]')))
await clickText('[role=dialog] button', 'Take off sale'); await wait(500)
check('"Take off sale" asks the remark in the app\'s dialog', await p.evaluate(() => document.querySelector('[data-dialog=prompt]')?.textContent.includes('remark')) && native === 0)
await p.type('[data-dialog-input]', 'Photos break the content rules')
await p.evaluate(() => document.querySelector('[data-dialog-ok]').click()); await wait(1200)
check('a notice (toast) after the action', await p.evaluate(() => !!document.querySelector('[data-toast=success]')), await p.evaluate(() => document.querySelector('[data-toasts]')?.textContent))
await p.screenshot({ path: `${out}/health-toast.png` })

// Agent: confirm dialog + toast (delete a customer)
await as(globe)
await fetch(B + '/api/customers', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + globe }, body: JSON.stringify({ name: 'Dialog Test', phone: '+91 98450 80808', email: null, notes: null, travellers: [] }) })
await p.goto(`${B}/app/customers`, { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => document.querySelector('button[aria-label="Remove Dialog Test"]')?.click()); await wait(500)
check('delete asks in the app\'s confirm dialog (red button)', await p.evaluate(() => { const d = document.querySelector('[data-dialog=confirm]'); return !!d && d.querySelector('[data-dialog-ok]').className.includes('red') }) && native === 0)
await p.evaluate(() => document.querySelector('[data-dialog-ok]').click()); await wait(1200)
check('removed, with a notice', await p.evaluate(() => !document.body.textContent.includes('Dialog Test') && !!document.querySelector('[data-toast]')))

await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
await as(admin)
await p.goto(`${B}/admin/product-health`, { waitUntil: 'networkidle2' }); await wait(1000)
check('phone: product health fits', await p.evaluate(() => document.documentElement.scrollWidth <= 390), await p.evaluate(() => document.documentElement.scrollWidth))
check('no browser pop-ups at all', native === 0, native)
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
