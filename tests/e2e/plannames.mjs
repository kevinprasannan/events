// Plan names (EventGaruda phase 4): one ladder with event wording (Starter, Pro, Partner, Network, Network API by default); admin renames
// them on Plan pricing and every screen, message and help page follows. Puts the names back at the end. Usage: node tests/e2e/plannames.mjs
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (identifier, password) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const agent = await login('test.basic@test.m4t', 'Demo@1234')
const H = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t })
const rows = await (await fetch(B + '/api/admin/plan-prices/names', { headers: H(admin) })).json()
check('default names: Starter, Pro, Partner, Network, Network API', rows.map((r) => r.name).join(',') === 'Starter,Pro,Partner,Network,Network API', rows)
const put = (t, body) => fetch(B + '/api/admin/plan-prices/names', { method: 'PUT', headers: H(t), body: JSON.stringify(body) })
check('agencies cannot rename plans', (await put(agent, { Basic: 'X' })).status === 403)
check('two plans with one name are refused', (await put(admin, { Basic: 'Same', BasicPlus: 'Same' })).status === 400)
const plans = await (await fetch(B + '/api/plans', { headers: H(agent) })).json().catch(() => null)
check('the plans list uses the names', JSON.stringify(plans ?? '').includes('Pro') && !JSON.stringify(plans ?? '').includes('Basic Plus'), plans)

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, admin)
  await p.goto(B + '/admin/plan-pricing', { waitUntil: 'networkidle2' }); await wait(800)
  check('Plan pricing has the Plan names card', !!(await p.$('[data-plan-names]')))
  await p.click('[data-plan-name="BasicPlus"]', { clickCount: 3 }); await p.type('[data-plan-name="BasicPlus"]', 'Organiser Pro')
  await p.click('[data-plan-names] button[type="submit"]'); await wait(1500)
  const pub = await (await fetch(B + '/api/public/brand')).json()
  check('saved: the public brand carries the new name', pub.planNames?.BasicPlus === 'Organiser Pro', pub.planNames)
  const msg = await (await fetch(B + '/api/my-portal/addon/api', { method: 'POST', headers: H(agent), body: JSON.stringify({ payWith: 'Prepaid' }) })).json()
  check('server messages use the names', /Network plan/.test(msg.message ?? ''), msg)

  const a = await br.newPage(); await a.setViewport({ width: 1366, height: 900 })
  await a.goto(B + '/about', { waitUntil: 'networkidle2' })
  await a.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, agent)
  await a.goto(B + '/app/plans', { waitUntil: 'networkidle2' }); await wait(1200)
  const text = await a.evaluate(() => document.body.innerText)
  check('the agency Plans page shows the new name', text.includes('Organiser Pro') && !/Basic Plus|Premium Plus/.test(text), text.slice(0, 300))
  await a.goto(B + '/', { waitUntil: 'networkidle2' }); await wait(1200)
  const home = await a.evaluate(() => document.body.innerText)
  check('the home page plans block shows the names', home.includes('Organiser Pro') && home.includes('Network API') && !home.includes('{plan:'), home.match(/Plans[\s\S]{0,300}/)?.[0])
  check('no page errors', errors.length === 0, errors)
} finally {
  await put(admin, Object.fromEntries(rows.map((r) => [r.tier, r.default])))
  await br.close()
}
const back = await (await fetch(B + '/api/public/brand')).json()
check('the default names are back', back.planNames?.BasicPlus === 'Pro', back.planNames)
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
