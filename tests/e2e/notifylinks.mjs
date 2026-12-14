// New-message notifications open the conversation itself (owner, 23 Nov 2026: "notification new message difficult to connect ... redirect").
// Usage: node tests/e2e/notifylinks.mjs [outDir]   (API on 5082)
import puppeteer from 'puppeteer-core'
const BASE = process.env.BASE || 'http://127.0.0.1:5082'
const out = process.argv[2] || '.'
const fails = []
const check = (n, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + n + (ok ? '' : `  -> ${JSON.stringify(info)}`)); if (!ok) fails.push(n) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, t, b) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return [r.status, await r.json().catch(() => null)] }
const tok = async (i, p = 'Demo@1234') => (await api('POST', '/auth/login', null, { identifier: i, password: p }))[1]?.token

const buyer = await tok('buyer@eventgaruda.com'); const admin = await tok('admin@eventgaruda.com', 'Admin@1234')
const trips = (await api('GET', '/bookings?scope=trips', buyer))[1]
const list = Array.isArray(trips) ? trips : trips?.items ?? []
const bk = list.find((b) => b.source === 'Network')
check('a buyer booking to chat on', !!bk, list.length)
const sellerEmail = { 'Coastal Beach Festivals': 'coastal@eventgaruda.com', 'Skyline Live Events': 'skyline@eventgaruda.com', 'Himalaya Concerts': 'himalaya@eventgaruda.com', 'City Shows & Tickets': 'cityshows@eventgaruda.com', 'Desert Rose Events': 'desert@eventgaruda.com' }[bk?.counterparty?.agencyName]
const seller = sellerEmail ? await tok(sellerEmail) : null
const [st] = await api('POST', `/chat/Booking/${bk.id}`, buyer, { body: 'Please confirm the pickup time.', attachmentUrl: null })
check('buyer sends a booking message', st === 200, st)
const notes = (await api('GET', '/notifications?take=20', seller))[1]
const n = (notes?.items ?? notes ?? []).find((x) => x.type === 'chat.message')
check('seller alert links to the booking chat', n && n.link === `/app/sales?booking=${bk.id}&chat=1`, n?.link)

const [st2] = await api('POST', '/chat/Support/0', buyer, { body: 'Need help with my plan', attachmentUrl: null })
const an = ((await api('GET', '/notifications?take=20', admin))[1]?.items ?? []).find((x) => x.type === 'chat.support')
check('admin alert links to the conversation in the admin inbox', st2 === 200 && an && /^\/admin\/escalation\?tab=chats&chat=(Support|Booking|Complaint)-\d+$/.test(an.link), an?.link)

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
async function open(token, path) {
  const page = await browser.newPage(); const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(BASE + '/about', { waitUntil: 'networkidle2' })
  await page.evaluate((t) => { localStorage.setItem('m4t.token', t); localStorage.setItem('m4t.menuLayout', 'side') }, token)
  await page.goto(BASE + path, { waitUntil: 'networkidle2' }); await wait(1500)
  return { page, errors }
}
if (n) {
  const { page, errors } = await open(seller, n.link)
  const r = await page.evaluate((ref) => {
    const chat = document.getElementById('booking-chat'); const box = chat?.getBoundingClientRect()
    return { dialog: !!document.querySelector('[role=dialog]') && document.body.textContent.includes(ref), chat: !!chat, inView: !!box && box.top < window.innerHeight && box.bottom > 0, msg: document.body.textContent.includes('Please confirm the pickup time.') }
  }, bk.reference)
  check('seller clicks the alert: the booking opens with its chat in view and the message', r.dialog && r.chat && r.inView && r.msg, r)
  await page.screenshot({ path: `${out}/notify-booking-chat.png` })
  check('no page errors (seller)', errors.length === 0, errors)
  await page.close()
}
if (an) {
  const { page, errors } = await open(admin, an.link)
  const ok = await page.evaluate(() => document.body.textContent.includes('Need help with my plan'))
  check('admin clicks the alert: the support conversation is open', ok)
  check('no page errors (admin)', errors.length === 0, errors)
  await page.close()
}
await browser.close()
console.log('\n' + (fails.length ? `${fails.length} FAILED: ${fails.join(', ')}` : 'ALL OK'))
process.exit(fails.length ? 1 : 0)
