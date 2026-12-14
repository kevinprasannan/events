// Staff logins + user productivity screens (22 Nov 2026). Usage: node tests/e2e/productivity.mjs [outDir]   (API on 5082)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t, b) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return [r.status, await r.json().catch(() => null)] }
const tok = async (i, p = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: i, password: p }))[1]?.token

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
async function open(token, path, phone = false) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport(phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 900 })
  await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
  await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token)
  await page.goto(BASE + path, { waitUntil: 'networkidle2' })
  await wait(600)
  return { page, errors }
}
const text = (page) => page.evaluate(() => document.body.innerText)

// A staff login for Coastal (made through the API, like the owner would on the Staff logins page).
const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const coastal = await tok('coastal@eventgaruda.com')
const uid = String(Date.now()).slice(-8)
await api('POST', '/staff', coastal, { name: 'Lena Joseph', email: `lena.${uid}@eventgaruda.com`, phone: `85${uid}`, role: 'Staff', active: true, note: 'Reservations', password: 'Staff@1234' })
const lena = await tok(`lena.${uid}@eventgaruda.com`, 'Staff@1234')
check('staff login works', !!lena)

{ // Owner: Staff logins page
  const { page, errors } = await open(coastal, '/app/staff')
  const t = await text(page)
  check('Staff logins page lists the staff with role and plan allowance', t.includes('Lena Joseph') && t.includes('active logins on your plan'), t.slice(0, 300))
  await page.click('button:has(svg.lucide-plus)').catch(() => {})
  await wait(300)
  check('Add staff opens the form', (await text(page)).includes('Add a staff login'))
  await page.screenshot({ path: `${out}/staff-page.png` })
  check('staff page: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Staff member: header names them, own productivity only
  const { page, errors } = await open(lena, '/app/productivity')
  const t = await text(page)
  check('the portal shows who is signed in', t.includes('Lena Joseph') && t.includes('Coastal Beach Festivals'), t.slice(0, 200))
  check('staff see only their own productivity', t.includes('Your own work') && !t.includes('Sub-agents'))
  check('staff productivity: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Super admin: every level, chart, drill-down, settings
  const { page, errors } = await open(admin, '/admin/productivity')
  await page.waitForSelector('[role="tab"]')
  const tabs = await page.$$eval('[role="tab"]', (els) => els.map((e) => e.textContent))
  check('admin: four levels', JSON.stringify(tabs) === JSON.stringify(['MP4 admin team', 'Agencies', 'Agency staff', 'Sub-agents']), tabs)
  check('admin: day-by-day chart and table', !!(await page.$('svg[aria-label="Actions and work done per day"]')) && !!(await page.$('.table tbody tr')))
  const t2 = await page.$$('[role="tab"]'); await t2[1].click()
  for (let k = 0; k < 40 && !(await page.evaluate(() => [...document.querySelectorAll('.table th')].map((x) => x.textContent.trim()).includes('Look-to-book'))); k++) await wait(200)
  const heads = await page.evaluate(() => [...document.querySelectorAll('.table th')].map((x) => x.textContent.trim()))
  check('agencies tab: speed and business columns', heads.includes('Answer time') && heads.includes('SLA breaches') && heads.includes('Look-to-book'), heads)
  await page.screenshot({ path: `${out}/productivity-admin.png`, fullPage: true })
  await page.click('.table tbody tr'); await wait(800)
  check('click a row: detail with work by kind and latest activity', (await text(page)).includes('Work done by kind') && (await text(page)).includes('Latest activity'))
  await page.screenshot({ path: `${out}/productivity-detail.png` })
  await page.keyboard.press('Escape'); await wait(300)
  const btn = await page.$$('button'); for (const b of btn) if ((await b.evaluate((e) => e.textContent)).includes('Email & staff settings')) { await b.click(); break }
  for (let k = 0; k < 40 && !(await page.evaluate(() => document.body.textContent.includes('Scheduled email'))); k++) await wait(200)
  check('settings: scheduled email and staff limits per plan', (await text(page)).includes('Scheduled email') && (await text(page)).includes('Premium Plus API'))
  check('admin productivity: no errors', errors.length === 0, errors)
  await page.close()
}
{ // Phone width
  const { page } = await open(coastal, '/app/productivity', true)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  check('phone: productivity fits 390 px', !wide)
  await page.close()
}
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
