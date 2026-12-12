// Browser test: Website (CMS). The public pages look as before (original content); the admin edits the home hero, saves a draft,
// previews it, publishes, adds a block, restores history; header & footer edits; phone widths. Run on fresh demo data.
import puppeteer from 'puppeteer-core'
import { autoAccept } from './_autodialog.mjs'
const BASE = 'http://127.0.0.1:5082'
const out = process.argv[2] ?? '.'
const errors = []
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.setViewport({ width: 1366, height: 900 })
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
await autoAccept(page)  // the app's own dialogs (24 Nov 2026)
const shot = (n, full = false) => page.screenshot({ path: `${out}/${n}.png`, fullPage: full })
const waitText = (t, timeout = 15000, p = page) => p.waitForFunction((x) => document.body.textContent.includes(x), { timeout }, t)
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { console.log('FAIL', name, e.message); errors.push(name); await shot(`fail-${name.replace(/\W+/g, '_')}`) } }
const clickText = (sel, text) => page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)); if (!el) throw new Error(`no ${s} "${t}"`); el.click() }, sel, text)
// A visitor (no login) in a separate, clean browser context.
const visitor = async (path) => { const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1366, height: 900 }); await p.goto(BASE + path, { waitUntil: 'networkidle0' }); return { p, ctx } }
const token = (await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'admin@marketplace4travel.com', password: 'Admin@1234' }) })).json()).token
async function asAdmin(path) {
  await page.goto(BASE + '/about', { waitUntil: 'networkidle0' })
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem('m4t.menuLayout', 'side'); localStorage.setItem('m4t.token', t) }, token)
  await page.goto(BASE + path, { waitUntil: 'networkidle0' })
}
const setInput = (labelStart, value, scope = 'body') => page.evaluate((l, v, sc) => {
  const lab = [...document.querySelector(sc).querySelectorAll('label')].find((x) => x.textContent.trim().toLowerCase().startsWith(l.toLowerCase()) && (x.htmlFor || x.querySelector('input,textarea')))
  const el = lab.htmlFor ? document.getElementById(lab.htmlFor) : lab.querySelector('input,textarea')
  Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, labelStart, value, scope)

await step('public pages show the original content (nothing published yet)', async () => {
  const { p, ctx } = await visitor('/')
  for (const t of ["Welcome to India's first professional marketplace", 'How it works', 'Why choose us', 'Grow your status', 'Where the world meets you', 'Practice']) await waitText(t, 15000, p)
  await p.screenshot({ path: `${out}/cms-home-original.png` })
  for (const [path, t] of [['/about', 'About us'], ['/contact', 'Send message'], ['/become-an-agent', 'Create agent account'], ['/terms', 'This page is a placeholder']]) {
    await p.goto(BASE + path, { waitUntil: 'networkidle0' }); await waitText(t, 15000, p)
  }
  await ctx.close()
})
await step('admin: Website (CMS) lists the pages; open Home', async () => {
  await asAdmin('/admin/website')
  await waitText('Header, footer & contact'); await waitText('Become an Agent')
  await shot('cms-pages')
  await page.evaluate(() => [...document.querySelectorAll('tr')].find((r) => r.textContent.includes('Home') && r.textContent.includes('/'))?.click())
  await waitText('Page settings'); await waitText('Hero banner')
})
await step('edit the hero title, save draft; visitors still see the old title', async () => {
  await page.evaluate(() => [...document.querySelectorAll('button[aria-expanded]')].find((b) => b.textContent.includes('Hero banner')).click())
  await waitText('Background picture')
  await setInput('Title', 'Buy and sell travel with agents everywhere', 'div.rounded-xl.border-brand')
  await waitText('Unsaved changes')
  await clickText('button', 'Save draft')
  await waitText('Draft saved')
  await shot('cms-editor')
  const { p, ctx } = await visitor('/')
  await waitText('Welcome to India', 15000, p)
  if (await p.evaluate(() => document.body.textContent.includes('Buy and sell travel with agents everywhere'))) throw new Error('draft visible to visitors')
  await ctx.close()
})
await step('preview shows the draft with a banner', async () => {
  await page.goto(BASE + '/?preview=1', { waitUntil: 'networkidle0' })
  await waitText('Preview of the draft'); await waitText('Buy and sell travel with agents everywhere')
  await shot('cms-preview')
})
await step('publish: visitors see the new title', async () => {
  await page.goto(BASE + '/admin/website?page=home', { waitUntil: 'networkidle0' })
  await waitText('Page settings')
  await clickText('button', 'Publish')
  await waitText('Published: visitors see it now')
  const { p, ctx } = await visitor('/')
  await waitText('Buy and sell travel with agents everywhere', 15000, p)
  await ctx.close()
})
await step('add a Questions & answers block at the end and publish', async () => {
  await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Add block').pop().click())
  await page.waitForSelector('[role=dialog]')
  await clickText('[role=dialog] button', 'Questions & answers')
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'A question?'), { timeout: 10000 })
  await clickText('button', 'Publish')
  await waitText('Published: visitors see it now')
  const { p, ctx } = await visitor('/')
  await waitText('A question?', 15000, p)
  await ctx.close()
})
await step('history: restore the first version and publish (original hero title back)', async () => {
  await clickText('button', 'History')
  await page.waitForSelector('[role=dialog]')
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] li')].length >= 2, { timeout: 10000 })
  await page.evaluate(() => { const li = [...document.querySelectorAll('[role=dialog] li')]; li[li.length - 1].querySelector('button').click() })
  await waitText('Version restored')
  await clickText('button', 'Publish')
  await waitText('Published: visitors see it now')
  const { p, ctx } = await visitor('/')
  await waitText('Buy and sell travel with agents everywhere', 15000, p) // version 1 = the first publish (new title, no FAQ)
  if (await p.evaluate(() => document.body.textContent.includes('A question?'))) throw new Error('FAQ still there after restoring version 1')
  await ctx.close()
})
await step('header, footer & contact: announcement and phone', async () => {
  await page.goto(BASE + '/admin/website?tab=site&page=_site', { waitUntil: 'networkidle0' })
  await waitText('Contact details')
  await setInput('Phone', '9000077777')
  await setInput('Announcement bar', 'New: JCP series fares are live')
  await clickText('button', 'Publish')
  await waitText('Published: visitors see it now')
  const { p, ctx } = await visitor('/contact')
  await waitText('New: JCP series fares are live', 15000, p); await waitText('9000077777', 15000, p)
  await p.screenshot({ path: `${out}/cms-contact.png` })
  await ctx.close()
})
await step('phone: home and the editor fit 390 px', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(BASE + '/admin/website?page=home', { waitUntil: 'networkidle0' })
  await waitText('Page settings')
  let w = await page.evaluate(() => document.documentElement.scrollWidth)
  await shot('cms-editor-phone')
  if (w > 392) throw new Error(`editor is ${w}px wide`)
  const { p, ctx } = await visitor('/')
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await p.reload({ waitUntil: 'networkidle0' })
  w = await p.evaluate(() => document.documentElement.scrollWidth)
  await ctx.close()
  if (w > 392) throw new Error(`home is ${w}px wide`)
})

await browser.close()
console.log(errors.length ? `\n${errors.length} problem(s):\n` + errors.join('\n') : '\nALL OK')
process.exit(errors.length ? 1 : 0)
