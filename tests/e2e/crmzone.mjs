// CRM follow-ups and to-do on the agency's clock (23 Nov 2026): a Dubai agency viewed on a PC set to India time sees "18:00" (Dubai time), the
// customer's own time (+91 → India: 19:30, night warning late), and tasks entered in Dubai time. Usage: node tests/e2e/crmzone.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (i) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: i, password: 'Demo@1234' }) })).json()).token
const desert = await tok('desert@eventgaruda.com')
const api = async (m, p, b) => (await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + desert }, body: b ? JSON.stringify(b) : undefined })).json()
// Tomorrow 18:00 Dubai (UTC+4) = 14:00 UTC; tomorrow 22:30 Dubai = 18:30 UTC = 00:00 India (night for the customer).
const t = new Date(); t.setUTCDate(t.getUTCDate() + 1); const day = t.toISOString().slice(0, 10)
const mk = (title, at, phone) => api('POST', '/crm/leads', { title, contactName: 'Ravi', contactPhone: phone, contactEmail: null, company: null, destination: 'Dubai', travelDate: null, pax: 2, value: null, currency: 'AED', priority: 2, tags: [], assignedTo: null, source: 'Phone', notes: null, nextFollowUpAt: at })
const a = await mk('Zone lead evening', `${day}T14:00:00Z`, '+91 98450 11223')
const b = await mk('Zone lead late', `${day}T18:30:00Z`, '+91 98450 11224')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.emulateTimezone('Asia/Kolkata') // the PC is in India, the agency in Dubai
await p.setViewport({ width: 1440, height: 900 })
await p.goto(B + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.menuLayout', 'side') }, desert)
await p.goto(B + '/app/crm', { waitUntil: 'networkidle2' }); await wait(1500)
await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'List')?.click()); await wait(800)
const row = await p.evaluate(() => [...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Zone lead evening'))?.textContent ?? '')
check('list shows the follow-up at 18:00 (Dubai time), not 19:30 (the PC clock)', row.includes('18:00') && !row.includes('19:30'), row)
await p.evaluate(() => [...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Zone lead evening')).click()); await wait(1200)
const det = await p.evaluate(() => document.querySelector('[role=dialog]')?.textContent ?? '')
check('lead says "Next follow-up (Dubai time)"', det.includes('Next follow-up (Dubai time)'), det.slice(0, 300))
check("lead shows the customer's time (India, 19:30)", /customer: \d\d \w+ \d{4}, 19:30 IST/.test(det), det.match(/customer:[^)]*/)?.[0])
await p.screenshot({ path: `${out}/crm-zone-lead.png` })
await p.keyboard.press('Escape'); await wait(400)
await p.evaluate(() => [...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Zone lead late')).click()); await wait(1200)
const det2 = await p.evaluate(() => document.querySelector('[role=dialog] [data-customer-time]')?.textContent ?? '')
check('late follow-up warns: night for the customer (00:00 India)', det2.includes('00:00') && det2.includes('night for the customer'), det2)
await p.keyboard.press('Escape'); await wait(400)

// To-do: a task typed as 18:00 is saved as 18:00 Dubai time (14:00 UTC).
await p.goto(B + '/app/todo', { waitUntil: 'networkidle2' }); await wait(1200)
await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => /Add a task|Add task/.test(x.textContent))?.click()); await wait(700)
const set = async (label, v) => { await p.evaluate((l, val) => { const lab = [...document.querySelectorAll('[role=dialog] label')].find((x) => x.textContent.trim().startsWith(l)); const i = lab?.control ?? lab?.querySelector('input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, val); i.dispatchEvent(new Event('input', { bubbles: true })) }, label, v) }
await set('What needs doing', 'Zone task 18:00'); await set('Due date', day); await wait(200); await set('Time', '18:00')
check('task time field says Dubai time', await p.evaluate(() => [...document.querySelectorAll('[role=dialog] label')].some((l) => l.textContent.includes('Dubai time'))))
await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button[type=submit]')][0].click()); await wait(1500)
const task = (await api('GET', '/todo')).tasks.find((x) => x.title === 'Zone task 18:00')
check('saved as 18:00 Dubai = 14:00 UTC', task && task.dueAt.startsWith(`${day}T14:00`), task?.dueAt)
check('shown as "due tomorrow 18:00"', await p.evaluate(() => document.body.textContent.includes('due tomorrow 18:00')))
await p.screenshot({ path: `${out}/todo-zone.png` })
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
