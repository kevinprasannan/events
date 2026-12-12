import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock } from 'lucide-react'
import { CustomerInput, type CustomerMatch } from '../../components/CustomerLookup'
import { getBookFor, noteBookedFor } from '../../lib/bookFor'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import FlightSearch, { SelectionSummary, paxSeats, queryFromParams, queryToParams, type FlightOptions, type FlightQuery, type FlightResult, type FlightRoute, type FlightSelection } from '../../components/FlightSearch'
import { Badge, Button, Empty, ErrorNote, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'

interface BookResult { kind: 'booking' | 'enquiry'; reference: string; status: string; title: string; seller?: string | null; total: number; currency: string; message: string }
interface Pax { name: string; age: string; gender: string; doc: string; type: 'Adult' | 'Child' | 'Infant' }
export interface FlightRequestRow {
  id: number; reference: string; status: string; source: string; flight: string; from: string; to: string; travelDate: string
  adults: number; children: number; infants: number; customerName?: string | null; customerPhone?: string | null; notes?: string | null
  currency: string; quotedTotal: number; adminNote?: string | null; createdAt: string; updatedAt: string
  travellers: { name: string; age?: number | null; gender?: string | null; documentNumber?: string | null }[]
  agent?: { agencyName: string; contactName: string; city: string } | null; agentPhone?: string | null; agentEmail?: string | null
}
export const REQUEST_TONE: Record<string, 'amber' | 'blue' | 'green' | 'gray'> = { New: 'amber', InProgress: 'blue', Booked: 'green', Closed: 'gray' }
export const REQUEST_LABEL: Record<string, string> = { New: 'New', InProgress: 'In progress', Booked: 'Booked', Closed: 'Closed' }

export default function Flights({ embedded }: { embedded?: boolean } = {}) {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'requests' ? 'requests' : 'search'
  const options = useQuery({ queryKey: ['flight-options'], queryFn: () => api.get<FlightOptions>('/flights/options'), staleTime: 300_000 })
  const [selection, setSelection] = useState<{ s: FlightSelection; q: FlightQuery } | null>(null)
  const initial = queryFromParams(params)
  // Airline-API fares are hidden (MP4 is the technical provider, 23 Nov 2026): the old requests tab shows only when there are requests.
  const requests = useQuery({ queryKey: ['flight-requests'], queryFn: () => api.get<FlightRequestRow[]>('/flights/requests'), staleTime: 300_000 })
  const showRequests = tab === 'requests' || (requests.data?.length ?? 0) > 0
  const keep: Record<string, string> = embedded ? { cat: 'Airline' } : {}

  return (
    <>
      {!embedded && <PageHeader title="Flight search" subtitle="Compare every seller's fare on the same flight, at your own price. Online fares from your handshake suppliers confirm instantly on credit; others go to the seller as a request." />}
      {showRequests && <div className="mb-5"><Tabs value={tab} onChange={(v) => setParams(v === 'requests' ? { ...keep, tab: 'requests' } : keep)} tabs={[{ value: 'search', label: 'Search' }, { value: 'requests', label: 'Airline fare requests' }]} /></div>}
      {tab === 'requests' ? <MyRequests /> : options.data && !options.data.enabled ? <Empty title="Flight search is switched off">Please use the network for airline fares.</Empty> : (
        <FlightSearch
          cacheKey="agent"
          options={options.data}
          initial={initial}
          onQueryChange={(q) => setParams(queryToParams(q) + (embedded ? '&cat=Airline' : ''), { replace: true })}
          search={(req) => api.post<FlightResult>('/flights/search', req)}
          routes={() => api.get<FlightRoute[]>('/flights/routes')}
          onBook={(s, q) => setSelection({ s, q })}
        />
      )}
      {selection && <FlightBookModal selection={selection.s} query={selection.q} onClose={() => setSelection(null)} />}
    </>
  )
}

function FlightBookModal({ selection, query, onClose }: { selection: FlightSelection; query: FlightQuery; onClose: () => void }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const picks = selection.kind === 'roundtrip' ? [selection.pick] : selection.picks
  const canCredit = picks.some((p) => p.offer.instant && p.offer.creditAvailable != null)
  const [payOnCredit, setPayOnCredit] = useState(canCredit)
  const [pax, setPax] = useState<Pax[]>(() => [
    ...Array.from({ length: query.adults }, () => ({ name: '', age: '', gender: '', doc: '', type: 'Adult' as const })),
    ...Array.from({ length: query.children }, () => ({ name: '', age: '', gender: '', doc: '', type: 'Child' as const })),
    ...Array.from({ length: query.infants }, () => ({ name: '', age: '', gender: '', doc: '', type: 'Infant' as const })),
  ])
  const [bookFor] = useState(getBookFor)
  const [customerName, setCustomerName] = useState(bookFor?.name ?? '')
  const [customerPhone, setCustomerPhone] = useState(bookFor?.phone ?? '')
  const [notes, setNotes] = useState('')
  // "Book for this customer" (CRM lead): empty passengers take the travellers of the customer's last booking.
  useEffect(() => { if (bookFor?.travellers.length) setPax((rows) => rows.map((r, k) => (bookFor.travellers[k] && !r.name.trim() ? { ...r, name: bookFor.travellers[k].name, age: bookFor.travellers[k].age != null ? String(bookFor.travellers[k].age) : r.age, gender: bookFor.travellers[k].gender ?? r.gender } : r))) }, [bookFor])
  // Customer look-up: picking fills the contact and, where empty, the passengers from their last booking (name, age, gender; never passports).
  const pickCustomer = (c: CustomerMatch) => {
    setCustomerName(c.name || customerName); setCustomerPhone(c.phone ?? customerPhone)
    setPax((rows) => rows.map((r, k) => (c.travellers[k] && !r.name.trim() ? { ...r, name: c.travellers[k].name, age: c.travellers[k].age != null ? String(c.travellers[k].age) : r.age, gender: c.travellers[k].gender ?? r.gender } : r)))
  }
  const [done, setDone] = useState<BookResult[] | null>(null)
  const totals = new Map<string, number>()
  for (const p of picks) if (p.offer.total != null) totals.set(p.offer.currency, (totals.get(p.offer.currency) ?? 0) + p.offer.total)

  const m = useMutation({
    mutationFn: () => api.post<BookResult[]>('/flights/book', {
      legs: picks.map((p) => ({ offerId: p.offer.offerId, date: p.flight.out.date })),
      adults: query.adults, children: query.children, infants: query.infants, payOnCredit,
      travellers: pax.map((t) => ({ name: t.name.trim(), age: t.age ? Number(t.age) : null, gender: t.gender || null, documentNumber: t.doc.trim() || null })),
      customerName: customerName || pax[0]?.name || null, customerPhone: customerPhone || null, notes: notes || null,
    }),
    onSuccess: (r) => { setDone(r); if (r[0]) void noteBookedFor(r.map((x) => x.reference).join(', '), r.map((x) => x.title).join(' + ')); void qc.invalidateQueries() },
  })
  const setP = (i: number, patch: Partial<Pax>) => setPax((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate() }

  if (done) {
    return (
      <Modal open side onClose={onClose} title="Flights booked" size="md">
        <div className="space-y-3">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" />
          {done.map((r) => (
            <div key={r.reference} className="rounded-lg border border-line p-3 text-sm">
              <p className="flex items-center justify-between gap-2"><span className="font-mono font-bold text-brand">{r.reference}</span><Badge tone={r.status === 'Confirmed' ? 'green' : 'amber'}>{r.kind === 'enquiry' ? 'Fare request' : r.status}</Badge></p>
              <p className="font-semibold">{r.title}</p>
              <p className="text-muted">{r.message}</p>
              <p>Total <b>{money(r.total, r.currency)}</b></p>
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Close</Button>
            {done.some((r) => r.kind === 'enquiry') && <Button variant="outline" onClick={() => nav('/app/search?cat=Airline&tab=requests')}>Fare requests</Button>}
            {done.some((r) => r.kind === 'booking') && <Button onClick={() => nav('/app/trips')}>View my trips</Button>}
          </div>
        </div>
      </Modal>
    )
  }

  // Own fares are in-house (confirmed at once); a fare above the credit left goes as a request (24 Nov 2026).
  const isOwn = (p: (typeof picks)[number]) => p.offer.how === 'Own'
  const overCredit = (p: (typeof picks)[number]) => p.offer.creditAvailable != null && p.offer.total != null && p.offer.total > p.offer.creditAvailable
  const anyRequest = picks.some((p) => !isOwn(p) && !(payOnCredit && p.offer.instant && p.offer.creditAvailable != null && !overCredit(p)))
  const allOwn = picks.every(isOwn)
  return (
    <Modal open side onClose={onClose} title={`Book ${picks.length > 1 ? `${picks.length} flights` : 'flight'}`} size="lg">
      <form className="space-y-5" onSubmit={submit}>
        <SelectionSummary selection={selection} query={query} />
        {totals.size > 0 && <p className="text-right text-lg">Total <b className="text-brand">{[...totals].map(([c, v]) => money(v, c)).join(' + ')}</b> <span className="text-sm text-muted">for {paxSeats(query)} seat{paxSeats(query) > 1 ? 's' : ''}</span></p>}

        {canCredit && (
          <div className="grid grid-cols-2 gap-2">
            {([[true, 'Book on handshake credit', 'Online fares confirm instantly'], [false, 'Request & pay separately', 'Sellers contact you to agree payment']] as const).map(([v, l, t]) => (
              <button type="button" key={String(v)} onClick={() => setPayOnCredit(v)} className={cx('rounded-lg border p-3 text-left text-sm', payOnCredit === v ? 'border-brand bg-brand-light' : 'border-line')}>
                <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
              </button>
            ))}
          </div>
        )}

        <div>
          <p className="label">Passengers (names as on passport / ID)</p>
          <div className="space-y-2">
            {pax.map((t, i) => (
              <div key={i} className="grid grid-cols-[70px_1fr_70px_100px_1fr] items-center gap-2 max-sm:grid-cols-2">
                <span className="text-xs font-semibold text-muted">{t.type} {pax.filter((x, j) => x.type === t.type && j <= i).length}</span>
                <input className="input" placeholder="Full name" required value={t.name} onChange={(e) => setP(i, { name: e.target.value })} />
                <input className="input" placeholder="Age" inputMode="numeric" value={t.age} onChange={(e) => setP(i, { age: e.target.value.replace(/\D/g, '') })} />
                <Select value={t.gender} onChange={(e) => setP(i, { gender: e.target.value })} aria-label="Gender"><option value="">Gender</option><option>Male</option><option>Female</option><option>Other</option></Select>
                <input className="input" placeholder="Passport / ID no." value={t.doc} onChange={(e) => setP(i, { doc: e.target.value })} />
              </div>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <CustomerInput label="Lead customer name" value={customerName} onChange={setCustomerName} placeholder={pax[0]?.name || 'Type to find your customer'} onPick={pickCustomer} />
          <CustomerInput label="Customer mobile" phone value={customerPhone} onChange={setCustomerPhone} placeholder="Type to find your customer" onPick={pickCustomer} />
        </div>
        <Textarea label="Notes for the seller(s)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {picks.some((p) => p.offer.source === 'Api') && <Notice>Airline API fares go to the network4Travel team as a fare request. They confirm the fare and contact you.</Notice>}
        {picks.some(isOwn) && <Notice tone="green"><span data-own-fare>{allOwn ? 'Your own stock' : 'Your own fares'}: an in-house booking, confirmed at once with nothing to pay. Add the ticket / PNR on the booking.</span></Notice>}
        {payOnCredit && picks.some((p) => !isOwn(p) && overCredit(p)) && <Notice tone="amber">More than your credit left with the seller: that flight goes as a request, and you pay it separately once they accept.</Notice>}
        {anyRequest && picks.some((p) => p.offer.source === 'Seller' && !isOwn(p)) && <Notice tone="amber">Some flights are requests: the seller contacts you to agree payment, then issues the ticket.</Notice>}
        <ErrorNote error={m.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="accent" loading={m.isPending}>{anyRequest ? 'Send booking' : 'Confirm booking'}</Button>
        </div>
      </form>
    </Modal>
  )
}

function MyRequests() {
  const q = useQuery({ queryKey: ['flight-requests'], queryFn: () => api.get<FlightRequestRow[]>('/flights/requests') })
  if (q.isLoading) return <Spinner />
  if (q.error) return <ErrorNote error={q.error} />
  if (!q.data?.length) return <Empty title="No airline fare requests">When you choose a fare from the airline API, the request appears here.</Empty>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Reference</th><th>Flight</th><th>Date</th><th>Passengers</th><th>Quoted</th><th>Status</th></tr></thead>
        <tbody>
          {q.data.map((r) => (
            <tr key={r.id}>
              <td className="font-mono font-semibold text-brand">{r.reference}<span className="block text-xs font-normal text-muted"><Clock className="mr-1 inline size-3" />{date(r.createdAt, true)}</span></td>
              <td>{r.flight}<span className="block text-xs text-muted">{r.source}</span></td>
              <td>{date(r.travelDate)}</td>
              <td>{r.adults + r.children + r.infants}</td>
              <td>{money(r.quotedTotal, r.currency)}</td>
              <td><Badge tone={REQUEST_TONE[r.status]}>{REQUEST_LABEL[r.status] ?? r.status}</Badge>{r.adminNote && <span className="mt-1 block max-w-60 text-xs text-muted">{r.adminNote}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
