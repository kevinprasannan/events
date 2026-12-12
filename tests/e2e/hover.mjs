// Portal & admin hover system (22 Nov 2026): rows, buttons, nav, tabs, drop-downs, inputs, tooltips; none of it on touch
// screens, no movement with "reduce motion", the public website untouched. Usage: node tests/e2e/hover.mjs   (API on 5082)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const token = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token

async function open(path, { layout = 'side', touch = false, reduced = false } = {}) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport(touch ? { width: 1280, height: 900, isMobile: true, hasTouch: true } : { width: 1440, height: 900 })
  if (reduced) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
  await page.evaluate((t, l) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', l) }, token, layout)
  await page.goto(BASE + path, { waitUntil: 'networkidle2' })
  await wait(400)
  return { page, errors }
}
const style = (page, sel, prop) => page.$eval(sel, (e, p) => getComputedStyle(e)[p], prop)

// ---- Agents list (the screen in the request) ----
{
  const { page, errors } = await open('/admin/agents')
  await page.waitForSelector('.table tbody tr')
  const rowBg = await style(page, '.table tbody tr', 'backgroundColor')
  await page.hover('.table tbody tr'); await wait(300)
  check('table row highlights on hover', (await style(page, '.table tbody tr', 'backgroundColor')) !== rowBg, rowBg)
  const btn = '.table tbody tr .hx-btn'
  check('buttons ease (150–250 ms)', /0\.2s/.test(await style(page, btn, 'transitionDuration')), await style(page, btn, 'transitionDuration'))
  await page.hover(btn); await wait(300)
  const tf = await style(page, btn, 'transform')
  const scale = tf === 'none' ? 1 : Number(tf.match(/matrix\(([^,]+)/)[1])
  check('button grows at most 2% with a shadow', scale > 1 && scale <= 1.0201 && (await style(page, btn, 'boxShadow')) !== 'none', { tf, scale })
  await page.focus('input.input'); await wait(250)
  check('input focus ring', (await style(page, 'input.input', 'boxShadow')) !== 'none')
  check('active sidebar item has its indicator bar', await page.$eval('.hx-nav-side[aria-current="page"]', (e) => getComputedStyle(e, '::before').transform !== 'matrix(1, 0, 0, 0, 0, 0)'))
  await page.hover('.hx-nav-side:not([aria-current="page"])'); await wait(300)
  check('sidebar item: icon turns brand on hover', (await page.$eval('.hx-nav-side:not([aria-current="page"]):hover > svg', (e) => getComputedStyle(e).color)) === 'rgb(92, 45, 145)')
  await page.hover('.hx-tip'); await wait(250)
  check('bell / to-do: tooltip on hover', (await page.$eval('.hx-tip:hover', (e) => getComputedStyle(e, '::after').opacity)) === '1')
  check('agents page: no errors', errors.length === 0, errors)
  await page.close()
}

// ---- Tabs (Admin → Escalation) ----
{
  const { page, errors } = await open('/admin/escalation')
  await page.waitForSelector('[role="tab"]')
  const tabs = await page.$$('[role="tab"]')
  const line = (i) => page.evaluate((e) => getComputedStyle(e, '::after').transform, tabs[i])
  check('tabs: underline under the active tab only', (await line(0)) === 'matrix(1, 0, 0, 1, 0, 0)' && (await line(1)) !== 'matrix(1, 0, 0, 1, 0, 0)', [await line(0), await line(1)])
  await tabs[1].click(); await wait(400)
  const t2 = await page.$$('[role="tab"]')
  check('tabs: the underline moves to the clicked tab', (await page.evaluate((e) => e.getAttribute('aria-selected'), t2[1])) === 'true'
    && (await page.evaluate((e) => getComputedStyle(e, '::after').transform, t2[1])) === 'matrix(1, 0, 0, 1, 0, 0)')
  check('escalation page: no errors', errors.length === 0, errors)
  await page.close()
}

// ---- Top menu: drop-down fades in ----
{
  const { page } = await open('/admin/agents', { layout: 'top' })
  const menu = (await page.$$('button[aria-expanded]'))[0]
  await menu.hover(); await wait(60)
  check('top menu drop-down fades and slides in', (await page.$eval('.hx-pop', (e) => getComputedStyle(e).animationName)) === 'hx-pop')
  await page.close()
}

// ---- Touch screens: no hover effects ----
{
  const { page } = await open('/admin/agents', { touch: true })
  await page.waitForSelector('.table tbody tr .hx-btn')
  await page.hover('.table tbody tr .hx-btn'); await wait(300)
  check('touch screen: buttons do not grow on hover', (await style(page, '.table tbody tr .hx-btn', 'transform')) === 'none')
  await page.close()
}

// ---- Reduce motion: colours still change, nothing moves ----
{
  const { page } = await open('/admin/agents', { reduced: true })
  await page.waitForSelector('.table tbody tr .hx-btn')
  await page.hover('.table tbody tr .hx-btn'); await wait(300)
  check('reduce motion: buttons do not move', (await style(page, '.table tbody tr .hx-btn', 'transform')) === 'none')
  await page.close()
}

// ---- The public website keeps its own look ----
{
  const page = await browser.newPage()
  await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
  check('public website: not part of the portal hover system', !(await page.$('.m4t-app')))
  await page.close()
}

await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
