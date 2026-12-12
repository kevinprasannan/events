// One date / time format everywhere (owner, 28 Nov 2026: "date time format dd MMM yyyy and time need to be 24 hours"): checks the rule in
// lib/dateFormat.ts in a real browser page. Usage: node tests/e2e/dateformat.mjs   (API on 5082)
import puppeteer from 'puppeteer-core'
const B = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage(); await p.goto(B + '/about', { waitUntil: 'networkidle2' })
const r = await p.evaluate(() => {
  const d = new Date(2026, 8, 5, 19, 35)   // 5 Sep 2026, 19:35 local
  return {
    dayMonth: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
    full: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }),
    dt: d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    plain: d.toLocaleString(), plainDate: d.toLocaleDateString(),
    month: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
    week: d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }),
    pm: new Date(2026, 10, 28, 9, 5).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    number: (1234567).toLocaleString('en-IN'),
  }
})
check('day + month gets the year: 05 Sep 2026', r.dayMonth === '05 Sep 2026', r.dayMonth)
check('long month becomes 3 letters: 05 Sep 2026', r.full === '05 Sep 2026', r.full)
check('date + time, 24-hour: 05 Sep 2026, 19:35', r.dt === '05 Sep 2026, 19:35', r.dt)
check('time alone is 24-hour: 19:35', r.time === '19:35', r.time)
check('morning time keeps two digits: 09:05', r.pm === '09:05', r.pm)
check('no options: 05 Sep 2026, 19:35 / 05 Sep 2026', r.plain === '05 Sep 2026, 19:35' && r.plainDate === '05 Sep 2026', [r.plain, r.plainDate])
check('month labels stay whole: September 2026', r.month === 'September 2026', r.month)
check('with a weekday: Sat 05 Sep 2026', /^Sat,? 05 Sep 2026$/.test(r.week), r.week)
check('numbers untouched (Indian grouping)', r.number === '12,34,567', r.number)
await br.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
