// Airportzo (owner, 27 Nov 2026: "it's another airport services"): the second live supplier in Search → Airport services. The booking window
// collects the lead passenger (with date of birth, email and mobile, as Airportzo asks), the other passengers, the flight journey (prefilled from
// the search) and the traveller's flight e-ticket (Airportzo requires a link to it; the file stays private, Airportzo gets an expiring link).
// AirportzoBox shows a booking's Airportzo status, cancellation policy, "Check status" and the seller's "Send to Airportzo again";
// AirportzoAdmin is MP4's own Airportzo account and every Airportzo booking on Admin → Supplier APIs.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ConciergeBell, RefreshCw, Search, Send, Upload } from 'lucide-react'
import { api } from '../lib/api'
import { money, plural } from '../lib/format'
import { useUploadMb } from '../lib/uploadLimits'
import { PhoneInput } from './PhoneInput'
import { useCheckout } from './Checkout'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, Select, Spinner, cx } from './ui'
import type { AirportOffer, AzLeg } from './AirportServices'

interface BookResult { bookingId: number; reference: string; status: string; total: number; currency: string; payOnline: boolean; airssistUid?: string | null; message: string }
const hhmm = (iso: string) => iso.slice(11, 16)
const day = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const local = (iso?: string | null) => (iso ?? '').slice(0, 16)

/** The booking window for a live Airportzo service. */
export function AirportzoBookModal({ offer, onClose }: { offer: AirportOffer; onClose: () => void }) {
  const qc = useQueryClient()
  const mb = useUploadMb('travellers')
  const [lead, setLead] = useState({ title: 'Mr', firstName: '', lastName: '', dateOfBirth: '', email: '', mobile: '' })
  const others = Math.max(0, offer.adults + offer.children - 1)
  const [pax, setPax] = useState(() => Array.from({ length: others }, () => ({ name: '', dateOfBirth: '' })))
  const [legs, setLegs] = useState<AzLeg[]>(() => (offer.journey ?? []).map((l) => ({ ...l, depart: local(l.depart), arrive: local(l.arrive) })))
  const [ticket, setTicket] = useState<{ ref: string; name: string } | null>(null)
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', notes: '' })
  const [onCredit, setOnCredit] = useState(offer.access === 'connected')
  const [done, setDone] = useState<BookResult | null>(null)
  const checkout = useCheckout(() => { void qc.invalidateQueries(); onClose() })
  const upload = useMutation({
    mutationFn: (f: File) => { const fd = new FormData(); fd.append('file', f); return api.post<{ ref: string; name: string }>('/airportzo/eticket', fd) },
    onSuccess: (r) => setTicket(r),
  })
  const book = useMutation({
    mutationFn: () => api.post<BookResult>('/airportzo/book', {
      offerId: offer.offerId, lead: { ...lead, dateOfBirth: lead.dateOfBirth || null }, eTicketRef: ticket?.ref ?? null, payOnCredit: onCredit,
      passengers: pax.filter((p) => p.name.trim()).map((p) => ({ name: p.name, dateOfBirth: p.dateOfBirth || null })),
      journey: legs.map((l) => ({ ...l, depart: l.depart || null, arrive: l.arrive || null })),
      customerName: customer.name || null, customerPhone: customer.phone || lead.mobile || null, customerEmail: customer.email || null, notes: customer.notes || null,
    }),
    onSuccess: (r) => { setDone(r); void qc.invalidateQueries({ queryKey: ['bookings'] }); if (r.payOnline && r.status === 'Pending') void checkout.start('/payments/booking-checkout', { bookingId: r.bookingId }) },
  })
  const L = (k: keyof typeof lead) => (e: { target: { value: string } }) => setLead((x) => ({ ...x, [k]: e.target.value }))
  const setLeg = (i: number, k: keyof AzLeg, v: string) => setLegs((x) => x.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  return (
    <Modal open side onClose={onClose} title={`Book: ${offer.name}`} size="lg">
      {done ? (
        <div className="space-y-3" data-airportzo-done>
          <Notice tone={done.status === 'Confirmed' ? 'green' : 'brand'}><b>{done.reference}</b> · {done.status}. {done.message}</Notice>
          <p className="text-sm">Total {money(done.total, done.currency)}{done.airssistUid && <> · Airportzo booking <b className="font-mono">{done.airssistUid}</b></>}</p>
          {done.payOnline && done.status === 'Pending' && <Button variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: done.bookingId })}>Pay {money(done.total, done.currency)} now</Button>}
          <div className="flex justify-end gap-2"><Link to={`/app/trips?booking=${done.bookingId}`} className="text-sm font-semibold text-brand underline">Open the booking</Link><Button variant="ghost" onClick={onClose}>Close</Button></div>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); book.mutate() }} className="space-y-4" data-airportzo-book>
          <p className="text-sm text-muted">{offer.sellerName} · Airportzo · {offer.serviceType} at {offer.airport}{offer.terminal ? ` T${offer.terminal}` : ''} · {day(offer.serviceTime)} {hhmm(offer.serviceTime)} · {plural(offer.adults, 'adult')}{offer.children > 0 && `, ${plural(offer.children, 'child', 'children')}`}{offer.infants > 0 && `, ${plural(offer.infants, 'infant')} free`}</p>
          <fieldset className="space-y-2">
            <legend className="label">Lead passenger</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              <Select label="Title" value={lead.title} onChange={L('title')}>{['Mr', 'Mrs', 'Ms', 'Miss', 'Mstr', 'Dr'].map((t) => <option key={t}>{t}</option>)}</Select>
              <Input label="First name" required maxLength={60} value={lead.firstName} onChange={L('firstName')} />
              <Input label="Last name" required maxLength={60} value={lead.lastName} onChange={L('lastName')} />
              <Input label="Date of birth" type="date" required value={lead.dateOfBirth} onChange={L('dateOfBirth')} data-azo-dob />
              <Input label="Email" type="email" required maxLength={200} value={lead.email} onChange={L('email')} />
              <PhoneInput label="Mobile (with country code)" required value={lead.mobile} onChange={(v) => setLead((x) => ({ ...x, mobile: v }))} />
            </div>
          </fieldset>
          {others > 0 && (
            <fieldset className="space-y-2"><legend className="label">Other passengers (optional)</legend>
              {pax.map((p, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-2">
                  <Input label={`Passenger ${i + 2} name`} maxLength={120} value={p.name} onChange={(e) => setPax((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                  <Input label="Date of birth" type="date" required={!!p.name.trim()} value={p.dateOfBirth} onChange={(e) => setPax((x) => x.map((y, j) => (j === i ? { ...y, dateOfBirth: e.target.value } : y)))} />
                </div>
              ))}
            </fieldset>
          )}
          {legs.map((l, i) => (
            <fieldset key={i} className="rounded-xl border border-line p-3" data-airportzo-leg={i}>
              <legend className="px-1 text-sm font-semibold">{legs.length === 1 ? 'Flight' : i === 0 ? 'Flight into the transit airport' : 'Onward flight'}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input label="Flight number" required maxLength={10} value={l.flightNumber ?? ''} onChange={(e) => setLeg(i, 'flightNumber', e.target.value)} />
                <div className="grid grid-cols-2 gap-2"><Input label="From" required maxLength={3} value={l.from ?? ''} onChange={(e) => setLeg(i, 'from', e.target.value.toUpperCase())} /><Input label="Terminal" maxLength={5} value={l.fromTerminal ?? ''} onChange={(e) => setLeg(i, 'fromTerminal', e.target.value)} /></div>
                <div className="grid grid-cols-2 gap-2"><Input label="To" required maxLength={3} value={l.to ?? ''} onChange={(e) => setLeg(i, 'to', e.target.value.toUpperCase())} /><Input label="Terminal" maxLength={5} value={l.toTerminal ?? ''} onChange={(e) => setLeg(i, 'toTerminal', e.target.value)} /></div>
                <Input label="Departs (local time)" type="datetime-local" required value={l.depart ?? ''} onChange={(e) => setLeg(i, 'depart', e.target.value)} />
                <Input label="Arrives (local time)" type="datetime-local" required value={l.arrive ?? ''} onChange={(e) => setLeg(i, 'arrive', e.target.value)} />
              </div>
            </fieldset>
          ))}
          <div className="rounded-xl border border-line p-3" data-airportzo-eticket>
            <p className="label">Flight e-ticket <span className="text-accent">*</span></p>
            <p className="mb-2 text-xs text-muted">Airportzo needs the traveller's flight ticket (PDF, JPG or PNG, up to {mb} MB). It stays private: Airportzo gets a link that expires after the trip.</p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-brand/50">
              <Upload className="size-4" /> {ticket ? 'Change file' : 'Upload the e-ticket'}
              <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f) }} />
            </label>
            {upload.isPending && <span className="ml-2 text-sm text-muted">Uploading…</span>}
            {ticket && <span className="ml-2 text-sm text-emerald-700" data-airportzo-eticket-ok>{ticket.name}</span>}
            <ErrorNote error={upload.error} />
          </div>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="label sm:col-span-2">Customer</legend>
            <Input label="Customer name" maxLength={120} value={customer.name} onChange={(e) => setCustomer((x) => ({ ...x, name: e.target.value }))} placeholder="Same as the lead passenger" />
            <PhoneInput label="Customer mobile" value={customer.phone} onChange={(v) => setCustomer((x) => ({ ...x, phone: v }))} hint="Empty = the lead passenger's mobile" />
            <Input label="Customer email" type="email" maxLength={200} value={customer.email} onChange={(e) => setCustomer((x) => ({ ...x, email: e.target.value }))} />
            <Input label="Notes for the supplier" maxLength={200} value={customer.notes} onChange={(e) => setCustomer((x) => ({ ...x, notes: e.target.value }))} />
          </fieldset>
          {offer.access === 'connected' && !offer.mp4 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onCredit} onChange={(e) => setOnCredit(e.target.checked)} /> Book on my credit with {offer.sellerName}</label>}
          <div className="rounded-xl bg-paper px-4 py-3 text-sm" data-airportzo-total>
            <p className="flex flex-wrap items-baseline justify-between gap-2"><span>Total for the party</span><b className="text-lg text-brand">{offer.price != null ? money(offer.price, offer.currency) : '—'}</b></p>
            {offer.adultPrice != null && <p className="text-xs text-muted">{money(offer.adultPrice, offer.currency)} per adult{offer.children > 0 && offer.childPrice != null && ` · ${money(offer.childPrice, offer.currency)} per child`}{offer.infants > 0 && ' · infants free'}</p>}
            {(offer.policy?.length ?? 0) > 0 && <div className="mt-2 text-xs" data-airportzo-policy><b>Cancellation policy (Airportzo):</b><ul className="list-disc pl-5">{offer.policy!.map((p) => <li key={p}>{p}</li>)}</ul></div>}
            <p className="mt-1 text-xs text-muted">{offer.mp4 ? 'Pay online now; once paid it is booked with Airportzo at once. If Airportzo can\'t book it, you are refunded.' : offer.instant ? 'Confirmed at once and booked with Airportzo.' : `${offer.sellerName} confirms it; it is booked with Airportzo when they do.`} The price is checked live with Airportzo when you press Book.</p>
          </div>
          <ErrorNote error={book.error} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={book.isPending} disabled={!ticket}>{offer.mp4 ? 'Book and pay' : 'Book'}</Button></div>
        </form>
      )}
      {checkout.element}
    </Modal>
  )
}

export interface AirportzoStatus {
  mp4: boolean; status: string; bookingNumber?: string | null; error?: string | null; attempts: number; sentAt?: string | null; canResend: boolean; canCheck: boolean
  package: string; serviceType: string; airport: string; terminal?: string | null; serviceTime: string; policy: string[]; remoteStatus?: string | null
  cancellationFee?: number | null; refundedAmount?: number | null; currency?: string | null; remoteCancelledAt?: string | null; lastCheckedAt?: string | null
  refundedAt?: string | null; refundReference?: string | null; hasETicket: boolean
}
const TONE: Record<string, 'green' | 'amber' | 'red' | 'gray' | 'brand'> = { Booked: 'green', Waiting: 'amber', Sending: 'amber', Failed: 'red', RefundDue: 'red', Refunded: 'gray', Cancelled: 'gray' }
const TEXT: Record<string, string> = { Booked: 'Booked with Airportzo', Waiting: 'Not sent to Airportzo yet', Sending: 'Sending to Airportzo', Failed: 'Not booked with Airportzo', RefundDue: 'Refund due', Refunded: 'Refunded', Cancelled: 'Cancelled' }

/** On a booking: Airportzo status, booking number, cancellation policy and fee, "Check status", and "Send to Airportzo again" for the seller. */
export function AirportzoBox({ bookingId }: { bookingId: number }) {
  const qc = useQueryClient()
  const st = useQuery({ queryKey: ['airportzo', bookingId], queryFn: () => api.get<AirportzoStatus>(`/airportzo/bookings/${bookingId}`), retry: false })
  const done = () => { void qc.invalidateQueries({ queryKey: ['airportzo', bookingId] }); void qc.invalidateQueries({ queryKey: ['bookings'] }) }
  const resend = useMutation({ mutationFn: () => api.post<AirportzoStatus>(`/airportzo/bookings/${bookingId}/send`), onSuccess: done })
  const check = useMutation({ mutationFn: () => api.post<AirportzoStatus>(`/airportzo/bookings/${bookingId}/check`), onSuccess: done })
  const s = st.data
  if (!s) return null
  return (
    <div className="rounded-xl border border-line p-3 text-sm" data-airportzo-box>
      <p className="flex flex-wrap items-center gap-2"><ConciergeBell className="size-4 text-brand" /><b>Airportzo</b><Badge tone={TONE[s.status] ?? 'gray'}>{TEXT[s.status] ?? s.status}</Badge>{s.mp4 && <Badge tone="brand">Marketplace4Travel account</Badge>}{s.remoteStatus && <Badge tone="gray">Airportzo: {s.remoteStatus}</Badge>}</p>
      <p className="mt-1 text-muted">{s.package} · {s.serviceType} at {s.airport} {s.terminal ?? ''} · {day(s.serviceTime)} {hhmm(s.serviceTime)}</p>
      {s.bookingNumber && <p className="mt-1">Airportzo booking: <b className="font-mono" data-airportzo-number>{s.bookingNumber}</b></p>}
      {s.policy.length > 0 && <div className="mt-1 text-xs"><b>Cancellation policy:</b> {s.policy.join(' · ')}</div>}
      {s.remoteCancelledAt && <p className="mt-1 text-xs">Cancelled with Airportzo{s.cancellationFee != null && s.currency && ` · fee ${money(s.cancellationFee, s.currency)}`}{s.refundedAmount != null && s.currency && ` · refunded by Airportzo ${money(s.refundedAmount, s.currency)}`}.</p>}
      {s.error && s.status !== 'Booked' && <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700">{s.error}</p>}
      {s.refundReference && <p className="mt-1 text-xs">Refunded (ref {s.refundReference}).</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {s.canCheck && <Button size="sm" variant="outline" loading={check.isPending} onClick={() => check.mutate()} data-airportzo-check><Search className="size-4" /> Check status</Button>}
        {s.canResend && <Button size="sm" loading={resend.isPending} onClick={() => resend.mutate()} data-airportzo-resend><RefreshCw className="size-4" /> Send to Airportzo again</Button>}
      </div>
      <ErrorNote error={resend.error || check.error} />
    </div>
  )
}

// ---------------- Admin: MP4's own Airportzo account + every Airportzo booking ----------------
interface Mp4 { enabled: boolean; environment: 'Test' | 'Live'; marginPercent: number; marginFixed: number; hasLogin: boolean; usernameHint?: string | null; hasPassword: boolean; simulated: boolean; status: string; addressSet: boolean; gatewayOn: boolean; lastError?: string | null; searches: number; bookings: number; currency: string }
interface AdminRow {
  id: number; bookingId: number; reference: string; bookingStatus: string; mp4: boolean; status: string; bookingNumber?: string | null; error?: string | null
  buyer: string; seller: string; total: number; currency: string; partyNet: number; netCurrency: string; package: string; serviceType: string; airport: string; serviceTime: string
  refundReference?: string | null; paidOnline: boolean; remoteStatus?: string | null; cancellationFee?: number | null; refundedAmount?: number | null; cancellationRequested: boolean; eTicketFetches: number
}
interface TestResult { ok: boolean; message: string; sample: string[] }

export function AirportzoAdmin() {
  const qc = useQueryClient()
  const mp4 = useQuery({ queryKey: ['admin', 'airportzo', 'mp4'], queryFn: () => api.get<Mp4>('/admin/airportzo/mp4') })
  const rows = useQuery({ queryKey: ['admin', 'airportzo', 'bookings'], queryFn: () => api.get<AdminRow[]>('/admin/airportzo/bookings') })
  const [form, setForm] = useState<{ enabled: boolean; environment: string; marginPercent: string; marginFixed: string; username: string; password: string } | null>(null)
  const m = mp4.data
  const f = form ?? (m ? { enabled: m.enabled, environment: m.environment, marginPercent: String(m.marginPercent), marginFixed: String(m.marginFixed), username: '', password: '' } : null)
  const save = useMutation({
    mutationFn: () => api.put<Mp4>('/admin/airportzo/mp4', { enabled: f!.enabled, environment: f!.environment, marginPercent: Number(f!.marginPercent) || 0, marginFixed: Number(f!.marginFixed) || 0, username: f!.username || null, password: f!.password || null }),
    onSuccess: () => { setForm(null); void qc.invalidateQueries({ queryKey: ['admin', 'airportzo'] }); void qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis'] }) },
  })
  const test = useMutation({ mutationFn: () => api.post<TestResult>('/admin/airportzo/mp4/test', { airport: 'DEL', serviceType: 'Arrival' }) })
  const act = useMutation({
    mutationFn: (a: { id: number; what: 'send' | 'cancel' | 'refunded' | 'check'; body?: unknown }) => api.post(`/admin/airportzo/bookings/${a.id}/${a.what}`, a.body ?? {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'airportzo'] }),
  })
  const [refund, setRefund] = useState<{ row: AdminRow; what: 'cancel' | 'refunded' } | null>(null)
  const [note, setNote] = useState('')
  if (!f) return <Spinner />
  const S = (k: keyof NonNullable<typeof form>) => (v: string | boolean) => setForm({ ...f, [k]: v })
  return (
    <section id="airportzo" className="mt-8 scroll-mt-20" data-airportzo-admin>
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Airport services: MP4's Airportzo account</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex flex-wrap items-center gap-2"><ConciergeBell className="size-4" /> MP4's Airportzo account <Badge tone={m?.status === 'Live' ? 'green' : m?.enabled ? 'red' : 'gray'}>{m?.status}</Badge>{m?.simulated && <span data-sim-badge><Badge tone="amber">Simulated</Badge></span>}</span>}
          action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Send className="size-4" /> Save</Button>}>
          <p className="mb-3 text-sm text-muted">Airportzo services on Marketplace4Travel's own account, sold to every agency at Airportzo's price plus your margin. Agencies pay online first ({m?.currency}, MP4's gateway); once paid it is booked with Airportzo. Only a Super admin can change this.</p>
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.enabled} onChange={(e) => S('enabled')(e.target.checked)} /> Sell MP4's Airportzo services to all agencies</label>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select label="Account" value={f.environment} onChange={(e) => S('environment')(e.target.value)}><option value="Test">Test</option><option value="Live">Live</option></Select>
              <Input label="MP4 margin (%)" type="number" min={0} max={100} step="0.1" value={f.marginPercent} onChange={(e) => S('marginPercent')(e.target.value)} />
              <Input label={`Plus per booking (${m?.currency})`} type="number" min={0} step="1" value={f.marginFixed} onChange={(e) => S('marginFixed')(e.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Airportzo username" autoComplete="off" maxLength={200} value={f.username} onChange={(e) => S('username')(e.target.value)} placeholder={m?.hasLogin ? `Saved (${m.usernameHint}): leave empty to keep` : ''} />
              <Input label="Password" type="password" autoComplete="new-password" maxLength={500} value={f.password} onChange={(e) => S('password')(e.target.value)} placeholder={m?.hasPassword ? 'Saved: leave empty to keep' : ''} hint="Stored encrypted. Never shown again." />
            </div>
            {m?.simulated && <Notice tone="amber">The simulated Airportzo answers on this server (no login saved, or Airportzo:Simulated). No real bookings are made.</Notice>}
            {!m?.gatewayOn && <Notice tone="amber">MP4's online payment is off: MP4's Airportzo services show only while the gateway is on (Keys & Gateways).</Notice>}
            <p className="text-xs text-muted">Addresses: the Airportzo card under "API types" (Test / Live). Airportzo may need this server's IP address whitelisted. {m && `${plural(m.searches, 'search', 'searches')} · ${plural(m.bookings, 'booking')}`}{m?.lastError && <span className="text-red-700"> · Last error: {m.lastError}</span>}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" loading={test.isPending} onClick={() => test.mutate()}>Test connection (BOM → DEL arrival)</Button>
              {test.data && <span className={cx('text-sm', test.data.ok ? 'text-emerald-700' : 'text-red-700')} data-airportzo-test>{test.data.message}</span>}
            </div>
            <ErrorNote error={save.error || test.error} />
          </div>
        </Card>
        <Card title="How Airportzo bookings work">
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            <li>Airportzo prices a whole flight journey, so agents add the flight number and the airport at the other end in Search → Airport services.</li>
            <li><b>MP4's account:</b> the agency pays online first; once paid it is sent to Airportzo with Airportzo's exact total. If Airportzo refuses it, the booking is cancelled and the refund is due: refund the agency, then press <b>Mark refunded</b>.</li>
            <li><b>Agencies' own logins</b> (Supplier APIs → Airportzo): Instant bookings are sent at once; requests when the seller confirms. Cancelling the booking cancels it with Airportzo (their fee).</li>
            <li>The traveller's flight e-ticket stays private; Airportzo gets an expiring link (fetches are counted and audited).</li>
          </ul>
        </Card>
      </div>
      <h3 className="mt-6 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Airportzo bookings ({rows.data?.length ?? 0})</h3>
      <ErrorNote error={rows.error || act.error} />
      {rows.isLoading ? <Spinner /> : (rows.data ?? []).length === 0 ? <Notice>No airport service booked through Airportzo yet.</Notice> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="table w-full min-w-[820px] text-sm">
            <thead className="bg-paper text-left text-xs font-semibold tracking-wide text-muted uppercase"><tr><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Service</th><th className="px-3 py-2">Agencies</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Airportzo</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.data!.map((r) => (
                <tr key={r.id} data-airportzo-row={r.reference}>
                  <td className="px-3 py-2"><p className="font-mono font-semibold">{r.reference}</p><p className="text-xs text-muted">{r.bookingStatus}{r.mp4 ? ' · MP4 account' : ' · own login'}{r.cancellationRequested && ' · cancellation asked'}</p></td>
                  <td className="px-3 py-2 text-xs">{r.package}<br />{r.serviceType} · {r.airport} · {day(r.serviceTime)} {hhmm(r.serviceTime)}</td>
                  <td className="px-3 py-2 text-xs">{r.buyer}<br /><span className="text-muted">from {r.seller}</span></td>
                  <td className="px-3 py-2 text-xs">{money(r.total, r.currency)}{r.paidOnline && ' · paid online'}<br /><span className="text-muted">Airportzo {money(r.partyNet, r.netCurrency)}</span></td>
                  <td className="px-3 py-2 text-xs"><Badge tone={TONE[r.status] ?? 'gray'}>{TEXT[r.status] ?? r.status}</Badge>{r.bookingNumber && <p className="mt-1 font-mono">{r.bookingNumber}</p>}{r.remoteStatus && <p className="mt-1">Airportzo: {r.remoteStatus}</p>}{r.cancellationFee != null && <p>Fee {money(r.cancellationFee, r.netCurrency)}{r.refundedAmount != null && ` · refunded ${money(r.refundedAmount, r.netCurrency)}`}</p>}{r.error && r.status !== 'Booked' && <p className="mt-1 text-red-700">{r.error}</p>}{r.refundReference && <p className="mt-1">Ref {r.refundReference}</p>}<p className="text-muted">E-ticket fetched {r.eTicketFetches}×</p></td>
                  <td className="space-y-1 px-3 py-2 text-right">
                    {r.bookingNumber && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'check' })}>Check status</Button>}
                    {r.mp4 && !r.bookingNumber && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: r.bookingId, what: 'send' })}>Send again</Button>}
                    {r.mp4 && r.bookingStatus === 'Confirmed' && <Button size="sm" variant="outline" onClick={() => { setNote(''); setRefund({ row: r, what: 'cancel' }) }}>Cancel & refund</Button>}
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
            {refund.what === 'cancel' && refund.row.bookingNumber && <Notice tone="amber">This cancels Airportzo booking {refund.row.bookingNumber} with Airportzo too (their cancellation fee applies).</Notice>}
            <Input label={refund.what === 'cancel' ? 'Reason (the agency sees it)' : 'Refund reference (gateway refund ID or bank UTR)'} required value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setRefund(null)}>Back</Button><Button type="submit" loading={act.isPending}>{refund.what === 'cancel' ? 'Cancel booking' : 'Mark refunded'}</Button></div>
          </form>
        </Modal>
      )}
    </section>
  )
}
