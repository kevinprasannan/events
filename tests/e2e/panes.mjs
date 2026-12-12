// Sweep: open many windows (right panels) and check width, sideways scroll inside, and take screenshots. Usage: node tests/e2e/_panes.mjs outDir
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082', out = process.argv[2]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const tok = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const admin = await tok('admin@marketplace4travel.com', 'Admin@1234')
const agent = await tok('test.premiumplusapi@test.m4t')
const cases = [
  [admin, '/admin/productivity', { row: 'table tbody tr' }, 'prod-detail'],
  [admin, '/admin/productivity', { text: 'Email & staff settings' }, 'prod-settings'],
  [admin, '/admin/agents', { text: 'Manager' }, 'agents-manager'],
  [admin, '/admin/agents', { text: 'Change plan' }, 'agents-plan'],
  [admin, '/admin/bookings', { text: 'View' }, 'admin-booking'],
  [admin, '/admin/team', { text: 'Add admin' }, 'admin-team'],
  [agent, '/app/sales', { row: '[data-booking-row], table tbody tr' }, 'sales-booking'],
  [agent, '/app/staff', { text: 'Add staff login' }, 'staff-add'],
  [agent, '/app/customers', { text: 'Add customer' }, 'customer-add'],
  [agent, '/app/inventory', { sel: '[aria-label^="Seats"], [data-tip="Seats"]' }, 'inv-seats'],
  [agent, '/app/todo', { text: 'Add task' }, 'todo-add'],
  [agent, '/app/crm', { text: 'Email enquiries' }, 'crm-mailin'],
  [agent, '/app/product-requests', { text: 'New request' }, 'preq-new'],
  [agent, '/app/network', { text: 'Add agent' }, 'network-add'],
  [agent, '/app/offers', { text: 'New offer' }, 'offer-new'],
]
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
for (const vp of [{ width: 1440, height: 860 }, { width: 390, height: 844, isMobile: true }]) {
  await p.setViewport(vp)
  for (const [t, url, how, name] of cases) {
    await p.goto(B + '/about'); await p.evaluate((x) => { localStorage.setItem('m4t.token', x); localStorage.setItem('m4t.crm.view', 'board') }, t)
    await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1800)
    const opened = await p.evaluate((h) => {
      let el = null
      if (h.row) el = document.querySelector(h.row)
      if (h.sel) el = [...document.querySelectorAll(h.sel)].find((e) => e.offsetParent)
      if (h.text) el = [...document.querySelectorAll('button, a')].find((b) => b.offsetParent && b.textContent.trim().startsWith(h.text))
      if (!el) return false
      el.click(); return true
    }, how)
    await wait(1600)
    const info = await p.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].pop(); if (!d) return null
      const body = d.querySelector('[data-modal-body]') ?? d
      const wide = [...body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > d.getBoundingClientRect().right + 2 && e.offsetParent).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)).slice(0, 2)
      return { w: Math.round(d.getBoundingClientRect().width), sideways: body.scrollWidth - body.clientWidth, outside: wide, title: d.querySelector('h2')?.textContent?.slice(0, 40) }
    })
    const tag = `${vp.width}-${name}`
    console.log(tag.padEnd(24), !opened ? 'button not found' : !info ? 'NO WINDOW' : `w=${info.w} sideways=${info.sideways}${info.outside.length ? ' OUTSIDE ' + info.outside.join(' | ') : ''}  "${info.title}"`)
    if (info) await p.screenshot({ path: `${out}/pane-${tag}.png` })
  }
}
console.log('page errors', errors.slice(0, 3))
await br.close()
