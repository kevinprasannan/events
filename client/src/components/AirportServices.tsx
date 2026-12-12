// Airport services (owner, 26 Nov 2026: "Airssist API, new product need to develop"): meet & greet, fast track and VIP for arrival, departure and
// transit. Search shows the agencies' own airport-service listings and live Airssist packages (MP4's own account, paid online first, and
// agencies' own Airssist keys, on credit or as a request), cheapest first. Booking a live package collects the lead passenger and the
// flight(s); the price is checked live with Airssist just before booking. AirssistBox shows a booking's Airssist status, receipt and resend.
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { CheckCircle2, ConciergeBell, FileDown, Plane, PlaneLanding, PlaneTakeoff, RefreshCw, Send, Users } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { money, todayIso, plural } from '../lib/format'
import { Fx } from '../lib/fx'
import { toastError } from './Dialogs'
import { PlaceInput } from './PlaceInput'
import { PhoneInput } from './PhoneInput'
import { useCheckout } from './Checkout'
import { HandshakeChip } from './Handshake'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, Select, Spinner, cx } from './ui'
import type { ProductResults } from './ProductSearch'
import { AirportzoBookModal } from './Airportzo'

// ---------------- Types (match AirportServices.cs) ----------------
export type AirportServiceType = 'Arrival' | 'Departure' | 'Transit'
export interface AirportQuery { serviceType: AirportServiceType; airport: string; terminal: string; date: string; time: string; adults: number; children: number; infants: number; bags: number
  /** For Airportzo packages (they price the whole flight journey): the flight number and the airport at the other end; Transit also the onward flight. */
  flightNumber?: string; otherAirport?: string; onwardFlightNumber?: string; onwardAirport?: string }
export interface AirportAddon { id: string; name: string; price?: number | null }
export interface AirportOffer {
  offerId: string; sellerName: string; sellerId: number; mp4: boolean; packageId: string; name: string; description?: string | null; includes: string[]; addons: AirportAddon[]
  price?: number | null; perPerson?: number | null; currency: string; how: string; instant: boolean; label: string; creditAvailable?: number | null; access: string
  inventoryId: number; payOnline: boolean; serviceType: AirportServiceType; airport: string; terminal?: string | null; serviceTime: string
  adults: number; children: number; infants: number; bags: number
  supplier?: 'Airssist' | 'Airportzo'; policy?: string[] | null; journey?: AzLeg[] | null; adultPrice?: number | null; childPrice?: number | null; provider?: string | null
}
export interface AzLeg { flightNumber?: string | null; from?: string | null; fromTerminal?: string | null; depart?: string | null; to?: string | null; toTerminal?: string | null; arrive?: string | null }
export interface AirportResults { live: AirportOffer[]; listings?: ProductResults | null; message?: string | null; notes: string[] }
interface BookResult { bookingId: number; reference: string; status: string; total: number; currency: string; payOnline: boolean; airssistUid?: string | null; message: string }
export interface AirssistStatus {
  mp4: boolean; status: string; uid?: string | null; error?: string | null; attempts: number; sentAt?: string | null; canResend: boolean; canReceipt: boolean
  package: string; serviceType: string; airport: string; serviceTime: string; refundedAt?: string | null; refundReference?: string | null
}

const TYPES: { key: AirportServiceType; label: string; icon: typeof Plane }[] = [
  { key: 'Arrival', label: 'Arrival', icon: PlaneLanding }, { key: 'Departure', label: 'Departure', icon: PlaneTakeoff }, { key: 'Transit', label: 'Transit', icon: Plane },
]
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const hhmm = (iso: string) => iso.slice(11, 16)
const day = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/** Search → Airport services (agents). */
export default function AirportSearch({ onBookListing }: { onBookListing: (inventoryId: number, q: AirportQuery) => void }) {
  const [q, setQ] = useState<AirportQuery>({ serviceType: 'Arrival', airport: '', terminal: '', date: plusDays(7), time: '10:00', adults: 2, children: 0, infants: 0, bags: 2, flightNumber: '', otherAirport: '', onwardFlightNumber: '', onwardAirport: '' })
  const set = <K extends keyof AirportQuery>(k: K, v: AirportQuery[K]) => setQ((x) => ({ ...x, [k]: v }))
  const search = useMutation({ mutationFn: (body: AirportQuery) => api.post<AirportResults>('/airport/search', body) })
  const [booking, setBooking] = useState<AirportOffer | null>(null)
  const submit = (e: FormEvent) => { e.preventDefault(); search.mutate(q) }
  const r = search.data
  const listings = (r?.listings?.results ?? []).flatMap((x) => x.offers.map((o) => ({ x, o })))
  return (
    <div data-airport-search>
      <form onSubmit={submit} className="rounded-2xl border border-line bg-white p-4 shadow-card">
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Service for">
          {TYPES.map((t) => (
            <button key={t.key} type="button" role="radio" aria-checked={q.serviceType === t.key} onClick={() => set('serviceType', t.key)}
              className={cx('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
                q.serviceType === t.key ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>
              <t.icon className="size-4" /> {t.label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="sm:col-span-2"><PlaceInput mode="airport" label={q.serviceType === 'Transit' ? 'Transit airport' : 'Airport'} required value={q.airport} onChange={(v) => set('airport', v)} placeholder="Dubai (DXB)" /></div>
          <Input label="Terminal" value={q.terminal} onChange={(e) => set('terminal', e.target.value)} placeholder="Any" maxLength={10} />
          <Input label="Date" type="date" required min={todayIso()} value={q.date} onChange={(e) => set('date', e.target.value)} />
          <Input label={q.serviceType === 'Departure' ? 'Flight departs' : q.serviceType === 'Transit' ? 'Lands at transit' : 'Flight lands'} type="time" required value={q.time} onChange={(e) => set('time', e.target.value)} />
          <div className="grid grid-cols-4 gap-2 sm:col-span-2 lg:col-span-6 lg:max-w-xl">
            <Input label="Adults" type="number" min={1} max={20} value={q.adults} onChange={(e) => set('adults', Math.max(1, Number(e.target.value) || 1))} />
            <Input label="Children" type="number" min={0} max={20} value={q.children} onChange={(e) => set('children', Math.max(0, Number(e.target.value) || 0))} />
            <Input label="Infants" type="number" min={0} max={10} value={q.infants} onChange={(e) => set('infants', Math.max(0, Number(e.target.value) || 0))} />
            <Input label="Bags" type="number" min={0} max={40} value={q.bags} onChange={(e) => set('bags', Math.max(0, Number(e.target.value) || 0))} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-6 lg:grid-cols-4" data-airport-flight-search>
            <Input label={q.serviceType === 'Transit' ? 'Flight in (number)' : 'Flight number'} maxLength={10} value={q.flightNumber ?? ''} onChange={(e) => set('flightNumber', e.target.value)} placeholder="6E 368" />
            <Input label={q.serviceType === 'Departure' ? 'Flying to (airport)' : 'Flying from (airport)'} maxLength={40} value={q.otherAirport ?? ''} onChange={(e) => set('otherAirport', e.target.value.toUpperCase())} placeholder="BOM" />
            {q.serviceType === 'Transit' && <>
              <Input label="Onward flight (number)" maxLength={10} value={q.onwardFlightNumber ?? ''} onChange={(e) => set('onwardFlightNumber', e.target.value)} placeholder="EK 501" />
              <Input label="Flying on to (airport)" maxLength={40} value={q.onwardAirport ?? ''} onChange={(e) => set('onwardAirport', e.target.value.toUpperCase())} placeholder="DXB" />
            </>}
            <p className="col-span-2 text-xs text-muted lg:col-span-4">Optional: the flight details also bring Airportzo packages (they price the whole journey).</p>
          </div>
        </div>
        <div className="mt-3 flex justify-end"><Button type="submit" loading={search.isPending}><ConciergeBell className="size-4" /> Search airport services</Button></div>
      </form>
      <ErrorNote error={search.error} />
      {search.isPending && <Spinner label="Asking the suppliers…" />}
      {r && (
        <div className="mt-4 space-y-3" data-airport-results>
          {r.notes.map((n) => <Notice key={n} tone="amber">{n}</Notice>)}
          {r.live.length === 0 && listings.length === 0 && <Empty title="Nothing found">{r.message}</Empty>}
          {r.live.map((o) => <LiveCard key={o.offerId} o={o} onBook={() => setBooking(o)} />)}
          {listings.map(({ x, o }) => (
            <div key={`${x.key}-${o.inventoryId}`} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-airport-listing>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{x.title}</p>
                <p className="text-xs text-muted">{o.sellerName ?? 'Supplier'} · {o.label}{x.facts.length > 0 && ` · ${x.facts.map((f) => f.value).join(' · ')}`}</p>
              </div>
              <div className="flex items-center justify-between gap-3 sm:block sm:text-right">
                {o.price != null && <p className="font-bold text-brand">{money(o.price, o.currency)} <span className="text-xs font-normal text-muted">{o.priceNote}</span></p>}
                <Button size="sm" variant="outline" onClick={() => onBookListing(o.inventoryId, q)}>View & book</Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {booking && (booking.supplier === 'Airportzo' ? <AirportzoBookModal offer={booking} onClose={() => setBooking(null)} /> : <AirportBookModal offer={booking} onClose={() => setBooking(null)} />)}
    </div>
  )
}

function LiveCard({ o, onBook }: { o: AirportOffer; onBook: () => void }) {
  return (
    <div className="card p-4" data-airport-live data-airport-supplier={o.supplier ?? 'Airssist'}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold"><ConciergeBell className="size-4 text-brand" /> {o.name}
            <Badge tone="green">Live</Badge><Badge tone="gray">{o.supplier ?? 'Airssist'}</Badge>{o.mp4 && <Badge tone="brand">Marketplace4Travel</Badge>}</p>
          <p className="mt-0.5 text-xs text-muted">{o.sellerName} · {o.label} · {o.serviceType} at {o.airport}{o.terminal ? ` T${o.terminal}` : ''} · {day(o.serviceTime)} {hhmm(o.serviceTime)}</p>
          {o.access === 'connected' && <div className="mt-1"><HandshakeChip credit={o.creditAvailable ?? null} currency={o.currency} /></div>}
          {o.description && <p className="mt-2 text-sm">{o.description}</p>}
          {o.includes.length > 0 && <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">{o.includes.map((i) => <li key={i} className="flex gap-1.5"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> {i}</li>)}</ul>}
          {(o.policy?.length ?? 0) > 0 && <p className="mt-2 text-xs text-muted" data-airport-policy>Cancellation: {o.policy!.join(' · ')}</p>}
          {o.addons.length > 0 && <p className="mt-2 text-xs text-muted">Add-ons: {o.addons.map((a) => `${a.name}${a.price != null ? ` (${money(a.price, o.currency)})` : ''}`).join(', ')}</p>}
        </div>
        <div className="flex items-center justify-between gap-3 sm:block sm:shrink-0 sm:text-right">
          <div>
            {o.price != null && <p className="text-xl font-bold text-brand">{money(o.price, o.currency)}</p>}
            <p className="text-xs text-muted"><Users className="inline size-3" /> {plural(o.adults + o.children, 'passenger')}{o.infants > 0 && ` + ${plural(o.infants, 'infant')}`}</p>
            {o.price != null && <Fx amount={o.price} currency={o.currency} className="block text-xs text-muted" />}
          </div>
          <Button size="sm" className="sm:mt-2" onClick={onBook}>Book</Button>
        </div>
      </div>
    </div>
  )
}

interface Flight { flightNumber: string; departureAirport: string; departureTerminal: string; departureTime: string; arrivalAirport: string; arrivalTerminal: string; arrivalTime: string }
const emptyFlight = (): Flight => ({ flightNumber: '', departureAirport: '', departureTerminal: '', departureTime: '', arrivalAirport: '', arrivalTerminal: '', arrivalTime: '' })
const toServer = (f: Flight) => ({
  flightNumber: f.flightNumber || null, departureAirport: f.departureAirport || null, departureTerminal: f.departureTerminal || null, departureTime: f.departureTime || null,
  arrivalAirport: f.arrivalAirport || null, arrivalTerminal: f.arrivalTerminal || null, arrivalTime: f.arrivalTime || null,
})

/** The booking window for a live Airssist package: lead passenger, flight(s), add-ons, customer; live price check on the server. */
export function AirportBookModal({ offer, onClose }: { offer: AirportOffer; onClose: () => void }) {
  const qc = useQueryClient()
  const local = offer.serviceTime.slice(0, 16)
  const [lead, setLead] = useState({ title: 'Mr', firstName: '', lastName: '', nationality: '', ticketClass: 'E', signText: '' })
  // Arrival: the flight landing here; Departure: the flight leaving here; Transit: the flight in (lands here) and the onward flight (leaves here).
  const [arriving, setArriving] = useState<Flight>(() => ({ ...emptyFlight(), ...(offer.serviceType === 'Arrival' ? { arrivalAirport: offer.airport, arrivalTerminal: offer.terminal ?? '', arrivalTime: local } : { departureAirport: offer.airport }) }))
  const [departing, setDeparting] = useState<Flight>(() => ({ ...emptyFlight(), ...(offer.serviceType === 'Departure' ? { departureAirport: offer.airport, departureTerminal: offer.terminal ?? '', departureTime: local } : { arrivalAirport: offer.airport, arrivalTerminal: offer.terminal ?? '', arrivalTime: local }) }))
  const [addons, setAddons] = useState<Record<string, number>>({})
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', notes: '' })
  const [onCredit, setOnCredit] = useState(offer.access === 'connected')
  const [done, setDone] = useState<BookResult | null>(null)
  const checkout = useCheckout(() => { void qc.invalidateQueries(); onClose() })
  const picks = Object.entries(addons).filter(([, n]) => n > 0).map(([id, quantity]) => ({ id, quantity }))
  const quote = useQuery({ queryKey: ['airport-quote', offer.offerId, JSON.stringify(picks)], queryFn: () => api.post<{ total: number; perPerson: number; currency: string }>('/airport/quote', { offerId: offer.offerId, addons: picks }) })
  const needArriving = offer.serviceType === 'Arrival' || offer.serviceType === 'Transit'
  const needDeparting = offer.serviceType === 'Departure' || offer.serviceType === 'Transit'
  const book = useMutation({
    mutationFn: () => api.post<BookResult>('/airport/book', {
      offerId: offer.offerId, lead, addons: picks, payOnCredit: onCredit, customerName: customer.name || null, customerPhone: customer.phone || null,
      customerEmail: customer.email || null, notes: customer.notes || null,
      arrivingFlight: needArriving ? toServer(arriving) : null, departingFlight: needDeparting ? toServer(departing) : null,
    }),
    onSuccess: (r) => { setDone(r); void qc.invalidateQueries({ queryKey: ['bookings'] }); if (r.payOnline && r.status === 'Pending') void checkout.start('/payments/booking-checkout', { bookingId: r.bookingId }) },
  })
  const L = (k: keyof typeof lead) => (e: { target: { value: string } }) => setLead((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Modal open side onClose={onClose} title={`Book: ${offer.name}`} size="lg">
      {done ? (
        <div className="space-y-3" data-airport-done>
          <Notice tone={done.status === 'Confirmed' ? 'green' : 'brand'}><b>{done.reference}</b> · {done.status}. {done.message}</Notice>
          <p className="text-sm">Total {money(done.total, done.currency)}{done.airssistUid && <> · Airssist booking <b className="font-mono">{done.airssistUid}</b></>}</p>
          {done.payOnline && done.status === 'Pending' && <Button variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: done.bookingId })}>Pay {money(done.total, done.currency)} now</Button>}
          <div className="flex justify-end gap-2"><Link to={`/app/trips?booking=${done.bookingId}`} className="text-sm font-semibold text-brand underline">Open the booking</Link><Button variant="ghost" onClick={onClose}>Close</Button></div>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); book.mutate() }} className="space-y-4" data-airport-book>
          <p className="text-sm text-muted">{offer.sellerName} · {offer.serviceType} at {offer.airport}{offer.terminal ? ` T${offer.terminal}` : ''} · {day(offer.serviceTime)} {hhmm(offer.serviceTime)} · {plural(offer.adults, 'adult')}{offer.children > 0 && `, ${plural(offer.children, 'child', 'children')}`}{offer.infants > 0 && `, ${plural(offer.infants, 'infant')}`}, {plural(offer.bags, 'bag')}</p>
          <fieldset className="space-y-2">
            <legend className="label">Lead passenger</legend>
            <div className="grid gap-2 sm:grid-cols-4">
              <Select label="Title" value={lead.title} onChange={L('title')}>{['Mr', 'Mrs', 'Ms', 'Miss', 'Mstr', 'Dr'].map((t) => <option key={t}>{t}</option>)}</Select>
              <Input label="First name" required maxLength={60} value={lead.firstName} onChange={L('firstName')} />
              <Input label="Last name" required maxLength={60} value={lead.lastName} onChange={L('lastName')} />
              <Select label="Ticket class" value={lead.ticketClass} onChange={L('ticketClass')}><option value="E">Economy</option><option value="B">Business</option><option value="F">First</option></Select>
              <Input label="Nationality" maxLength={60} value={lead.nationality} onChange={L('nationality')} placeholder="Indian" />
              <div className="sm:col-span-3"><Input label="Name board text" maxLength={80} value={lead.signText} onChange={L('signText')} placeholder={`${lead.title} ${lead.firstName} ${lead.lastName}`.toUpperCase().trim() || 'MR RAVI KUMAR'} /></div>
            </div>
          </fieldset>
          {needArriving && <FlightBox title={offer.serviceType === 'Transit' ? 'Onward flight (leaves the transit airport)' : 'Arriving flight'} value={arriving} onChange={setArriving} here={offer.serviceType === 'Transit' ? 'departure' : 'arrival'} />}
          {needDeparting && <FlightBox title={offer.serviceType === 'Transit' ? 'Flight into the transit airport' : 'Departing flight'} value={departing} onChange={setDeparting} here={offer.serviceType === 'Transit' ? 'arrival' : 'departure'} />}
          {offer.addons.length > 0 && (
            <fieldset><legend className="label">Add-ons</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {offer.addons.map((a) => (
                  <label key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                    <span>{a.name}{a.price != null && <span className="block text-xs text-muted">about {money(a.price, offer.currency)} each</span>}</span>
                    <input type="number" min={0} max={20} className="input w-20" aria-label={`${a.name} quantity`} value={addons[a.id] ?? 0} onChange={(e) => setAddons((x) => ({ ...x, [a.id]: Math.max(0, Math.min(20, Number(e.target.value) || 0)) }))} />
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="label sm:col-span-2">Customer</legend>
            <Input label="Customer name" maxLength={120} value={customer.name} onChange={(e) => setCustomer((x) => ({ ...x, name: e.target.value }))} placeholder="Same as the lead passenger" />
            <PhoneInput label="Customer mobile" required value={customer.phone} onChange={(v) => setCustomer((x) => ({ ...x, phone: v }))} />
            <Input label="Customer email" type="email" maxLength={200} value={customer.email} onChange={(e) => setCustomer((x) => ({ ...x, email: e.target.value }))} />
            <Input label="Notes for the supplier" maxLength={1000} value={customer.notes} onChange={(e) => setCustomer((x) => ({ ...x, notes: e.target.value }))} />
          </fieldset>
          {offer.access === 'connected' && !offer.mp4 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onCredit} onChange={(e) => setOnCredit(e.target.checked)} /> Book on my credit with {offer.sellerName}</label>}
          <div className="rounded-xl bg-paper px-4 py-3 text-sm" data-airport-total>
            {quote.data ? <p className="flex flex-wrap items-baseline justify-between gap-2"><span>Total for the party{picks.length > 0 && ' with add-ons'}</span><b className="text-lg text-brand">{money(quote.data.total, quote.data.currency)}</b></p> : quote.isLoading ? 'Working out the price…' : <ErrorNote error={quote.error} />}
            <p className="mt-1 text-xs text-muted">{offer.mp4 ? 'Pay online now; once paid it is booked with Airssist at once. If Airssist can\'t book it, you are refunded.' : offer.instant ? 'Confirmed at once and booked with Airssist.' : `${offer.sellerName} confirms it; it is booked with Airssist when they do.`} The price is checked live with the supplier when you press Book.</p>
          </div>
          <ErrorNote error={book.error} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={book.isPending}>{offer.mp4 ? 'Book and pay' : 'Book'}</Button></div>
        </form>
      )}
      {checkout.element}
    </Modal>
  )
}

function FlightBox({ title, value, onChange, here }: { title: string; value: Flight; onChange: (f: Flight) => void; here: 'arrival' | 'departure' }) {
  const F = (k: keyof Flight) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value })
  return (
    <fieldset className="rounded-xl border border-line p-3" data-airport-flight={here}>
      <legend className="px-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        <Input label="Flight number" required maxLength={10} value={value.flightNumber} onChange={F('flightNumber')} placeholder="EK 407" />
        <Input label="From airport" maxLength={40} value={value.departureAirport} onChange={F('departureAirport')} placeholder="BOM" />
        <Input label="To airport" maxLength={40} value={value.arrivalAirport} onChange={F('arrivalAirport')} placeholder="DXB" />
        <Input label="Departs" type="datetime-local" required={here === 'departure'} value={value.departureTime} onChange={F('departureTime')} />
        <Input label="Arrives" type="datetime-local" required={here === 'arrival'} value={value.arrivalTime} onChange={F('arrivalTime')} />
        <div className="grid grid-cols-2 gap-2">
          <Input label="Dep. terminal" maxLength={10} value={value.departureTerminal} onChange={F('departureTerminal')} />
          <Input label="Arr. terminal" maxLength={10} value={value.arrivalTerminal} onChange={F('arrivalTerminal')} />
        </div>
      </div>
    </fieldset>
  )
}

async function openReceipt(bookingId: number) {
  const res = await fetch(`/api/airport/bookings/${bookingId}/receipt`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { let m = 'Could not get the receipt.'; try { m = (await res.json()).message ?? m } catch { /* not JSON */ } toastError(m); return }
  window.open(URL.createObjectURL(await res.blob()), '_blank')
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray' | 'brand'> = { Booked: 'green', Waiting: 'amber', Sending: 'amber', Failed: 'red', RefundDue: 'red', Refunded: 'gray', Cancelled: 'gray' }
const STATUS_TEXT: Record<string, string> = { Booked: 'Booked with Airssist', Waiting: 'Not sent to Airssist yet', Sending: 'Sending to Airssist', Failed: 'Not booked with Airssist', RefundDue: 'Refund due', Refunded: 'Refunded', Cancelled: 'Cancelled' }

/** On a booking: its Airssist status (uid), the receipt PDF and, for the seller, "Send to Airssist again". */
export function AirssistBox({ bookingId }: { bookingId: number }) {
  const qc = useQueryClient()
  const st = useQuery({ queryKey: ['airssist', bookingId], queryFn: () => api.get<AirssistStatus>(`/airport/bookings/${bookingId}`), retry: false })
  const resend = useMutation({ mutationFn: () => api.post<AirssistStatus>(`/airport/bookings/${bookingId}/send`), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['airssist', bookingId] }); void qc.invalidateQueries({ queryKey: ['bookings'] }) } })
  const s = st.data
  if (!s) return null // a manual airport-service listing: no Airssist part
  return (
    <div className="rounded-xl border border-line p-3 text-sm" data-airssist-box>
      <p className="flex flex-wrap items-center gap-2"><ConciergeBell className="size-4 text-brand" /><b>Airssist</b><Badge tone={STATUS_TONE[s.status] ?? 'gray'}>{STATUS_TEXT[s.status] ?? s.status}</Badge>{s.mp4 && <Badge tone="brand">Marketplace4Travel account</Badge>}</p>
      <p className="mt-1 text-muted">{s.package} · {s.serviceType} at {s.airport} · {day(s.serviceTime)} {hhmm(s.serviceTime)}</p>
      {s.uid && <p className="mt-1">Airssist booking: <b className="font-mono" data-airssist-uid>{s.uid}</b></p>}
      {s.error && s.status !== 'Booked' && <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700">{s.error}</p>}
      {s.refundReference && <p className="mt-1 text-xs">Refunded (ref {s.refundReference}).</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {s.canReceipt && <Button size="sm" variant="outline" onClick={() => void openReceipt(bookingId)}><FileDown className="size-4" /> Airssist receipt</Button>}
        {s.canResend && <Button size="sm" loading={resend.isPending} onClick={() => resend.mutate()} data-airssist-resend><RefreshCw className="size-4" /> Send to Airssist again</Button>}
      </div>
      <ErrorNote error={resend.error} />
    </div>
  )
}

// ---------------- Admin: MP4's own Airssist account + every Airssist booking ----------------
interface Mp4 { enabled: boolean; environment: 'Test' | 'Live'; marginPercent: number; marginFixed: number; hasKey: boolean; simulated: boolean; status: string; addressSet: boolean; gatewayOn: boolean; lastError?: string | null; lastSearchAt?: string | null; searches: number; bookings: number; currency: string }
interface AdminRow {
  id: number; bookingId: number; reference: string; bookingStatus: string; mp4: boolean; status: string; uid?: string | null; error?: string | null; attempts: number
  buyer: string; seller: string; total: number; currency: string; partyNet: number; netCurrency: string; package: string; serviceType: string; airport: string; serviceTime: string
  createdAt: string; sentAt?: string | null; refundedAt?: string | null; refundReference?: string | null; paidOnline: boolean
}
interface TestResult { ok: boolean; message: string; sample: string[] }

export function AirportAdmin() {
  const qc = useQueryClient()
  const mp4 = useQuery({ queryKey: ['admin', 'airport', 'mp4'], queryFn: () => api.get<Mp4>('/admin/airport/mp4') })
  const rows = useQuery({ queryKey: ['admin', 'airport', 'bookings'], queryFn: () => api.get<AdminRow[]>('/admin/airport/bookings') })
  const [form, setForm] = useState<{ enabled: boolean; environment: string; marginPercent: string; marginFixed: string; key: string } | null>(null)
  const m = mp4.data
  const f = form ?? (m ? { enabled: m.enabled, environment: m.environment, marginPercent: String(m.marginPercent), marginFixed: String(m.marginFixed), key: '' } : null)
  const save = useMutation({
    mutationFn: () => api.put<Mp4>('/admin/airport/mp4', { enabled: f!.enabled, environment: f!.environment, marginPercent: Number(f!.marginPercent) || 0, marginFixed: Number(f!.marginFixed) || 0, key: f!.key || null }),
    onSuccess: () => { setForm(null); void qc.invalidateQueries({ queryKey: ['admin', 'airport'] }); void qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis'] }) },
  })
  const test = useMutation({ mutationFn: () => api.post<TestResult>('/admin/airport/mp4/test', { airport: 'DXB', serviceType: 'Arrival' }) })
  const act = useMutation({
    mutationFn: (a: { id: number; what: 'send' | 'cancel' | 'refunded'; body?: unknown }) => api.post(`/admin/airport/bookings/${a.id}/${a.what}`, a.body ?? {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'airport'] }),
  })
  const [refund, setRefund] = useState<{ row: AdminRow; what: 'cancel' | 'refunded' } | null>(null)
  const [note, setNote] = useState('')
  if (!f) return <Spinner />
  const S = (k: keyof NonNullable<typeof form>) => (v: string | boolean) => setForm({ ...f, [k]: v })
  return (
    <section id="airport" className="mt-8 scroll-mt-20" data-airport-admin>
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Airport services: MP4's Airssist account</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex flex-wrap items-center gap-2"><ConciergeBell className="size-4" /> MP4's Airssist account <Badge tone={m?.status === 'Live' ? 'green' : m?.enabled ? 'red' : 'gray'}>{m?.status}</Badge>{m?.simulated && <span data-sim-badge><Badge tone="amber">Simulated</Badge></span>}</span>}
          action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Send className="size-4" /> Save</Button>}>
          <p className="mb-3 text-sm text-muted">Airssist packages on Marketplace4Travel's own reseller account, sold to every agency at Airssist's price plus your margin. Agencies pay online first ({m?.currency}, MP4's gateway); once paid it is booked with Airssist (paid from MP4's Airssist wallet). Only a Super admin can change this.</p>
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.enabled} onChange={(e) => S('enabled')(e.target.checked)} /> Sell MP4's Airssist packages to all agencies</label>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select label="Account" value={f.environment} onChange={(e) => S('environment')(e.target.value)}><option value="Test">Test</option><option value="Live">Live</option></Select>
              <Input label="MP4 margin (%)" type="number" min={0} max={100} step="0.1" value={f.marginPercent} onChange={(e) => S('marginPercent')(e.target.value)} />
              <Input label={`Plus per booking (${m?.currency})`} type="number" min={0} step="1" value={f.marginFixed} onChange={(e) => S('marginFixed')(e.target.value)} />
            </div>
            <Input label="Airssist API key" type="password" autoComplete="new-password" maxLength={500} value={f.key} onChange={(e) => S('key')(e.target.value)}
              placeholder={m?.hasKey ? 'Saved: leave empty to keep' : 'Paste MP4\'s Airssist API key'} hint="Stored encrypted. Never shown again." />
            {m?.simulated && <Notice tone="amber">The simulated Airssist answers on this server (no Airssist address set, or Airssist:Simulated). No real bookings are made.</Notice>}
            {!m?.gatewayOn && <Notice tone="amber">MP4's online payment is off: MP4's packages show only while the gateway is on (Keys & Gateways).</Notice>}
            <p className="text-xs text-muted">Addresses: the Airssist card under "API types" (Test / Live). {m && `${plural(m.searches, 'search', 'searches')} · ${plural(m.bookings, 'booking')}`}{m?.lastError && <span className="text-red-700"> · Last error: {m.lastError}</span>}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" loading={test.isPending} onClick={() => test.mutate()}>Test connection (DXB arrival)</Button>
              {test.data && <span className={cx('text-sm', test.data.ok ? 'text-emerald-700' : 'text-red-700')} data-airport-test>{test.data.message}</span>}
            </div>
            <ErrorNote error={save.error || test.error} />
          </div>
        </Card>
        <Card title="How Airssist bookings work">
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            <li><b>MP4's account:</b> the agency pays online first; once paid it is sent to Airssist (wallet payment). If Airssist refuses it, the booking is cancelled and the refund is due: refund the agency, then press <b>Mark refunded</b>. There is no automatic gateway refund.</li>
            <li><b>Agencies' own keys</b> (Supplier APIs → Airssist): Instant bookings are sent at once; requests when the seller confirms. A failure stays with the seller ("Send to Airssist again").</li>
            <li>Every booking keeps Airssist's booking reference; the receipt PDF is on the booking.</li>
          </ul>
        </Card>
      </div>
      <h3 className="mt-6 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Airssist bookings ({rows.data?.length ?? 0})</h3>
      <ErrorNote error={rows.error || act.error} />
      {rows.isLoading ? <Spinner /> : (rows.data ?? []).length === 0 ? <Notice>No airport service booked through Airssist yet.</Notice> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="table w-full min-w-[820px] text-sm">
            <thead className="bg-paper text-left text-xs font-semibold tracking-wide text-muted uppercase"><tr><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Service</th><th className="px-3 py-2">Agencies</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Airssist</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.data!.map((r) => (
                <tr key={r.id} data-airport-row={r.reference}>
                  <td className="px-3 py-2"><p className="font-mono font-semibold">{r.reference}</p><p className="text-xs text-muted">{r.bookingStatus}{r.mp4 ? ' · MP4 account' : ' · own key'}</p></td>
                  <td className="px-3 py-2 text-xs">{r.package}<br />{r.serviceType} · {r.airport} · {day(r.serviceTime)} {hhmm(r.serviceTime)}</td>
                  <td className="px-3 py-2 text-xs">{r.buyer}<br /><span className="text-muted">from {r.seller}</span></td>
                  <td className="px-3 py-2 text-xs">{money(r.total, r.currency)}{r.paidOnline && ' · paid online'}<br /><span className="text-muted">Airssist {money(r.partyNet, r.netCurrency)}</span></td>
                  <td className="px-3 py-2 text-xs"><Badge tone={STATUS_TONE[r.status] ?? 'gray'}>{STATUS_TEXT[r.status] ?? r.status}</Badge>{r.uid && <p className="mt-1 font-mono">{r.uid}</p>}{r.error && r.status !== 'Booked' && <p className="mt-1 text-red-700">{r.error}</p>}{r.refundReference && <p className="mt-1">Ref {r.refundReference}</p>}</td>
                  <td className="space-y-1 px-3 py-2 text-right">
                    {r.mp4 && !r.uid && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'send' })}>Send again</Button>}
                    {r.mp4 && !r.uid && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => { setNote(''); setRefund({ row: r, what: 'cancel' }) }}>Cancel & refund</Button>}
                    {r.status === 'RefundDue' && <Button size="sm" onClick={() => { setNote(''); setRefund({ row: r, what: 'refunded' }) }}>Mark refunded</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {refund && (
        <Modal open onClose={() => setRefund(null)} title={refund.what === 'cancel' ? `Cancel ${refund.row.reference} and refund` : `Refunded ${refund.row.reference}`}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act.mutate({ id: refund.row.bookingId, what: refund.what, body: refund.what === 'cancel' ? { note } : { reference: note } }, { onSuccess: () => setRefund(null) }) }}>
            <Input label={refund.what === 'cancel' ? 'Reason (the agency sees it)' : 'Refund reference (gateway refund ID or bank UTR)'} required value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setRefund(null)}>Back</Button><Button type="submit" loading={act.isPending}>{refund.what === 'cancel' ? 'Cancel booking' : 'Mark refunded'}</Button></div>
          </form>
        </Modal>
      )}
    </section>
  )
}
