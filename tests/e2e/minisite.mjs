// Mini-sites on screen (2 Dec 2026): a bus-routes product site and an event site made through the API, then opened at /e/{address} on
// desktop and phone (hero, countdown, notice board, routes / timetable, booking link to the seller's own site, no sideways scroll), the
// agency's editor and Admin → Mini-sites. Cleans up after itself. Normal API with sample data.
// Usage: node tests/e2e/minisite.mjs <outDir> [base]
import puppeteer from 'puppeteer-core'
const out = process.argv[2] || '.', B = process.argv[3] || process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const H = { 'Content-Type': 'application/json' }
const login = async (i, p) => (await (await fetch(B + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ identifier: i, password: p }) })).json()).token
const seller = await login('test.premiumplusapi@test.m4t', 'Demo@1234'), admin = await login('admin@marketplace4travel.com', 'Admin@1234')
const S = { ...H, Authorization: 'Bearer ' + seller }
// room for the test's own sites next to the sample ones (put back at the end)
const A = { ...H, Authorization: 'Bearer ' + admin }
const S0 = (await (await fetch(B + '/api/admin/mini-sites', { headers: A })).json()).settings
await fetch(B + '/api/admin/mini-sites/settings', { method: 'PUT', headers: A, body: JSON.stringify({ ...S0, maxSites: Math.max(S0.maxSites, 20), eventPrice: 0, productMonthly: 0 }) })
const api = async (m, p, b) => { const r = await fetch(B + '/api' + p, { method: m, headers: S, body: b ? JSON.stringify(b) : undefined }); return { st: r.status, j: await r.json().catch(() => null) } }
const picks = (await api('GET', '/mini-sites/listings')).j.filter((p) => p.status === 'Active')
const buses = picks.filter((p) => p.category === 'Bus'), tour = picks.find((p) => p.category === 'Activity' || p.category === 'Sightseeing')
const stamp = String(Date.now()).slice(-6)
const busSite = (await api('POST', '/mini-sites', {
  kind: 'Product', template: 'auto', slug: `nilgiri-bus-${stamp}`, title: 'Nilgiri Express Buses', tagline: 'Daily AC sleepers across Tamil Nadu and Kerala', primaryColor: '#0b6e4f', accentColor: '#f59e0b',
  contactPhone: '+91 90000 00002', whatsApp: '+91 90000 00002',
  listings: [...buses.map((b, i) => ({ id: b.id, mode: i === 0 ? 'site' : 'redirect', url: i === 0 ? null : 'https://example.com/book' }))],
  notices: [{ title: 'Ghat road closed after 20:00 on 5 Dec', text: 'Night buses leave 1 hour earlier.', level: 'urgent' }, { title: 'New boarding point at Ooty bus stand', level: 'info' }],
  content: { highlights: [{ icon: '🛏️', title: 'AC sleepers', text: 'Clean, on time' }, { icon: '📍', title: 'Live tracking', text: 'Share with family' }, { icon: '💺', title: 'Pick your seat', text: 'Lower, upper, ladies' }],
    faqs: [{ q: 'Can I change my seat?', a: 'Yes, up to 6 hours before departure.' }], infos: [{ title: 'Luggage', text: '2 bags per passenger.' }] },
})).j.site
await api('POST', `/mini-sites/${busSite.id}/status`, { status: 'Live' })
const start = new Date(Date.now() + 9 * 86400000)
const evSite = (await api('POST', '/mini-sites', {
  kind: 'Event', template: 'event', slug: `kumbh-${stamp}`, title: 'Kumbh Mela 2027 · Stays & Transfers', tagline: 'Tent stays, transfers and guided Sangam visits', eventStart: start.toISOString().slice(0, 16), eventEnd: new Date(start.getTime() + 3 * 86400000).toISOString().slice(0, 16),
  venueName: 'Triveni Sangam', venueAddress: 'Prayagraj, Uttar Pradesh', primaryColor: '#7c2d12', accentColor: '#ea580c', listings: tour ? [{ id: tour.id, mode: 'site' }] : [],
  notices: [{ title: 'Shahi Snan: roads closed from 03:00', text: 'Walk from Gate 4; shuttles every 10 minutes.', level: 'urgent', pinned: true }],
  content: { schedule: [{ day: 'Day 1', time: '04:00', title: 'Shahi Snan (royal bath)' }, { day: 'Day 1', time: '18:30', title: 'Ganga aarti' }, { day: 'Day 2', time: '09:00', title: 'Akhara visits' }],
    infos: [{ title: 'What to carry', text: 'ID card, warm clothes, a torch.' }], faqs: [{ q: 'Is the tent heated?', a: 'Yes, every tent has a heater.' }] },
})).j.site
await api('POST', `/mini-sites/${evSite.id}/status`, { status: 'Live' })

const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const errs = []
try {
  for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
    const p = await br.newPage(); p.on('pageerror', (e) => errs.push(e.message))
    await p.setViewport({ width: w, height: h, isMobile: w < 500 })
    await p.goto(`${B}/e/${busSite.slug}`, { waitUntil: 'networkidle2' }); await wait(1500)
    const bus = await p.evaluate(() => ({
      tpl: document.querySelector('[data-mini-home]')?.getAttribute('data-mini-template'), urgent: document.querySelector('[data-mini-urgent]')?.textContent ?? '',
      routes: document.querySelectorAll('[data-mini-routes] article').length, notices: document.querySelectorAll('[data-mini-notice]').length,
      redirect: document.querySelectorAll('[data-mini-action="redirect"]').length, site: document.querySelectorAll('[data-mini-action="site"]').length,
      highlights: document.querySelectorAll('[data-mini-highlights] > div').length, wide: document.documentElement.scrollWidth,
    }))
    check(`${tag}: bus site uses the routes template`, bus.tpl === 'bus' && bus.routes === buses.length, bus)
    check(`${tag}: urgent notice bar + notice board`, bus.urgent.includes('Ghat road') && bus.notices === 2, bus)
    check(`${tag}: book here + "book on our website" buttons`, bus.site === 1 && bus.redirect === buses.length - 1, bus)
    check(`${tag}: no sideways scroll`, bus.wide <= w + 2, bus.wide)
    await p.screenshot({ path: `${out}/minisite-bus-${tag}.png`, fullPage: true })
    const [tt] = await p.$$('xpath/.//button[normalize-space(.)="Timetable"]')
    if (tt) { await tt.click(); await wait(500) }
    check(`${tag}: timetable view`, !!(await p.$('[data-mini-timetable]')))

    await p.goto(`${B}/e/${evSite.slug}`, { waitUntil: 'networkidle2' }); await wait(1500)
    const ev = await p.evaluate(() => ({
      tpl: document.querySelector('[data-mini-home]')?.getAttribute('data-mini-template'), countdown: !!document.querySelector('[data-mini-countdown]'),
      sched: document.querySelectorAll('[data-mini-schedule] li').length, venue: !!document.querySelector('[data-mini-venue]'), faq: document.querySelectorAll('[data-mini-faq] details').length,
      wide: document.documentElement.scrollWidth,
    }))
    check(`${tag}: event site: countdown, schedule, venue, FAQ`, ev.tpl === 'event' && ev.countdown && ev.sched === 3 && ev.venue && ev.faq === 1, ev)
    check(`${tag}: event site no sideways scroll`, ev.wide <= w + 2, ev.wide)
    await p.screenshot({ path: `${out}/minisite-event-${tag}.png`, fullPage: true })
    await p.close()
  }
  // a listing that books on the seller's own website: its page offers the link instead of the booking box
  if (buses.length > 1) {
    const p = await br.newPage(); p.on('pageerror', (e) => errs.push(e.message)); await p.setViewport({ width: 1440, height: 900 })
    await p.goto(`${B}/e/${busSite.slug}/item/${buses[1].id}`, { waitUntil: 'networkidle2' }); await wait(1500)
    check('item page of a "book on my website" listing shows the link', (await p.$eval('[data-mini-book-alt]', (e) => e.getAttribute('data-mini-book-alt')).catch(() => null)) === 'redirect')
    await p.close()
  }
  // the agency's editor + admin
  const a = await br.newPage(); a.on('pageerror', (e) => errs.push(e.message)); await a.setViewport({ width: 1440, height: 900 })
  await a.goto(B + '/', { waitUntil: 'domcontentloaded' }); await a.evaluate((x) => localStorage.setItem('m4t.token', x), seller)
  await a.goto(`${B}/app/mini-sites`, { waitUntil: 'networkidle2' }); await wait(1200)
  check('Mini-sites page lists the sites', (await a.$$('[data-mini-row]')).length >= 2)
  await a.screenshot({ path: `${out}/minisite-list.png` })
  await a.goto(`${B}/app/mini-sites/${evSite.id}`, { waitUntil: 'networkidle2' }); await wait(1200)
  check('editor opens with the templates', (await a.$$('[data-template]')).length === 9)
  const [lt] = await a.$$('xpath/.//*[@role="tab" and starts-with(normalize-space(.), "Notices")] | .//button[starts-with(normalize-space(.), "Notices")]')
  if (lt) { await lt.click(); await wait(400) }
  check('notices editor', !!(await a.$('[data-mini-notices-editor]')))
  await a.screenshot({ path: `${out}/minisite-editor.png` })
  await a.evaluate((x) => localStorage.setItem('m4t.token', x), admin)
  await a.goto(`${B}/admin/mini-sites`, { waitUntil: 'networkidle2' }); await wait(1200)
  check('Admin → Mini-sites lists them', (await a.$$('[data-admin-mini] .card')).length >= 2)
  await a.screenshot({ path: `${out}/minisite-admin.png` })
} finally {
  await api('DELETE', `/mini-sites/${busSite.id}`); await api('DELETE', `/mini-sites/${evSite.id}`)
  await fetch(B + '/api/admin/mini-sites/settings', { method: 'PUT', headers: A, body: JSON.stringify(S0) })
  await br.close()
}
check('no page errors', errs.length === 0, errs.slice(0, 3))
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
