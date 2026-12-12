import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { AlertTriangle, CheckCircle2, Clock, Gauge, Star } from 'lucide-react'
import { api } from '../lib/api'
import { date } from '../lib/format'
import { Button, Card, ErrorNote, cx } from './ui'

export interface SlaSupplierRow {
  sellerId: number; name: string; plan: string; market: string; requests: number; ackOnTimePct?: number | null; medianAckMin?: number | null; instant: number
  instantTicketPct?: number | null; offlineTicketPct?: number | null; breaches: number; breachKinds: Record<string, number>; slaScore?: number | null
  rating?: number | null; ratings: number; reviewsAsked: number; reviewRatePct?: number | null; travellerRating?: number | null; travellerReviews: number
}
export interface SlaReport {
  days: number; ackMinutes: number; ticketHours: number; instantTicketHours: number; requests: number; ackOnTimePct?: number | null; medianAckMin?: number | null
  instant: number; instantTicketPct?: number | null; offlineTicketPct?: number | null; breaches: number; rating?: number | null; ratings: number; reviewsAsked: number
  reviewRatePct?: number | null; travellerRating?: number | null; travellerReviews: number; suppliers: SlaSupplierRow[]; tips: string[]
}

export const BREACH_LABEL: Record<string, string> = {
  NotAcknowledged: 'Not acknowledged in time', Expired: 'Request expired', TicketLate: 'Ticket late', RefundOverdue: 'Refund overdue', Complaint: 'Complaint upheld', Other: 'Other', BookedElsewhere: 'Buyer booked elsewhere',
}

/** Good / watch / poor, always with an icon and a word (never colour alone). */
export function Level({ pct, suffix = '%' }: { pct?: number | null; suffix?: string }) {
  if (pct == null) return <span className="text-muted">—</span>
  const [tone, Icon, word] = pct >= 90 ? ['text-emerald-700', CheckCircle2, 'good'] as const : pct >= 70 ? ['text-amber-700', Clock, 'watch'] as const : ['text-red-700', AlertTriangle, 'poor'] as const
  return <span className={cx('inline-flex items-center gap-1 font-semibold tabular-nums', tone)} title={word}><Icon className="size-3.5" />{pct}{suffix}</span>
}

export const minutes = (m?: number | null) => m == null ? '—' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${Math.round(m / 1440)} d`
export const stars = (r?: number | null, n?: number) => r == null ? '—' : `${r.toFixed(1)}★${n != null ? ` (${n})` : ''}`

/** The key indicators as tiles. */
export function SlaTiles({ r }: { r: SlaReport }) {
  const tiles: [string, React.ReactNode, string][] = [
    ['Answered on time', <Level pct={r.ackOnTimePct} />, `Acknowledged within ${r.ackMinutes} min · ${r.requests} request${r.requests === 1 ? '' : 's'}`],
    ['Typical answer time', <span className="tabular-nums">{minutes(r.medianAckMin)}</span>, 'Median, offline and request bookings'],
    ['Tickets on time: offline', <Level pct={r.offlineTicketPct} />, `Within ${r.ticketHours} h of confirming`],
    ['Tickets on time: instant', <Level pct={r.instantTicketPct} />, `Within ${r.instantTicketHours} h · ${r.instant} instant booking${r.instant === 1 ? '' : 's'}`],
    ['SLA breaches', <span className={cx('tabular-nums', r.breaches > 0 && 'text-red-700')}>{r.breaches}</span>, 'Not excused'],
    ['Agent rating', <span className="tabular-nums">{stars(r.rating, r.ratings)}</span>, r.reviewRatePct != null ? `${r.reviewRatePct}% of asked buyers rated` : 'Buyers are asked after travel'],
    ['Traveller rating', <span className="tabular-nums">{stars(r.travellerRating, r.travellerReviews)}</span>, 'From portal travellers'],
  ]
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
      {tiles.map(([l, v, h]) => (
        <div key={l} className="rounded-xl border border-line bg-white px-4 py-3">
          <p className="text-xs text-muted">{l}</p><p className="text-xl font-bold text-ink">{v}</p><p className="mt-0.5 text-[11px] leading-tight text-muted">{h}</p>
        </div>
      ))}
    </div>
  )
}

/** Supplier: my SLA (on the Trust page), with what to improve and traveller reviews. */
export function MySla() {
  const [days, setDays] = useState(90)
  const q = useQuery({ queryKey: ['my-sla', days], queryFn: () => api.get<SlaReport>(`/trust/my-sla?days=${days}`) })
  const tr = useQuery({ queryKey: ['traveller-reviews'], queryFn: () => api.get<{ stars: number; comment?: string | null; name?: string | null; title: string; createdAt: string; agency?: string | null }[]>('/trust/traveller-reviews') })
  return (
    <Card className="mt-6" title={<span className="flex items-center gap-2"><Gauge className="size-4" /> My SLA: the key indicators buyers see</span>}
      action={<select className="input w-auto py-1 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select>}>
      {!q.data ? <ErrorNote error={q.error} /> : (
        <>
          <SlaTiles r={q.data} />
          {q.data.tips.length > 0 && (
            <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <p className="mb-1 font-semibold">To improve your SLA</p>
              <ul className="list-disc space-y-0.5 pl-5">{q.data.tips.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}
          {q.data.suppliers[0] && Object.keys(q.data.suppliers[0].breachKinds).length > 0 && (
            <p className="mt-3 text-xs text-muted">Breaches: {Object.entries(q.data.suppliers[0].breachKinds).map(([k, v]) => `${BREACH_LABEL[k] ?? k} ${v}`).join(' · ')}</p>
          )}
        </>
      )}
      {!!tr.data?.length && (
        <div className="mt-4">
          <p className="label">What travellers say (portal bookings)</p>
          <ul className="space-y-2">{tr.data.map((r, i) => (
            <li key={i} className="rounded-lg bg-paper p-3 text-sm"><b className="text-amber-600">{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</b> · {r.name ?? 'Traveller'}{r.agency ? ` (via ${r.agency})` : ''} · <span className="text-muted">{r.title} · {date(r.createdAt)}</span>{r.comment && <p className="mt-1">{r.comment}</p>}</li>
          ))}</ul>
        </div>
      )}
    </Card>
  )
}

interface ToRate { bookingId: number; reference: string; title: string; category: string; seller: string; travelDate?: string | null; asked: boolean }

/** Buyer: trips to rate, at the top of My Trips (the review alert links here with ?rate=). */
export function ToRateCard() {
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const focus = Number(params.get('rate') || 0)
  const q = useQuery({ queryKey: ['to-rate'], queryFn: () => api.get<ToRate[]>('/bookings/to-rate') })
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (focus && q.data?.some((x) => x.bookingId === focus)) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [focus, q.data])
  if (!q.data?.length) return null
  return (
    <div ref={ref}>
      <Card className="mb-4 border-amber-300" title={<span className="flex items-center gap-2"><Star className="size-4 text-amber-500" /> Rate your suppliers ({q.data.length})</span>}>
        <p className="-mt-1 mb-3 text-xs text-muted">Your rating builds each supplier's score: it helps every agent choose reliable suppliers. 10 seconds per trip.</p>
        <ul className="divide-y divide-line">
          {q.data.map((t) => <RateRow key={t.bookingId} t={t} highlight={t.bookingId === focus} onDone={() => { void qc.invalidateQueries({ queryKey: ['to-rate'] }); void qc.invalidateQueries({ queryKey: ['bookings'] }) }} />)}
        </ul>
      </Card>
    </div>
  )
}

function RateRow({ t, highlight, onDone }: { t: ToRate; highlight: boolean; onDone: () => void }) {
  const [n, setN] = useState(0)
  const [hover, setHover] = useState(0)
  const [note, setNote] = useState('')
  const send = useMutation({ mutationFn: () => api.post(`/bookings/${t.bookingId}/rate`, { stars: n, comment: note || null }), onSuccess: onDone })
  return (
    <li className={cx('flex flex-wrap items-center gap-3 py-2.5', highlight && 'rounded-lg bg-amber-50 px-2')}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{t.title}</p>
        <p className="text-xs text-muted">{t.seller} · {t.reference}{t.travelDate ? ` · ${date(t.travelDate)}` : ''}</p>
      </div>
      <div className="flex items-center" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label={`Rate ${t.seller}`}>
        {[1, 2, 3, 4, 5].map((i) => (
          <button key={i} type="button" role="radio" aria-checked={n === i} aria-label={`${i} star${i > 1 ? 's' : ''}`} onMouseEnter={() => setHover(i)} onClick={() => setN(i)}
            className={cx('px-0.5 text-2xl leading-none', (hover || n) >= i ? 'text-amber-500' : 'text-line')}>★</button>
        ))}
      </div>
      {n > 0 && <input className="input w-56 py-1.5 text-sm" placeholder={n <= 3 ? 'What went wrong? (optional)' : 'Comment (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />}
      <Button size="sm" disabled={!n} loading={send.isPending} onClick={() => send.mutate()}>Send</Button>
      <ErrorNote error={send.error} />
    </li>
  )
}
