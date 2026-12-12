// Sports Events 365 (owner, 26 Nov 2026: "New product Sports 365, it also looks like event; integrate with the same search as events"): live
// sports tickets from an official broker inside Search → Events (MP4's own account, paid online first, and agencies' own accounts, on credit or
// as a request). The price is the broker's own and may be above face value. Tickets are ordered when the booking is confirmed and delivered
// later: Sports365Box on the booking shows the order, the expected delivery date and the ticket downloads.
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { CalendarDays, CheckCircle2, Download, MapPin, RefreshCw, Send, Ticket, Trophy, Truck } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { money, todayIso, plural } from '../lib/format'
import { Fx } from '../lib/fx'
import { toastError } from './Dialogs'
import { PhoneInput } from './PhoneInput'
import { useCheckout } from './Checkout'
import { HandshakeChip } from './Handshake'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, Select, Spinner, cx } from './ui'

// ---------------- Types (match Sports365.cs) ----------------
/** Live search filters: Sports Events 365 ids from the lookups (useSportsLookup). */
export interface SportsQuery { sportId?: string | null; tournamentId?: string | null; teamId?: string | null; countryId?: string | null; cityId?: string | null; from?: string | null; to?: string | null }
/** An id + name from Sports Events 365's own lists (sports, tournaments, teams / players, countries, cities). */
export interface SportsRef { id: string; name: string }
type LookupKind = 'sports' | 'tournaments' | 'teams' | 'countries' | 'cities'

/** One of Sports Events 365's lists for the drop-downs (agents only; the server caches them for 12 hours). */
export function useSportsLookup(kind: LookupKind, params: Record<string, string | undefined>, enabled = true) {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString()
  return useQuery({
    queryKey: ['sports365-lookup', kind, qs], enabled, staleTime: 6 * 3600_000, retry: false,
    queryFn: () => api.get<SportsRef[]>(`/sports365/lookup/${kind}${qs ? `?${qs}` : ''}`),
  })
}
export interface SportsLiveEvent {
  eventToken: string; connectionId: number; mp4: boolean; sellerName: string; sellerId: number; label: string; instant: boolean; how: string; access: string
  creditAvailable?: number | null; eventId: string; name: string; sport?: string | null; tournament?: string | null; homeTeam?: string | null; awayTeam?: string | null
  venue?: string | null; city?: string | null; country?: string | null; start: string; image?: string | null; from?: number | null; currency: string
}
export interface SportsLiveResults { events: SportsLiveEvent[]; notes: string[]; available: boolean }
interface TicketOffer {
  offerId: string; category: string; description?: string | null; block?: string | null; pricePerTicket: number; currency: string; available: number; quantities: number[]
  delivery: string; expectedDelivery?: string | null; restrictions?: string | null; attendeeFields: string[]; hospitality: boolean; deliveryPrice: number
}
interface TicketsResult { event: SportsLiveEvent; options: TicketOffer[]; message?: string | null }
interface BookResult { bookingId: number; reference: string; status: string; total: number; currency: string; payOnline: boolean; orderId?: string | null; expectedDelivery?: string | null; message: string }
export interface SportsStatus {
  mp4: boolean; status: string; orderId?: string | null; error?: string | null; attempts: number; sentAt?: string | null; canResend: boolean; eventName: string; eventDate: string
  category: string; quantity: number; delivery?: string | null; expectedDelivery?: string | null; deliveredAt?: string | null; files: string[]; lastPolledAt?: string | null
  refundedAt?: string | null; refundReference?: string | null
}

export const BROKER = 'Sports Events 365'
/** Venue-local times come without a zone: read the text, never convert. */
export const venueDay = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
export const venueTime = (iso: string) => iso.slice(11, 16)
const dayOnly = (iso?: string | null) => (iso ? new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null)
export const matchTitle = (e: { name: string; homeTeam?: string | null; awayTeam?: string | null }) => e.name || (e.homeTeam && e.awayTeam ? `${e.homeTeam} vs ${e.awayTeam}` : '')

/** A live event card in Search → Events (same look as the agencies' own event cards). */
export function LiveSportsCard({ e, onBook }: { e: SportsLiveEvent; onBook: () => void }) {
  return (
    <div className="card flex flex-col overflow-hidden" data-sports-live>
      <div className="relative">
        {e.image ? <img src={e.image} alt="" className="h-40 w-full object-cover" /> : (
          <div className="flex h-40 flex-col items-center justify-center gap-1 bg-gradient-to-br from-brand to-brand/70 px-4 text-center text-on-brand">
            <Trophy className="size-8" /><span className="text-sm font-semibold">{e.tournament ?? e.sport ?? 'Sports'}</span>
          </div>
        )}
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          {e.sport && <span className="rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-brand shadow">{e.sport}</span>}
          <span className="rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow">Live</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-lg leading-snug font-bold">{matchTitle(e)}</h3>
        {e.tournament && <p className="mt-0.5 flex items-center gap-1 text-sm text-ink/80"><Trophy className="size-4 text-accent" /> {e.tournament}</p>}
        <p className="mt-1 flex items-center gap-1 text-sm text-muted"><MapPin className="size-4 shrink-0" /> {[e.venue, e.city, e.country].filter(Boolean).join(', ')}</p>
        <p className="mt-1 flex items-center gap-1 text-sm"><CalendarDays className="size-4 shrink-0 text-muted" /> {venueDay(e.start)} · {venueTime(e.start)} <span className="text-xs text-muted">(venue time)</span></p>
        {e.access === 'connected' && <div className="mt-1"><HandshakeChip credit={e.creditAvailable ?? null} currency={e.currency} /></div>}
        <div className="mt-auto flex items-end justify-between gap-2 pt-4">
          <div>
            {e.from == null ? <p className="text-sm font-semibold text-muted">See ticket prices</p> : <>
              <p className="text-xs text-muted">from, per ticket</p><p className="text-2xl font-bold text-brand">{money(e.from, e.currency)}</p><Fx amount={e.from} currency={e.currency} className="block text-xs text-muted" />
            </>}
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge tone={e.instant ? 'green' : 'gray'}>{e.label}</Badge>
            <Button size="sm" variant="accent" onClick={onBook}><Ticket className="size-4" /> Choose tickets</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

// One ticket holder per ticket (Sports Events 365's order needs them all): name, nationality (their country list), date of birth; passport no.
// and city of birth only when the ticket asks.
type Attendee = { name: string; nationalityId: string; dateOfBirth: string; passportNumber: string; cityOfBirth: string }
const emptyAttendee = (): Attendee => ({ name: '', nationalityId: '', dateOfBirth: '', passportNumber: '', cityOfBirth: '' })

/** The booking window for a live sports event: ticket categories, quantity (allowed splits), ticket holders, customer, live re-check on the server. */
export function Sports365BookModal({ event, onClose }: { event: SportsLiveEvent; onClose: () => void }) {
  const qc = useQueryClient()
  const tickets = useQuery({ queryKey: ['sports365-tickets', event.eventToken], queryFn: () => api.post<TicketsResult>('/sports365/search/tickets', { eventToken: event.eventToken }), retry: false })
  const countries = useSportsLookup('countries', {})
  const [pick, setPick] = useState<TicketOffer | null>(null)
  const [qty, setQty] = useState(0)
  const [people, setPeople] = useState<Attendee[]>([])
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', notes: '' })
  const [onCredit, setOnCredit] = useState(event.access === 'connected')
  const [done, setDone] = useState<BookResult | null>(null)
  const checkout = useCheckout(() => { void qc.invalidateQueries(); onClose() })
  const choose = (o: TicketOffer) => { setPick(o); const q = o.quantities[0] ?? 1; setQty(q); setPeople(Array.from({ length: q }, emptyAttendee)) }
  const changeQty = (q: number) => { setQty(q); setPeople((p) => Array.from({ length: q }, (_, k) => p[k] ?? emptyAttendee())) }
  const quote = useQuery({ queryKey: ['sports365-quote', pick?.offerId, qty], enabled: !!pick && qty > 0, queryFn: () => api.post<{ total: number; perTicket: number; currency: string }>('/sports365/quote', { offerId: pick!.offerId, quantity: qty }) })
  const needs = pick?.attendeeFields ?? []
  const book = useMutation({
    mutationFn: () => api.post<BookResult>('/sports365/book', {
      offerId: pick!.offerId, quantity: qty, payOnCredit: onCredit, customerName: customer.name || null, customerPhone: customer.phone || null, customerEmail: customer.email || null,
      notes: customer.notes || null,
      attendees: people.map((a) => ({ name: a.name || null, nationalityId: a.nationalityId || null, dateOfBirth: a.dateOfBirth || null, passportNumber: a.passportNumber || null, cityOfBirth: a.cityOfBirth || null })),
    }),
    onSuccess: (r) => { setDone(r); void qc.invalidateQueries({ queryKey: ['bookings'] }); if (r.payOnline && r.status === 'Pending') void checkout.start('/payments/booking-checkout', { bookingId: r.bookingId }) },
  })
  const ev = tickets.data?.event ?? event
  return (
    <Modal open side onClose={onClose} title={matchTitle(ev)} size="lg">
      {done ? (
        <div className="space-y-3" data-sports-done>
          <Notice tone={done.status === 'Confirmed' ? 'green' : 'brand'}><b>{done.reference}</b> · {done.status}. {done.message}</Notice>
          <p className="text-sm">Total {money(done.total, done.currency)}{done.orderId && <> · {BROKER} order <b className="font-mono">{done.orderId}</b></>}</p>
          {done.payOnline && done.status === 'Pending' && <Button variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: done.bookingId })}>Pay {money(done.total, done.currency)} now</Button>}
          <div className="flex justify-end gap-2"><Link to={`/app/trips?booking=${done.bookingId}`} className="text-sm font-semibold text-brand underline">Open the booking</Link><Button variant="ghost" onClick={onClose}>Close</Button></div>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (pick) book.mutate() }} className="space-y-4" data-sports-book>
          <div className="rounded-xl bg-paper px-4 py-3 text-sm" data-sports-header>
            <p className="font-semibold">{[ev.tournament, ev.sport].filter(Boolean).join(' · ')}</p>
            <p className="mt-0.5 flex items-center gap-1 text-muted"><MapPin className="size-4 shrink-0" /> {[ev.venue, ev.city, ev.country].filter(Boolean).join(', ')}</p>
            <p className="mt-0.5 flex items-center gap-1"><CalendarDays className="size-4 shrink-0 text-muted" /> {venueDay(ev.start)} · {venueTime(ev.start)} (local time at the venue)</p>
            <p className="mt-1 text-xs text-muted">Sold by {event.mp4 ? `${BROKER} through Marketplace4Travel` : `${event.sellerName} (${BROKER})`} · {event.label}</p>
          </div>
          <Notice tone="amber"><span data-sports-price-note>Price set by {BROKER}, an official ticket broker. It may be above the face value printed on the ticket.{pick?.expectedDelivery ? ` Tickets are delivered by ${dayOnly(pick.expectedDelivery)} (${pick.delivery}).` : ''}</span></Notice>
          {tickets.isLoading ? <Spinner label={`Asking ${BROKER} for tickets…`} /> : tickets.error ? <ErrorNote error={tickets.error} /> : (
            <fieldset className="space-y-2" data-sports-options>
              <legend className="label">Ticket category</legend>
              {(tickets.data?.options ?? []).length === 0 && <Notice>{tickets.data?.message ?? 'No tickets on sale right now.'}</Notice>}
              {(tickets.data?.options ?? []).map((o) => (
                <label key={o.offerId} className={cx('flex cursor-pointer flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-start', pick?.offerId === o.offerId ? 'border-brand bg-brand-light/40' : 'border-line hover:border-brand/50')} data-sports-option>
                  <input type="radio" name="ticket" className="mt-1 hidden sm:block" checked={pick?.offerId === o.offerId} onChange={() => choose(o)} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{o.category}{o.hospitality && <Badge tone="accent">Hospitality</Badge>}</p>
                    {(o.block || o.description) && <p className="text-xs text-muted">{[o.block, o.description].filter(Boolean).join(' · ')}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs"><span className="flex items-center gap-1"><Truck className="size-3.5 text-muted" /> {o.delivery}{o.deliveryPrice > 0 && ` (${money(o.deliveryPrice, o.currency)} per order)`}{o.expectedDelivery && `, by ${dayOnly(o.expectedDelivery)}`}</span><span>{o.available} left</span><span>Buy {o.quantities.join(' / ')}</span></p>
                    {o.restrictions && <p className="mt-1 text-xs text-amber-800">{o.restrictions}</p>}
                  </div>
                  <div className="flex items-center justify-between gap-3 sm:block sm:text-right">
                    <p className="text-lg font-bold text-brand">{money(o.pricePerTicket, o.currency)}</p><p className="text-xs text-muted">per ticket</p>
                    <button type="button" className="text-sm font-semibold text-brand underline sm:hidden" onClick={() => choose(o)}>{pick?.offerId === o.offerId ? 'Chosen' : 'Choose'}</button>
                  </div>
                </label>
              ))}
            </fieldset>
          )}
          {pick && (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <Select label="Tickets" value={qty} onChange={(e) => changeQty(Number(e.target.value))} hint="Sold only in these numbers." data-sports-qty>
                  {pick.quantities.map((q) => <option key={q} value={q}>{q}</option>)}
                </Select>
              </div>
              <fieldset className="space-y-2" data-sports-attendees>
                <legend className="label">Ticket holders ({BROKER} needs one per ticket)</legend>
                {people.map((a, k) => {
                  const set = (f: keyof Attendee, v: string) => setPeople((p) => p.map((x, j) => (j === k ? { ...x, [f]: v } : x)))
                  return (
                    <div key={k} className="rounded-xl border border-line p-3" data-attendee={k + 1}>
                      <p className="mb-2 text-sm font-semibold">Ticket {k + 1}</p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Input label="Full name (as on passport / ID)" required maxLength={120} value={a.name} onChange={(e) => set('name', e.target.value)} data-attendee-field="name" />
                        <Select label="Nationality" required value={a.nationalityId} onChange={(e) => set('nationalityId', e.target.value)} data-attendee-field="nationality">
                          <option value="">{countries.isLoading ? 'Loading…' : 'Choose'}</option>
                          {(countries.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </Select>
                        <Input label="Date of birth" type="date" required max={todayIso()} value={a.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} data-attendee-field="dateOfBirth" />
                        {needs.includes('idNumber') && <Input label="Passport number" required maxLength={40} value={a.passportNumber} onChange={(e) => set('passportNumber', e.target.value)} data-attendee-field="passport" />}
                        {needs.includes('cityOfBirth') && <Input label="City of birth" required maxLength={80} value={a.cityOfBirth} onChange={(e) => set('cityOfBirth', e.target.value)} data-attendee-field="cityOfBirth" />}
                      </div>
                    </div>
                  )
                })}
              </fieldset>
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="label sm:col-span-2">Customer</legend>
                <Input label="Customer name" maxLength={120} value={customer.name} onChange={(e) => setCustomer((x) => ({ ...x, name: e.target.value }))} placeholder="Same as ticket 1" />
                <PhoneInput label="Customer mobile" required value={customer.phone} onChange={(v) => setCustomer((x) => ({ ...x, phone: v }))} />
                <Input label="Customer email" type="email" maxLength={200} value={customer.email} onChange={(e) => setCustomer((x) => ({ ...x, email: e.target.value }))} />
                <Input label="Notes for the supplier" maxLength={1000} value={customer.notes} onChange={(e) => setCustomer((x) => ({ ...x, notes: e.target.value }))} />
              </fieldset>
              {event.access === 'connected' && !event.mp4 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onCredit} onChange={(e) => setOnCredit(e.target.checked)} /> Book on my credit with {event.sellerName}</label>}
              <div className="rounded-xl bg-paper px-4 py-3 text-sm" data-sports-total>
                {quote.data ? <p className="flex flex-wrap items-baseline justify-between gap-2"><span>{qty} × {pick.category}{pick.deliveryPrice > 0 && ' + delivery'}</span><b className="text-lg text-brand">{money(quote.data.total, quote.data.currency)}</b></p> : quote.isLoading ? 'Working out the price…' : <ErrorNote error={quote.error} />}
                <p className="mt-1 text-xs text-muted">{event.mp4 ? `Pay online now; once paid the tickets are ordered from ${BROKER} at once. If ${BROKER} can't supply them, you are refunded.` : event.instant ? `Confirmed at once and ordered from ${BROKER}.` : `${event.sellerName} confirms it; the tickets are ordered from ${BROKER} when they do.`} The price and availability are checked live when you press Book. Tickets follow by {dayOnly(pick.expectedDelivery) ?? 'the delivery date'}.</p>
              </div>
            </>
          )}
          <ErrorNote error={book.error} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!pick} loading={book.isPending}>{event.mp4 ? 'Book and pay' : 'Book'}</Button></div>
        </form>
      )}
      {checkout.element}
    </Modal>
  )
}

async function openTicket(bookingId: number, n: number) {
  const res = await fetch(`/api/sports365/bookings/${bookingId}/tickets/${n}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { let m = 'Could not get the ticket.'; try { m = (await res.json()).message ?? m } catch { /* not JSON */ } toastError(m); return }
  window.open(URL.createObjectURL(await res.blob()), '_blank')
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray' | 'brand'> = {
  Delivered: 'green', Ordered: 'brand', Waiting: 'amber', Sending: 'amber', Failed: 'red', NotReceived: 'red', BrokerCancelled: 'red', RefundDue: 'red', Refunded: 'gray', Cancelled: 'gray',
}
const STATUS_TEXT: Record<string, string> = {
  Delivered: 'Tickets ready', Ordered: 'Confirmed · tickets to follow', Waiting: `Not ordered from ${BROKER} yet`, Sending: `Ordering from ${BROKER}`, Failed: `Not ordered from ${BROKER}`,
  NotReceived: 'Tickets not received', BrokerCancelled: `Cancelled by ${BROKER}`, RefundDue: 'Refund due', Refunded: 'Refunded', Cancelled: 'Cancelled',
}

/** On a booking: the Sports Events 365 order, expected delivery, ticket downloads and, for the seller, "Order again". Null for an ordinary event. */
export function Sports365Box({ bookingId, onNone }: { bookingId: number; onNone?: () => ReactNode }) {
  const qc = useQueryClient()
  const st = useQuery({ queryKey: ['sports365', bookingId], queryFn: () => api.get<SportsStatus>(`/sports365/bookings/${bookingId}`), retry: false })
  const resend = useMutation({ mutationFn: () => api.post<SportsStatus>(`/sports365/bookings/${bookingId}/send`), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sports365', bookingId] }); void qc.invalidateQueries({ queryKey: ['bookings'] }) } })
  const s = st.data
  if (st.isLoading) return null
  if (!s) return <>{onNone?.()}</> // an agency's own event: its own e-tickets
  return (
    <div className="rounded-xl border border-line p-3 text-sm" data-sports-box>
      <p className="flex flex-wrap items-center gap-2"><Trophy className="size-4 text-brand" /><b>{BROKER}</b><Badge tone={STATUS_TONE[s.status] ?? 'gray'}>{STATUS_TEXT[s.status] ?? s.status}</Badge>{s.mp4 && <Badge tone="brand">Marketplace4Travel account</Badge>}</p>
      <p className="mt-1 text-muted">{s.eventName} · {venueDay(s.eventDate)} {venueTime(s.eventDate)} (venue time) · {s.quantity} × {s.category}</p>
      {s.orderId && <p className="mt-1">Order: <b className="font-mono" data-sports-order>{s.orderId}</b></p>}
      {!s.deliveredAt && s.status === 'Ordered' && <p className="mt-1">Delivery: {s.delivery ?? 'by the broker'}{s.expectedDelivery && <>, expected by <b>{dayOnly(s.expectedDelivery)}</b></>}. You are told as soon as the tickets arrive.</p>}
      {s.error && s.status !== 'Delivered' && s.status !== 'Ordered' && <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700">{s.error}</p>}
      {s.refundReference && <p className="mt-1 text-xs">Refunded (ref {s.refundReference}).</p>}
      {s.files.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2" data-sports-files>
          {s.files.map((f, k) => <Button key={f} size="sm" variant="outline" onClick={() => void openTicket(bookingId, k + 1)}><Download className="size-4" /> Ticket {k + 1}</Button>)}
        </div>
      )}
      {s.canResend && <div className="mt-2"><Button size="sm" loading={resend.isPending} onClick={() => resend.mutate()} data-sports-resend><RefreshCw className="size-4" /> Order again</Button></div>}
      <ErrorNote error={resend.error} />
    </div>
  )
}

// ---------------- Admin: MP4's own Sports Events 365 account + every order ----------------
interface Paths { events?: string | null; tickets?: string | null; order?: string | null; status?: string | null }
interface Mp4 {
  enabled: boolean; environment: 'Test' | 'Live'; marginPercent: number; marginFixed: number; hasLogin: boolean; usernameHint?: string | null; hasPassword: boolean; hasApiKey: boolean
  simulated: boolean; status: string; addressSet: boolean; gatewayOn: boolean; pollMinutes: number; paths: Paths; defaultPaths: Paths; lastError?: string | null; searches: number; bookings: number; currency: string
  resellerName?: string | null; resellerEmail?: string | null; resellerPhone?: string | null; resellerCountry?: string | null
}
interface AdminRow {
  id: number; bookingId: number; reference: string; bookingStatus: string; mp4: boolean; status: string; orderId?: string | null; error?: string | null; attempts: number
  buyer: string; seller: string; total: number; currency: string; partyNet: number; netCurrency: string; eventName: string; eventDate: string; category: string; quantity: number
  delivery?: string | null; expectedDelivery?: string | null; deliveredAt?: string | null; refundReference?: string | null; paidOnline: boolean; simulated: boolean
}
interface TestResult { ok: boolean; message: string; sample: string[] }

export function Sports365Admin() {
  const qc = useQueryClient()
  const mp4 = useQuery({ queryKey: ['admin', 'sports365', 'mp4'], queryFn: () => api.get<Mp4>('/admin/sports365/mp4') })
  const rows = useQuery({ queryKey: ['admin', 'sports365', 'bookings'], queryFn: () => api.get<AdminRow[]>('/admin/sports365/bookings') })
  type Form = { enabled: boolean; environment: string; marginPercent: string; marginFixed: string; pollMinutes: string; username: string; password: string; apiKey: string
    resellerName: string; resellerEmail: string; resellerPhone: string; resellerCountry: string } & Required<{ [K in keyof Paths]: string }>
  const [form, setForm] = useState<Form | null>(null)
  const m = mp4.data
  const f: Form | null = form ?? (m ? {
    enabled: m.enabled, environment: m.environment, marginPercent: String(m.marginPercent), marginFixed: String(m.marginFixed), pollMinutes: String(m.pollMinutes),
    username: '', password: '', apiKey: '', events: m.paths.events ?? '', tickets: m.paths.tickets ?? '', order: m.paths.order ?? '', status: m.paths.status ?? '',
    resellerName: m.resellerName ?? '', resellerEmail: m.resellerEmail ?? '', resellerPhone: m.resellerPhone ?? '', resellerCountry: m.resellerCountry ?? '',
  } : null)
  const save = useMutation({
    mutationFn: () => api.put<Mp4>('/admin/sports365/mp4', {
      enabled: f!.enabled, environment: f!.environment, marginPercent: Number(f!.marginPercent) || 0, marginFixed: Number(f!.marginFixed) || 0, pollMinutes: Number(f!.pollMinutes) || 30,
      username: f!.username || null, password: f!.password || null, apiKey: f!.apiKey || null,
      paths: { events: f!.events || null, tickets: f!.tickets || null, order: f!.order || null, status: f!.status || null },
      resellerName: f!.resellerName || null, resellerEmail: f!.resellerEmail || null, resellerPhone: f!.resellerPhone || null, resellerCountry: f!.resellerCountry || null,
    }),
    onSuccess: () => { setForm(null); void qc.invalidateQueries({ queryKey: ['admin', 'sports365'] }); void qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis'] }) },
  })
  const test = useMutation({ mutationFn: () => api.post<TestResult>('/admin/sports365/mp4/test', {}) })
  const act = useMutation({
    mutationFn: (a: { id: number; what: 'send' | 'cancel' | 'refunded' | 'poll' | 'simulate-delivery'; body?: unknown }) => api.post<{ message?: string }>(`/admin/sports365/bookings/${a.id}/${a.what}`, a.body ?? {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'sports365'] }),
  })
  const [refund, setRefund] = useState<{ row: AdminRow; what: 'cancel' | 'refunded' } | null>(null)
  const [note, setNote] = useState('')
  if (!f) return <Spinner />
  const S = (k: keyof Form) => (v: string | boolean) => setForm({ ...f, [k]: v })
  return (
    <section id="sports365" className="mt-8 scroll-mt-20" data-sports-admin>
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Sports tickets: MP4's {BROKER} account</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex flex-wrap items-center gap-2"><Trophy className="size-4" /> MP4's {BROKER} account <Badge tone={m?.status === 'Live' ? 'green' : m?.enabled ? 'red' : 'gray'}>{m?.status}</Badge>{m?.simulated && <span data-sim-badge><Badge tone="amber">Simulated</Badge></span>}</span>}
          action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Send className="size-4" /> Save</Button>}>
          <p className="mb-3 text-sm text-muted">Live football, F1, tennis, cricket and more from {BROKER} on Marketplace4Travel's own account, sold to every agency in Search → Events at the broker's price plus your margin (the broker's price may be above face value: it is an official broker, not agency ticket resale). Agencies pay online first ({m?.currency}); once paid the tickets are ordered. Only a Super admin can change this.</p>
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.enabled} onChange={(e) => S('enabled')(e.target.checked)} /> Sell MP4's {BROKER} tickets to all agencies</label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Account" value={f.environment} onChange={(e) => S('environment')(e.target.value)}><option value="Test">Test (sandbox)</option><option value="Live">Live</option></Select>
              <Input label="Check for tickets every (minutes)" type="number" min={5} max={1440} value={f.pollMinutes} onChange={(e) => S('pollMinutes')(e.target.value)} />
              <Input label="MP4 margin (%)" type="number" min={0} max={100} step="0.1" value={f.marginPercent} onChange={(e) => S('marginPercent')(e.target.value)} />
              <Input label={`Plus per order (${m?.currency})`} type="number" min={0} step="1" value={f.marginFixed} onChange={(e) => S('marginFixed')(e.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Username" autoComplete="off" maxLength={200} value={f.username} onChange={(e) => S('username')(e.target.value)} placeholder={m?.hasLogin ? `Saved (${m.usernameHint}): leave empty to keep` : ''} />
              <Input label="Password" type="password" autoComplete="new-password" maxLength={500} value={f.password} onChange={(e) => S('password')(e.target.value)} placeholder={m?.hasPassword ? 'Saved: leave empty to keep' : ''} />
              <Input label="API key" type="password" autoComplete="new-password" maxLength={500} value={f.apiKey} onChange={(e) => S('apiKey')(e.target.value)} placeholder={m?.hasApiKey ? 'Saved: leave empty to keep' : ''} />
            </div>
            <p className="text-xs text-muted">Stored encrypted, never shown again. Every call sends the username and password (Basic auth) and the API key.</p>
            <fieldset className="grid gap-3 sm:grid-cols-2" data-sports-reseller>
              <legend className="label sm:col-span-2">MP4's details sent with each order (the buyer on {BROKER}'s order)</legend>
              <Input label="Company name" maxLength={120} value={f.resellerName} onChange={(e) => S('resellerName')(e.target.value)} placeholder="Marketplace4Travel" />
              <Input label="Email" type="email" maxLength={200} value={f.resellerEmail} onChange={(e) => S('resellerEmail')(e.target.value)} placeholder="Empty = the buying agency's" />
              <PhoneInput label="Phone" value={f.resellerPhone} onChange={(v) => S('resellerPhone')(v)} />
              <Input label="Country" maxLength={60} value={f.resellerCountry} onChange={(e) => S('resellerCountry')(e.target.value)} placeholder="India" />
            </fieldset>
            <details className="rounded-lg border border-line p-3 text-sm">
              <summary className="cursor-pointer font-semibold">Advanced: API paths</summary>
              <p className="mt-2 text-xs text-muted">Already set to {BROKER}'s API v2 (from their Postman collection). Change one only if {BROKER} tells you a new path; empty = the default shown.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Input label="Events with no filter" value={f.events} onChange={(e) => S('events')(e.target.value)} placeholder={m?.defaultPaths.events ?? ''} />
                <Input label="Tickets of an event" value={f.tickets} onChange={(e) => S('tickets')(e.target.value)} placeholder={m?.defaultPaths.tickets ?? ''} />
                <Input label="Create order" value={f.order} onChange={(e) => S('order')(e.target.value)} placeholder={m?.defaultPaths.order ?? ''} />
                <Input label="Order details" value={f.status} onChange={(e) => S('status')(e.target.value)} placeholder={m?.defaultPaths.status ?? ''} />
              </div>
            </details>
            {m?.simulated && <Notice tone="amber"><span data-sports-simulated>The simulated {BROKER} answers on this server (a test server without the username / password / API key, or Sports365:Simulated). No real orders are made.</span></Notice>}
            {!m?.gatewayOn && <Notice tone="amber">MP4's online payment is off: MP4's sports tickets show only while the gateway is on (Keys & Gateways).</Notice>}
            <p className="text-xs text-muted">Addresses: the {BROKER} card under "API types" (Test = sandbox, Live = production). {m && `${plural(m.searches, 'search', 'searches')} · ${plural(m.bookings, 'booking')}`}{m?.lastError && <span className="text-red-700"> · Last error: {m.lastError}</span>}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" loading={test.isPending} onClick={() => test.mutate()}>Test connection</Button>
              {test.data && <span className={cx('text-sm', test.data.ok ? 'text-emerald-700' : 'text-red-700')} data-sports-test>{test.data.message}</span>}
            </div>
            <ErrorNote error={save.error || test.error} />
          </div>
        </Card>
        <Card title="How sports orders work">
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            <li><b>MP4's account:</b> the agency pays online first; once paid the tickets are ordered. If {BROKER} refuses, the booking is cancelled and the refund is due: refund the agency, then press <b>Mark refunded</b>.</li>
            <li><b>Agencies' own accounts</b> (Supplier APIs → {BROKER}): Instant orders go at once; requests when the seller confirms. A failure stays with the seller ("Order again").</li>
            <li>Bookings are "Confirmed · tickets to follow". The tickets are checked every few minutes until they arrive, then both agencies are told and can download them. Not there a day after the expected date: a to-do; after the event they are flagged "not received".</li>
          </ul>
        </Card>
      </div>
      <h3 className="mt-6 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">{BROKER} orders ({rows.data?.length ?? 0})</h3>
      <ErrorNote error={rows.error || act.error} />
      {act.data?.message && <div className="mb-2"><Notice tone="green"><span data-sports-act>{act.data.message}</span></Notice></div>}
      {rows.isLoading ? <Spinner /> : (rows.data ?? []).length === 0 ? <Notice>No sports tickets ordered through {BROKER} yet.</Notice> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="table w-full min-w-[860px] text-sm">
            <thead className="bg-paper text-left text-xs font-semibold tracking-wide text-muted uppercase"><tr><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Agencies</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Order</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.data!.map((r) => (
                <tr key={r.id} data-sports-row={r.reference}>
                  <td className="px-3 py-2"><p className="font-mono font-semibold">{r.reference}</p><p className="text-xs text-muted">{r.bookingStatus}{r.mp4 ? ' · MP4 account' : ' · own account'}</p></td>
                  <td className="px-3 py-2 text-xs">{r.eventName}<br />{venueDay(r.eventDate)} · {r.quantity} × {r.category}</td>
                  <td className="px-3 py-2 text-xs">{r.buyer}<br /><span className="text-muted">from {r.seller}</span></td>
                  <td className="px-3 py-2 text-xs">{money(r.total, r.currency)}{r.paidOnline && ' · paid online'}<br /><span className="text-muted">Broker {money(r.partyNet, r.netCurrency)}</span></td>
                  <td className="px-3 py-2 text-xs"><Badge tone={STATUS_TONE[r.status] ?? 'gray'}>{STATUS_TEXT[r.status] ?? r.status}</Badge>{r.orderId && <p className="mt-1 font-mono">{r.orderId}</p>}{r.expectedDelivery && !r.deliveredAt && <p className="mt-1">Expected {dayOnly(r.expectedDelivery)}</p>}{r.error && r.status !== 'Delivered' && <p className="mt-1 text-red-700">{r.error}</p>}{r.refundReference && <p className="mt-1">Ref {r.refundReference}</p>}</td>
                  <td className="space-y-1 px-3 py-2 text-right">
                    {r.orderId && !r.deliveredAt && r.status === 'Ordered' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'poll' })}>Check now</Button>}
                    {r.simulated && r.orderId && !r.deliveredAt && r.status === 'Ordered' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'simulate-delivery' })}>Deliver now (simulated)</Button>}
                    {r.mp4 && !r.orderId && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'send' })}>Order again</Button>}
                    {r.mp4 && !r.orderId && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => { setNote(''); setRefund({ row: r, what: 'cancel' }) }}>Cancel & refund</Button>}
                    {r.status === 'RefundDue' && <Button size="sm" onClick={() => { setNote(''); setRefund({ row: r, what: 'refunded' }) }}>Mark refunded</Button>}
                    {r.deliveredAt && <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="size-3.5" /> Delivered</span>}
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
