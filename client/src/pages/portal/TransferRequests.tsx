import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { CarFront, Check, Clock, Gauge, MapPin, Send, Users, Zap } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Badge, Button, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Tabs, cx } from '../../components/ui'
import { SlaLine, type TrustBadges } from '../../components/TrustBadges'
import { confirmBox } from '../../components/Dialogs'

// ---------------- Types (match Infrastructure/TransferRequests.cs) ----------------
export interface TransferQuote { id: number; supplier: string; supplierId: number; inventoryId: number; vehicle: string; vehicleType?: string | null; seats?: number | null; price: number; currency: string; note?: string | null; status: 'Offered' | 'Accepted' | 'Declined' | 'Withdrawn'; createdAt: string; trust?: TrustBadges | null }
export interface TransferRequest {
  id: number; reference: string; from: string; to: string; city?: string | null; km?: number | null; minutes?: number | null; pickupAt: string; return: boolean; returnAt?: string | null
  adults: number; children: number; infants: number; bags: number; vehicleType?: string | null; pickupAddress?: string | null; dropAddress?: string | null; flightNumber?: string | null; notes?: string | null
  mode: 'Quotes' | 'FirstAccept'; suggestedPrice?: number | null; currency: string; status: 'Open' | 'Booked' | 'Expired' | 'Cancelled'; expiresAt: string; bookingId?: number | null; bookingReference?: string | null
  suppliersAlerted: number; createdAt: string; buyer?: string | null; quotes: TransferQuote[]; myQuote?: TransferQuote | null
}
interface MyCar { id: number; title: string; vehicleType?: string | null; seats?: number | null; bags?: number | null; currency: string; kmPrice?: number | null }

const STATUS_TONE = { Open: 'blue', Booked: 'green', Expired: 'gray', Cancelled: 'gray' } as const
const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const left = (s: string) => { const m = Math.round((new Date(s + (s.endsWith('Z') ? '' : 'Z')).getTime() - Date.now()) / 60000); return m <= 0 ? 'time is up' : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min left` : `${m} min left` }

/** Transfer requests: the agency's own requests with the prices suppliers sent, and (for suppliers) requests in their cities to answer. */
export default function TransferRequests() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') === 'incoming' ? 'incoming' : 'mine'
  return (
    <>
      <PageHeader title="Transfer requests" subtitle="Pickup and drop anywhere: when no supplier has a price for a route, send a request from Search → Transfers. Suppliers in the city answer with a price, or the first to accept gets it."
        action={<Link to="/app/search?cat=Transfer"><Button><Send className="size-4" /> New request</Button></Link>} />
      <Tabs value={tab} onChange={(t) => setSp(t === 'mine' ? {} : { tab: t })} tabs={[{ value: 'mine', label: 'My requests' }, { value: 'incoming', label: 'To answer (supplier)' }]} />
      {tab === 'mine' ? <Mine /> : <Incoming />}
    </>
  )
}

function Trip({ r }: { r: TransferRequest }) {
  const pax = r.adults + r.children + r.infants
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted">{r.reference}</span><b className="truncate">{r.from} → {r.to}</b>
        <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>{r.mode === 'FirstAccept' && <Badge tone="amber"><Zap className="mr-0.5 inline size-3" />First to accept</Badge>}</p>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{when(r.pickupAt)}{r.return && r.returnAt ? ` · return ${when(r.returnAt)}` : ''}</span>
        {r.km != null && <span className="inline-flex items-center gap-1"><Gauge className="size-3.5" />about {Math.round(r.km)} km</span>}
        <span className="inline-flex items-center gap-1"><Users className="size-3.5" />{pax} passenger{pax === 1 ? '' : 's'}, {r.bags} bag{r.bags === 1 ? '' : 's'}</span>
        {r.vehicleType && <span className="inline-flex items-center gap-1"><CarFront className="size-3.5" />{r.vehicleType}</span>}
        {r.flightNumber && <span>{r.flightNumber}</span>}
      </p>
      {(r.pickupAddress || r.dropAddress || r.notes) && <p className="mt-1 text-xs text-muted"><MapPin className="mr-1 inline size-3" />{[r.pickupAddress && `From: ${r.pickupAddress}`, r.dropAddress && `To: ${r.dropAddress}`, r.notes].filter(Boolean).join(' · ')}</p>}
    </div>
  )
}

function Mine() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['transfer-requests', 'mine'], queryFn: () => api.get<TransferRequest[]>('/transfer-requests/mine'), refetchInterval: 30_000 })
  const accept = useMutation({ mutationFn: ({ id, qid }: { id: number; qid: number }) => api.post(`/transfer-requests/${id}/quotes/${qid}/accept`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['transfer-requests'] }) })
  const cancel = useMutation({ mutationFn: (id: number) => api.post(`/transfer-requests/${id}/cancel`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['transfer-requests'] }) })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No transfer requests yet">Search a pickup and drop in Search → Transfers. When nobody has a price, send a request from there.</Empty>
  return (
    <div className="space-y-3">
      <ErrorNote error={accept.error || cancel.error} />
      {q.data.map((r) => (
        <div key={r.id} className="rounded-2xl border border-line bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Trip r={r} />
            <div className="text-right text-sm">
              {r.status === 'Open' && <p className="text-muted">{r.mode === 'FirstAccept' ? `Offered ${money(r.suggestedPrice, r.currency)} · ` : ''}sent to {r.suppliersAlerted} supplier{r.suppliersAlerted === 1 ? '' : 's'} · {left(r.expiresAt)}</p>}
              {r.bookingReference && <Link to="/app/trips" className="font-semibold text-brand">Booking {r.bookingReference}</Link>}
              {r.status === 'Open' && <Button size="sm" variant="ghost" className="mt-1" onClick={async () => await confirmBox('Cancel this request?') && cancel.mutate(r.id)}>Cancel request</Button>}
            </div>
          </div>
          {r.quotes.length > 0 && (
            <div className="mt-3 space-y-2 border-t border-line pt-3">
              {r.quotes.map((x, k) => (
                <div key={x.id} className={cx('flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3', x.status === 'Accepted' ? 'border-emerald-300 bg-emerald-50' : 'border-line')}>
                  <div className="min-w-0 text-sm">
                    <p><b>{x.supplier}</b>{k === 0 && r.status === 'Open' && r.quotes.length > 1 && <Badge tone="green" className="ml-2">Lowest</Badge>}</p>
                    <p className="text-muted">{x.vehicle}{x.seats ? ` · ${x.seats} seats` : ''}{x.note ? ` · ${x.note}` : ''}</p>
                    <SlaLine trust={x.trust} />
                  </div>
                  <div className="flex items-center gap-3">
                    <b className="text-lg">{money(x.price, x.currency)}</b>
                    {r.status === 'Open' && x.status === 'Offered' && <Button size="sm" loading={accept.isPending} onClick={async () => await confirmBox(`Book ${x.supplier} for ${money(x.price, x.currency)}?`) && accept.mutate({ id: r.id, qid: x.id })}><Check className="size-4" /> Book</Button>}
                    {x.status !== 'Offered' && <Badge tone={x.status === 'Accepted' ? 'green' : 'gray'}>{x.status}</Badge>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {r.status === 'Open' && r.mode === 'Quotes' && r.quotes.length === 0 && <p className="mt-3 border-t border-line pt-3 text-sm text-muted">Waiting for prices from suppliers…</p>}
        </div>
      ))}
    </div>
  )
}

function Incoming() {
  const q = useQuery({ queryKey: ['transfer-requests', 'incoming'], queryFn: () => api.get<TransferRequest[]>('/transfer-requests/incoming'), refetchInterval: 30_000 })
  const [answer, setAnswer] = useState<TransferRequest | null>(null)
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No requests in your cities">Requests appear here when an agency needs a transfer in a city your car listings serve (listing city, places covered, rate-card places and price-by-km cities).</Empty>
  return (
    <div className="space-y-3">
      {q.data.map((r) => (
        <div key={r.id} className="rounded-2xl border border-line bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><p className="mb-1 text-xs text-muted">From {r.buyer}</p><Trip r={r} /></div>
            <div className="text-right text-sm">
              {r.mode === 'FirstAccept' && r.suggestedPrice != null && <p><b className="text-lg">{money(r.suggestedPrice, r.currency)}</b><span className="block text-xs text-muted">offered price</span></p>}
              {r.myQuote && <p>Your price <b>{money(r.myQuote.price, r.myQuote.currency)}</b> <Badge tone={r.myQuote.status === 'Accepted' ? 'green' : r.myQuote.status === 'Offered' ? 'blue' : 'gray'}>{r.myQuote.status === 'Offered' ? 'Sent' : r.myQuote.status}</Badge></p>}
              {r.status === 'Open' && <p className="text-xs text-muted">{left(r.expiresAt)}</p>}
              {r.status === 'Open' && <Button size="sm" className="mt-1" onClick={() => setAnswer(r)}>{r.mode === 'FirstAccept' ? <><Zap className="size-4" /> Accept</> : r.myQuote ? 'Change price' : <><Send className="size-4" /> Send price</>}</Button>}
              {r.status === 'Booked' && r.myQuote?.status === 'Accepted' && <Link to="/app/sales" className="font-semibold text-brand">Booked with you: open Sales</Link>}
            </div>
          </div>
        </div>
      ))}
      {answer && <AnswerModal r={answer} onClose={() => setAnswer(null)} />}
    </div>
  )
}

function AnswerModal({ r, onClose }: { r: TransferRequest; onClose: () => void }) {
  const qc = useQueryClient()
  const cars = useQuery({ queryKey: ['transfer-cars', r.id], queryFn: () => api.get<MyCar[]>(`/transfer-requests/my-cars?request=${r.id}`) })
  const [carId, setCarId] = useState<number | ''>(r.myQuote?.inventoryId ?? '')
  const [price, setPrice] = useState(r.myQuote ? String(r.myQuote.price) : '')
  const [note, setNote] = useState(r.myQuote?.note ?? '')
  const car = cars.data?.find((c) => c.id === carId)
  const first = r.mode === 'FirstAccept'
  const send = useMutation({
    mutationFn: () => first ? api.post(`/transfer-requests/${r.id}/accept`, { inventoryId: carId }) : api.post(`/transfer-requests/${r.id}/quote`, { inventoryId: carId, price: Number(price), note }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['transfer-requests'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={first ? `Accept ${r.reference}` : `Your price for ${r.reference}`} size="md">
      <div className="space-y-3">
        <div className="rounded-xl bg-paper p-3 text-sm"><Trip r={r} /></div>
        {cars.isLoading ? <Spinner /> : !cars.data?.length ? <Empty title="No active car listings">Add a car listing (My Inventory → Car) to answer transfer requests.</Empty> : <>
          <Select label="Which car" value={carId} onChange={(e) => { const id = Number(e.target.value) || ''; setCarId(id); const c = cars.data?.find((x) => x.id === id); if (!first && c?.kmPrice && !price) setPrice(String(Math.round(c.kmPrice))) }} required>
            <option value="">Choose your car</option>
            {cars.data.map((c) => <option key={c.id} value={c.id}>{c.title}{c.seats ? ` · ${c.seats} seats` : ''}{c.kmPrice ? ` · your km rate ${money(c.kmPrice, c.currency)}` : ''}</option>)}
          </Select>
          {first ? <p className="text-sm">You accept <b>{money(r.suggestedPrice, r.currency)}</b> for the whole trip. The booking is created at once on the car you choose; then confirm it and send the driver details.</p> : <>
            <Input label={`Your price for the whole trip (${car?.currency ?? 'INR'})`} type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} hint={car?.kmPrice ? `Your price-by-km rate gives ${money(car.kmPrice, car.currency)}.` : r.return ? 'Return trip: include both ways.' : undefined} required />
            <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Innova Crysta, child seat included" />
          </>}
        </>}
        <ErrorNote error={send.error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button onClick={() => send.mutate()} loading={send.isPending} disabled={!carId || (!first && !(Number(price) > 0))}>{first ? 'Accept and book' : 'Send price'}</Button>
        </div>
      </div>
    </Modal>
  )
}
