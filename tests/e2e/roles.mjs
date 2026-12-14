// Roles & screen access (28 Nov 2026): the agency owner makes a role on /app/staff-roles (CRM Off, My Inventory View), gives it to Ravi; Ravi's
// menu has no CRM, /app/crm says "no access", My Inventory says "view only". Admin editor opens too. Usage: node tests/e2e/roles.mjs [outDir] (normal API, sample data)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t, b) => { const r = await fetch(B + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json().catch(() => null) }
const login = async (i, pw = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: i, password: pw })).token
const RUN = Math.random().toString(36).slice(2, 7)
const owner = await login('networkapi@eventgaruda.com')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
await p.setViewport({ width: 1440, height: 900 })
const as = async (tok, path) => { await p.goto(B + '/about'); await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, tok); await p.goto(B + path, { waitUntil: 'networkidle2' }); await wait(1500) }

await as(owner, '/app/staff-roles')
check('staff roles page opens with the editor', !!(await p.$('[data-roles-editor]')))
await p.click('[data-role-new]'); await wait(500)
await p.type('[data-role-name] input, input[data-role-name]', `Ticketing ${RUN}`).catch(async () => { const i = await p.$('[data-role-form] input'); await i.type(`Ticketing ${RUN}`) })
await p.click('[data-area="crm"] [data-level="Off"]')
await p.click('[data-area="inventory"] [data-level="View"]')
check('locked area cannot be Full', await p.$eval('[data-area="owner"] [data-level="Full"]', (b) => b.disabled))
await p.screenshot({ path: `${out}/roles-edit.png` })
await p.click('[data-role-save]'); await wait(1500)
check('role saved and listed', !!(await p.$(`[data-role-item="Ticketing ${RUN}"]`)))
const ravi = await p.$('[data-person="ravi@eventgaruda.com"] [data-person-give]')
check('Give this role button for Ravi', !!ravi)
if (ravi) { await ravi.click(); await wait(800); const ok = await p.$('[data-dialog-ok]'); if (ok) await ok.click(); await wait(1500) }
await p.screenshot({ path: `${out}/roles-people.png` })
check('Ravi now has the role', !!(await p.$('[data-person="ravi@eventgaruda.com"] [data-person-remove]')))

const rt = await login('ravi@eventgaruda.com')
await as(rt, '/app')
check("Ravi's menu has no CRM", !(await p.$('nav a[href="/app/crm"]')))
check('Ravi still sees My Inventory', !!(await p.$('nav a[href="/app/inventory"]')))
await as(rt, '/app/crm')
check('/app/crm: no access page', !!(await p.$('[data-no-access]')))
await p.screenshot({ path: `${out}/roles-noaccess.png` })
await as(rt, '/app/inventory')
check('My Inventory: view-only note', !!(await p.$('[data-view-only]')))

const admin = await login('admin@eventgaruda.com', 'Admin@1234')
await as(admin, '/admin/roles')
check('admin roles page opens', !!(await p.$('[data-roles-editor]')))
await p.click('[data-role-item="Finance"]'); await wait(500)
check('built-in role shown read-only with levels', (await p.$$('[data-area] [data-level][aria-checked="true"]')).length > 15)
await p.screenshot({ path: `${out}/roles-admin.png` })
await p.setViewport({ width: 390, height: 844, isMobile: true }); await p.reload({ waitUntil: 'networkidle2' }); await wait(1200)
check('phone: fits 390 px', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1)
await p.screenshot({ path: `${out}/roles-phone.png` })
check('no page errors', errors.length === 0, errors.slice(0, 3))

// clean up
const book = await api('GET', '/access/agency', owner)
const role = book.roles.find((r) => r.name === `Ticketing ${RUN}`)
if (role) { for (const id of role.people) await api('POST', '/access/agency/assign', owner, { personId: id, roleId: null }); await api('DELETE', `/access/agency/${role.id}`, owner) }
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
