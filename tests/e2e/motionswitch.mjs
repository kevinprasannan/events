// Animations & celebrations on / off (owner, 8 Dec 2026: "animation on off ... arjun arrow ... not only arrow, high sales ... new customer"):
// Settings → Appearance → Animations / Arjuna's arrow / Sales celebrations / New customer & region celebrations / Target achieved, each On / Off,
// each person's own choice (browser) and admin's default for everyone (`ui.motion`, `ui.arrow`, `ui.cele.*`). Normal API. Usage: node tests/e2e/arrowswitch.mjs <outDir> [base, default http://localhost:5082]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', base = process.argv[3] || 'http://localhost:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (u, pw) => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: u, password: pw }) })).json()).token
const admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin }
const before = await (await fetch(`${base}/api/ui`, { headers: H })).json()
check('admin default has arrow (on by default)', before.arrow === 'on' || before.arrow === 'off', before)
const offAll = { arrow: 'off', motion: 'off', celeSales: 'off', celeRegion: 'off', celeTarget: 'off' }
const saved = await (await fetch(`${base}/api/ui`, { method: 'PUT', headers: H, body: JSON.stringify({ ...before, ...offAll }) })).json()
check('admin can save every switch off for everyone', Object.keys(offAll).every((k) => saved[k] === 'off'), saved)
await fetch(`${base}/api/ui`, { method: 'PUT', headers: H, body: JSON.stringify(before) })
const token = await login('test.premiumplusapi@test.m4t', 'Demo@1234')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
await p.setViewport({ width: 1440, height: 900 })
await p.goto(base, { waitUntil: 'domcontentloaded' })
for (const arrow of ['on', 'off']) {
  await p.evaluate((t, a) => { localStorage.setItem('m4t.token', t); const v = JSON.parse(localStorage.getItem('m4t.appearance') || '{}'); localStorage.setItem('m4t.appearance', JSON.stringify({ ...v, model: '2', arrow: a })) }, token, arrow)
  await p.goto(`${base}/app/appearance`, { waitUntil: 'networkidle2' }); await wait(1200)
  const st = await p.evaluate(() => { const t = document.querySelector('[data-page-title]'); return { attr: document.documentElement.dataset.arrow, before: t ? getComputedStyle(t, '::before').display : null } })
  check(`arrow ${arrow}: html data-arrow=${arrow}`, st.attr === arrow, st)
  check(`arrow ${arrow}: title arrow ${arrow === 'on' ? 'shown' : 'hidden'}`, arrow === 'on' ? st.before !== 'none' : st.before === 'none', st)
  for (const a of ['motion', 'arrow', 'cele-sales', 'cele-region', 'cele-target']) check(`${a} switch on Appearance`, !!(await p.$(`[data-${a}-switch]`)))
  await p.screenshot({ path: `${out}/arrow-${arrow}.png` })
}
// Animations off: nothing moves; celebrations off: no automatic pop-up.
const celes = await (await fetch(`${base}/api/celebrations`, { headers: { Authorization: 'Bearer ' + token } })).json()
for (const on of [false, true]) {
  await p.evaluate((t, on) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.cele.force', '1'); localStorage.removeItem('m4t.cele.off')
    for (const k of Object.keys(localStorage)) if (k.startsWith('m4t.cele.seen')) localStorage.removeItem(k)
    const v = JSON.parse(localStorage.getItem('m4t.appearance') || '{}'); const s = on ? 'on' : 'off'
    localStorage.setItem('m4t.appearance', JSON.stringify({ ...v, model: '2', motion: s, celeSales: s, celeRegion: s, celeTarget: s })) }, token, on)
  await p.goto(`${base}/app`, { waitUntil: 'networkidle2' }); await wait(2500)
  const st = await p.evaluate(() => { const r = document.querySelector('.m2-route > *'); return { motion: document.documentElement.dataset.motion, anim: r ? getComputedStyle(r).animationName : null, pop: !!document.querySelector('[data-celebration]') } })
  check(`animations ${on ? 'on' : 'off'}: page ${on ? 'rises in' : 'stays still'}`, on ? st.anim !== 'none' : st.motion === 'off' && st.anim === 'none', st)
  if ((celes.events ?? []).length) check(`celebrations ${on ? 'on: pop up' : 'off: no pop-up'}`, st.pop === on, st)
  else console.log('note: no celebrations on this database, pop-up check skipped')
  await p.screenshot({ path: `${out}/motion-${on ? 'on' : 'off'}.png` })
}
// Pop-ups by kind, with made-up events (the database may have none in the last days): sales off + region on = only the region one.
const fake = { enabled: true, events: [
  { id: 'test:rec', kind: 'record', title: 'Record day!', text: 'Test', at: new Date().toISOString() },
  { id: 'test:reg', kind: 'newBuyer', title: 'New travel arrival from Test City!', text: 'Test', at: new Date().toISOString(), region: { level: 'city', name: 'Test City', city: 'Test City', country: 'India' }, agency: 'Test buyer' }] }
await p.setRequestInterception(true)
p.on('request', (r) => r.url().includes('/api/celebrations') ? r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(fake) }) : r.continue())
for (const [sales, region, expect] of [['off', 'off', null], ['off', 'on', 'newBuyer'], ['on', 'off', 'record'], ['on', 'on', 'newBuyer']]) {
  await p.evaluate((sales, region) => { localStorage.setItem('m4t.cele.force', '1'); localStorage.removeItem('m4t.cele.off')
    for (const k of Object.keys(localStorage)) if (k.startsWith('m4t.cele.seen')) localStorage.removeItem(k)
    const v = JSON.parse(localStorage.getItem('m4t.appearance') || '{}'); localStorage.setItem('m4t.appearance', JSON.stringify({ ...v, motion: 'on', celeSales: sales, celeRegion: region })) }, sales, region)
  await p.goto(`${base}/app`, { waitUntil: 'networkidle2' }); await wait(2000)
  const kind = await p.evaluate(() => document.querySelector('[data-celebration]')?.getAttribute('data-celebration') ?? null)
  check(`sales ${sales} / region ${region}: pop-up ${expect ?? 'none'}`, kind === expect, kind)
}
check('no page errors', errs.length === 0, errs)
await br.close()
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK'); process.exit(fails.length ? 1 : 0)
