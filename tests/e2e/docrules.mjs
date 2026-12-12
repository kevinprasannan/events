// Travellers' documents by product (owner, 26 Nov 2026): activity asks nothing, a domestic bus asks any ID (optional) with an ID-type drop-down
// (Aadhaar masked tick in India), a visa asks passport front + back and blocks the booking until they are added, the listing form has the
// "Documents from travellers" setting, the booking window fits a 390 px phone, no page errors. Normal API with sample data.
// Usage: node tests/e2e/docrules.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const login = async (id, pw = 'Demo@1234') => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t'), buyer = await login('test.basic@test.m4t')
const inv = (await (await fetch(B + '/api/inventory', { headers: { Authorization: 'Bearer ' + seller } })).json()).filter((i) => i.title.startsWith('ALL') && i.status === 'Active')
const activity = inv.find((i) => i.category === 'Activity'), bus = inv.find((i) => i.category === 'Bus'), visa = inv.find((i) => i.category === 'Visa')

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const as = async (tok, url, w = 1366) => {
  await p.setViewport({ width: w, height: 900, isMobile: w < 500 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'top') }, tok)
  await p.goto(B + url, { waitUntil: 'networkidle2' }); await wait(1500)
}
const clickText = (sel, re) => p.evaluate((s, r) => { const b = [...document.querySelectorAll(s)].find((x) => new RegExp(r).test(x.textContent.trim())); b?.click(); return !!b }, sel, re)
const openBooking = async () => { const ok = await clickText('main button, .mobile-dock button', '^(Book|Book now|Request|Send request|Choose)'); await wait(1200); return ok && await p.evaluate(() => !!document.querySelector('[role=dialog]')) }
const setName = (i, name) => p.evaluate((i, name) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const names = [...document.querySelectorAll('[role=dialog] input')].filter((x) => /full name/i.test(x.placeholder))
  if (names[i]) { set.call(names[i], name); names[i].dispatchEvent(new Event('input', { bubbles: true })) }
}, i, name)

// 1. Activity: nothing about documents
await as(buyer, `/app/marketplace/${activity.id}`)
check('activity: booking window opens', await openBooking())
check('activity: no document pickers, no ID number box, no rule line', await p.evaluate(() => {
  const d = document.querySelector('[role=dialog]')
  return !d.querySelector('[data-id-picker]') && !d.querySelector('[data-doc-rule]') && ![...d.querySelectorAll('input')].some((x) => /passport|ID no/i.test(x.placeholder)) && !/passport/i.test(d.textContent)
}))
await p.screenshot({ path: `${out}/docs-activity.png` })

// 2. Domestic bus: any ID (optional) with a type select (India: Aadhaar masked, PAN, driving licence, voter ID)
await as(buyer, `/app/marketplace/${bus.id}`)
check('bus: booking window opens', await openBooking())
const busInfo = await p.evaluate(() => {
  const d = document.querySelector('[role=dialog]')
  return { rule: d.querySelector('[data-doc-rule]')?.textContent, need: d.querySelector('[data-doc-rule]')?.getAttribute('data-doc-rule'),
    types: [...(d.querySelector('[data-id-type]')?.options ?? [])].map((o) => o.textContent) }
})
check('bus: "Any government ID (optional)"', busInfo.need === 'anyId' && /Any government ID \(optional\)/.test(busInfo.rule ?? ''), busInfo)
check('bus: ID type select with Passport, Aadhaar (masked), PAN card, Driving licence, Voter ID', ['Passport', 'Aadhaar (masked)', 'PAN card', 'Driving licence', 'Voter ID'].every((t) => busInfo.types.includes(t)), busInfo.types)
await p.select('[role=dialog] [data-id-type]', 'Aadhaar'); await wait(300)
check('bus: Aadhaar shows the "masked Aadhaar" tick', await p.evaluate(() => !!document.querySelector('[role=dialog] [data-aadhaar-masked]')))
await p.screenshot({ path: `${out}/docs-bus.png` })
// Phone width
await as(buyer, `/app/marketplace/${bus.id}`, 390)
await openBooking()
const wide = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('[role=dialog]')].map((d) => d.getBoundingClientRect().right)))
check('bus booking window fits a 390 px phone', wide <= 392, wide)
await p.screenshot({ path: `${out}/docs-bus-phone.png` })

// 3. Visa: passport front + back required; booking blocked until added
await as(buyer, `/app/marketplace/${visa.id}`)
check('visa: booking window opens', await openBooking())
await setName(0, 'Ravi Kumar'); await wait(1500)
const visaInfo = await p.evaluate(() => {
  const d = document.querySelector('[role=dialog]')
  const submit = [...d.querySelectorAll('button[type=submit]')].pop()
  return { need: d.querySelector('[data-doc-rule]')?.getAttribute('data-doc-rule'), mode: d.querySelector('[data-doc-rule]')?.getAttribute('data-doc-mode'),
    sides: [...d.querySelectorAll('[data-doc-side]')].map((x) => x.textContent), select: !!d.querySelector('[data-id-type]'), disabled: submit?.disabled, note: d.querySelector('[data-docs-missing-form]')?.textContent }
})
check('visa: passport front + back required (no type choice)', visaInfo.need === 'passport' && visaInfo.mode === 'required' && !visaInfo.select && visaInfo.sides.some((s) => /Passport front \*/.test(s)) && visaInfo.sides.some((s) => /Passport back \*/.test(s)), visaInfo)
check('visa: booking blocked until the passport is added', visaInfo.disabled === true && /passport front and back/.test(visaInfo.note ?? ''), visaInfo)
await p.screenshot({ path: `${out}/docs-visa.png` })

// 4. Listing form: "Documents from travellers"
await as(seller, `/app/inventory/${bus.id}`)
await wait(1000)
const form = await p.evaluate(() => {
  const s = document.querySelector('[data-doc-setting] [data-doc-need]')
  return { has: !!s, opts: [...(s?.options ?? [])].map((o) => o.textContent), mode: [...(document.querySelector('[data-doc-mode]')?.options ?? [])].map((o) => o.textContent) }
})
check('listing form: "Documents from travellers" with the product default shown', form.has && form.opts.some((o) => /Product default \(Any government ID\)/.test(o)) && form.opts.includes('Passport'), form)
check('listing form: Required at booking / Optional / Upload later', ['Required at booking', 'Optional', 'Upload later'].every((m) => form.mode.includes(m)), form.mode)
await p.select('[data-doc-mode]', 'later'); await wait(300)
check('listing form: upload later asks the days before travel', await p.evaluate(() => !!document.querySelector('[data-doc-days]')))
await p.screenshot({ path: `${out}/docs-listing-form.png`, fullPage: true })
await as(seller, `/app/inventory/${visa.id}`)
check('listing form (visa): passport required, no lower choice', await p.evaluate(() => document.querySelector('[data-doc-setting="visa"]')?.textContent.includes('passport front and back, required')))
await as(seller, `/app/inventory/${bus.id}`, 390)
check('listing form fits a 390 px phone', await p.evaluate(() => document.documentElement.scrollWidth <= 392), await p.evaluate(() => document.documentElement.scrollWidth))

check('no page errors', errors.length === 0, errors)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
