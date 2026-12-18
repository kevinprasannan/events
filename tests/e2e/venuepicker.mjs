// Add an event: the venue is asked once (Basics: City + Venue + a map). "Find on map" places the pin (Google when set up, else
// OpenStreetMap; needs the internet), a click on the map moves it, the Details step has no second Venue box and the seating designer
// shows the Basics venue instead of its own boxes. A saved event keeps the pin, so its page shows the location map.
// Run on a normally started API with sample data. Usage: node tests/e2e/venuepicker.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const token = (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'networkapi@eventgaruda.com', password: 'Demo@1234' }) })).json()).token
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const typeInto = (p, label, value) => p.evaluate((label, value) => {
  const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().replace('*', '').trim().startsWith(label))
  const i = l && (l.querySelector('input') || l.parentElement.querySelector('input'))
  if (!i) return false
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, value)
  i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('blur', { bubbles: true })); return true
}, label, value)
try {
  const p = await br.newPage(); const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewport({ width: 1366, height: 900 })
  await p.goto(B + '/about', { waitUntil: 'networkidle2' })
  await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.token', t) }, token)
  await p.goto(B + '/app/inventory/new', { waitUntil: 'networkidle2' }); await wait(1500)
  check('Basics has the venue map', !!(await p.$('[data-venue-picker] [data-venue-map] .leaflet-container, [data-venue-map].leaflet-container')))
  await typeInto(p, 'City', 'Mumbai'); await typeInto(p, 'Venue', 'Gateway of India'); await wait(300)
  await p.click('[data-venue-find]')
  await p.waitForFunction(() => /Pin: /.test(document.querySelector('[data-venue-coords]')?.textContent ?? '') || document.querySelector('[data-venue-picker] .text-red-700, [data-venue-picker] [role=alert]'), { timeout: 20000 }).catch(() => {})
  const found = await p.$eval('[data-venue-coords]', (e) => e.textContent)
  const m = /Pin: ([\d.-]+), ([\d.-]+)/.exec(found)
  check('Find on map placed the pin near Mumbai', !!m && Math.abs(Number(m[1]) - 18.92) < 0.3 && Math.abs(Number(m[2]) - 72.83) < 0.3, found)
  const box = await (await p.$('[data-venue-map]')).boundingBox()
  await p.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3); await wait(400)
  const moved = await p.$eval('[data-venue-coords]', (e) => e.textContent)
  check('a click on the map moves the pin', /Pin: /.test(moved) && moved !== found, { found, moved })
  const labels = await p.$$eval('label', (ls) => ls.map((l) => l.textContent.trim().replace('*', '').trim()))
  check('only one Venue box on the form', labels.filter((t) => t === 'Venue').length === 1, labels.filter((t) => /Venue/.test(t)))
  const seat = await p.$('[data-tour="inv-event"] input[type=checkbox]')
  if (seat) { await seat.click(); await wait(500) }
  check('seating designer shows the Basics venue, no own Venue name / Latitude boxes',
    !!(await p.$('[data-venue-from-basics]')) && !(await p.$$eval('label', (ls) => ls.some((l) => /^(Venue name|Latitude|Longitude)/.test(l.textContent.trim())))))
  await p.screenshot({ path: `${out}/venuepicker.png`, fullPage: false })
  // Saving keeps the pin in the event, so the event page has its map: edit the sample comedy event through the API like the form does.
  const mine = await (await fetch(B + '/api/inventory', { headers: H })).json()
  const ev = (mine.items ?? mine).find((i) => i.category === 'Event' && i.event)
  check('an own seated event to look at', !!ev)
  if (ev) {
    await p.goto(`${B}/app/inventory/${ev.id}`, { waitUntil: 'networkidle2' }); await wait(1500)
    check('edit form opens with the venue filled', await p.evaluate(() => [...document.querySelectorAll('label')].some((l) => /^Venue\b/.test(l.textContent.trim()) && ((l.querySelector('input') || l.parentElement.querySelector('input'))?.value ?? '').length > 0)))
    await p.evaluate(() => document.querySelector('[data-venue-map]').scrollIntoView({ block: 'center' })); await wait(300)
    const b2 = await (await p.$('[data-venue-map]')).boundingBox()
    await p.mouse.click(b2.x + b2.width * 0.6, b2.y + b2.height * 0.55); await wait(400)
    const pin = /Pin: ([\d.-]+), ([\d.-]+)/.exec(await p.$eval('[data-venue-coords]', (e) => e.textContent))
    const saveBtn = await p.evaluateHandle(() => [...document.querySelectorAll('button')].find((x) => /^Save changes$/.test(x.textContent.trim())))
    await saveBtn.click(); await wait(2500)
    const after = await (await fetch(`${B}/api/inventory/${ev.id}`, { headers: H })).json()
    check('saved: the pin is in the listing and in the seating designer', !!pin && Math.abs(Number(after.attributes?.latitude) - Number(pin[1])) < 1e-4 && Math.abs(Number(after.event?.latitude) - Number(pin[1])) < 1e-4 && Math.abs(Number(after.event?.longitude) - Number(pin[2])) < 1e-4,
      { pin: pin?.slice(1), attrs: [after.attributes?.latitude, after.attributes?.longitude], event: [after.event?.latitude, after.event?.longitude] })
    check('saved: the designer venue name is the Basics venue', after.event?.venueName === after.destination, [after.event?.venueName, after.destination])
  }
  check('no page errors', errors.length === 0, errors)
} finally { await br.close() }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK'); process.exit(fails.length ? 1 : 0)
