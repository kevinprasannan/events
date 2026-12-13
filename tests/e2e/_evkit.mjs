// Event helpers for the browser suites (EventGaruda is events only); the JavaScript twin of tests/api/evkit.py.
//   import * as ev from './_evkit.mjs'
//   const inv = await ev.create(token, 'TEST - my event', { mode: 'RequestOnly' })   // a fresh event listing (Online, open network by default)
//   const body = await ev.booking(token, inv.id, 2, { names: ['Asha Rao'] })         // a full POST /bookings body with free tickets on the first show
// Seats are picked fresh on each call (standing first, else free seats of the cheapest section).
const B = (process.env.M4T_BASE || process.env.BASE || 'http://localhost:5082').replace(/\/api$/, '').replace(/\/$/, '') + '/api'
export const COMEDY = 'The Big Laugh Tour', FEST = 'Sunset Beats Festival', SUMMIT = 'Travel Tech Summit'

async function call(m, p, t, b) {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) })
  const x = await r.text(); let v = null; try { v = x ? JSON.parse(x) : null } catch { v = x }
  return [r.status, v]
}

export async function find(token, prefix) {
  const [, r] = await call('GET', '/marketplace?pageSize=200', token)
  return (r?.items || []).find((i) => i.title.startsWith(prefix)) || null
}

const day = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return d.toISOString().slice(0, 10) }
const label = (first, k) => { const s = (first || 'A').toUpperCase().charCodeAt(0) - 65; const n = (s >= 0 && s < 26 ? s : 0) + k; return n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(64 + Math.floor(n / 26)) + String.fromCharCode(65 + (n % 26)) }
function seatIds(s) {
  const out = []
  if (s.kind === 'Seated') for (let r = 0; r < s.rows; r++) for (let n = 1; n <= Math.max(1, s.seatsPerRow + r * (s.taper || 0)); n++) out.push(`${s.id}-${label(s.firstRow, r)}${n}`)
  if (s.kind === 'Tables') for (let t = 1; t <= s.tables; t++) for (let n = 1; n <= s.seatsPerTable; n++) out.push(`${s.id}-T${t}-${n}`)
  return out
}

/** [rate, show date] for qty tickets on show number `show` (or the first show on / after `onOrAfter`, 'yyyy-mm-dd'). */
export async function rate(token, invId, qty = 1, { show = 0, onOrAfter = null } = {}) {
  const [st, it] = await call('GET', `/marketplace/${invId}`, token)
  if (st !== 200 || !it?.event) throw new Error(`listing ${invId} has no event (${st})`)
  const e = it.event
  const sh = onOrAfter ? (e.shows.find((x) => x.start.slice(0, 10) >= onOrAfter) || e.shows.at(-1)) : e.shows[show]
  const [s2, t] = await call('GET', `/marketplace/${invId}/event-seats?show=${sh.id}`, token)
  const taken = new Set(s2 === 200 ? t.taken || [] : [])
  const secs = [...e.sections].sort((a, b) => (a.kind !== 'Standing') - (b.kind !== 'Standing') || a.price - b.price)
  for (const s of secs) {
    if (s.kind === 'Standing') {
      const left = s2 === 200 ? (t.standingLeft || {})[s.id] ?? s.capacity : s.capacity
      if (left >= qty) return [{ optionId: 'event', guided: false, extras: [], event: { showId: sh.id, seats: [], standing: { [s.id]: qty } } }, sh.start.slice(0, 10)]
      continue
    }
    const free = seatIds(s).filter((x) => !taken.has(x) && !(s.blocked || []).includes(x))
    if (free.length >= qty) return [{ optionId: 'event', guided: false, extras: [], event: { showId: sh.id, seats: free.slice(0, qty), standing: {} } }, sh.start.slice(0, 10)]
  }
  throw new Error(`no ${qty} free tickets on listing ${invId}`)
}

/** A full POST /bookings body; extra fields (payDirect, customerEmail, travellers …) override. */
export async function booking(token, invId, qty = 1, { names = [], phone = '9000000081', customer = 'Asha Rao', show = 0, onOrAfter = null, ...extra } = {}) {
  const [r, d] = await rate(token, invId, qty, { show, onOrAfter })
  const ns = [...names]; while (ns.length < qty) ns.push(`Guest ${ns.length + 1}`)
  return { inventoryId: invId, quantity: qty, travelDate: d, customerName: customer, customerPhone: phone, notes: null, payDirect: false, travellers: ns.slice(0, qty).map((name) => ({ name })), rate: r, ...extra }
}

/** An event block: a seated section (price + 500) and a standing floor (price); one show per day offset. */
export function eventInfo({ days = [40], price = 1000, standing = 200, city = 'Goa' } = {}) {
  return {
    eventType: 'Concert', organiser: 'Test Org', venueName: 'Test Hall', city, venueKind: 'Hall', maxPerOrder: 20, holdMinutes: 10,
    sections: [{ id: 'A', name: 'Seats', kind: 'Seated', x: 10, y: 10, w: 80, h: 30, price: price + 500, rows: 4, seatsPerRow: 10 },
               { id: 'F', name: 'Floor', kind: 'Standing', x: 10, y: 60, w: 80, h: 30, price, capacity: standing }],
    shows: days.map((k) => ({ id: '', start: `${day(k)}T19:00` })),
  }
}

export function listingBody(title, { event = null, visibility = 'Marketplace', mode = 'Online', currency = 'INR', attributes = {}, ...extra } = {}) {
  return { category: 'Event', title, description: 'Test event', origin: '', destination: '', startDate: null, endDate: null, totalQuantity: 1, unit: 'ticket', currency, netPrice: 0,
           visibility, bookingMode: mode, apiDistribution: false, attributes, images: [], gstPercent: 0, useRateCalendar: false, event: event || eventInfo(), ...extra }
}

export async function create(token, title, opts = {}) {
  const [st, inv] = await call('POST', '/inventory', token, listingBody(title, opts))
  if (st !== 200 && st !== 201) throw new Error(`create ${title}: ${st} ${JSON.stringify(inv).slice(0, 300)}`)
  return inv
}
