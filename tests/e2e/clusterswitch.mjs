// More than one server (docs/load-balancer-plan.md): in a real browser the agent is handed server B after login (pinned), the calls go
// there (cross-origin), and with STOP_B=1 (after B has been stopped by hand) the browser moves to another server without logging out.
// Needs A on 5082 and B on 5083 in cluster mode. Usage: node tests/e2e/clusterswitch.mjs [phase: before|after]
import puppeteer from 'puppeteer-core'
const A = 'http://127.0.0.1:5082'
const phase = process.argv[2] || 'before'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw) => (await (await fetch(A + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234'), ag = await login('coastal@demo.m4t', 'Demo@1234')
const me = (await (await fetch(A + '/api/auth/me', { headers: { Authorization: 'Bearer ' + ag } })).json()).id
const node = (w, d) => ({ weight: w, enabled: true, drain: d, region: null })
await fetch(A + '/api/admin/cluster', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }, body: JSON.stringify({ method: 'Weighted', jobsNode: null, nodes: { 'node-a': node(1, false), 'node-b': node(1, false) }, pins: phase === 'before' ? { [me]: 'node-b' } : {} }) })
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const calls = []
p.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()) })
await p.setViewport({ width: 1366, height: 900 })
await p.goto(A + '/about', { waitUntil: 'networkidle2' })
await p.evaluate((t, ph) => { localStorage.setItem('m4t.token', t); if (ph === 'before') localStorage.removeItem('m4t.apiBase'); else localStorage.setItem('m4t.apiBase', JSON.stringify({ url: 'http://127.0.0.1:5083', nodeId: 'node-b', name: 'B', at: Date.now() })) }, ag, phase)
await p.goto(A + '/app/marketplace', { waitUntil: 'networkidle2' }); await wait(2500)
const base = await p.evaluate(() => JSON.parse(localStorage.getItem('m4t.apiBase') ?? 'null'))
if (phase === 'before') {
  check('after login the agent is handed server B', base?.nodeId === 'node-b', base)
  check('the calls go to server B (5083)', calls.some((u) => u.startsWith('http://127.0.0.1:5083/api/')), calls.slice(-5))
  check('the marketplace loads from B (cross-origin works)', await p.evaluate(() => document.querySelectorAll('a[href^="/app/marketplace/"]').length > 0))
} else {
  check('B is down: the browser moved off B without logging out', base?.nodeId !== 'node-b' && !!(await p.evaluate(() => localStorage.getItem('m4t.token'))), base)
  check('the marketplace still loads', await p.evaluate(() => document.querySelectorAll('a[href^="/app/marketplace/"]').length > 0))
}
check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
