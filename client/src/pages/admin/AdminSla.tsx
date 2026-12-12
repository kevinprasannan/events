import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, Send } from 'lucide-react'
import { api } from '../../lib/api'
import { csvCell } from '../../lib/csv'
import { BREACH_LABEL, Level, SlaTiles, minutes, stars, type SlaReport, type SlaSupplierRow } from '../../components/Sla'
import { Button, Card, Notice, PageHeader, Spinner, cx } from '../../components/ui'
import { plural } from '../../lib/format'

type SortKey = 'slaScore' | 'ackOnTimePct' | 'medianAckMin' | 'offlineTicketPct' | 'instantTicketPct' | 'breaches' | 'rating' | 'reviewRatePct' | 'travellerRating' | 'requests' | 'name'

/** Admin: SLA is the key indicator. Every supplier's answer time, tickets on time, breaches and reviews. */
export default function AdminSla() {
  const [days, setDays] = useState(90)
  const [sort, setSort] = useState<{ k: SortKey; asc: boolean }>({ k: 'slaScore', asc: true })
  const [q, setQ] = useState('')
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'sla', days], queryFn: () => api.get<SlaReport>(`/admin/sla?days=${days}`) })
  const run = useMutation({ mutationFn: () => api.post<{ asked: number; reminded: number; travellers: number }>('/admin/sla/run-reviews', {}) })

  const rows = useMemo(() => {
    const list = (data?.suppliers ?? []).filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase()))
    const val = (r: SlaSupplierRow) => r[sort.k] as number | string | null | undefined
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b)
      if (x == null && y == null) return 0
      if (x == null) return 1
      if (y == null) return -1
      const c = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
      return sort.asc ? c : -c
    })
  }, [data, sort, q])

  if (isLoading || !data) return <Spinner />
  const th = (k: SortKey, label: string, right = true) => (
    <th className={cx(right && 'text-right')}><button type="button" className="uppercase" onClick={() => setSort((s) => ({ k, asc: s.k === k ? !s.asc : k !== 'breaches' && k !== 'medianAckMin' ? true : false }))}>{label}{sort.k === k ? (sort.asc ? ' ▲' : ' ▼') : ''}</button></th>
  )
  const csv = () => {
    const head = ['Supplier', 'Plan', 'Market', 'Requests', 'Answered on time %', 'Median answer (min)', 'Instant bookings', 'Instant tickets on time %', 'Offline tickets on time %', 'Breaches', 'SLA score', 'Agent rating', 'Ratings', 'Asked to rate', 'Review rate %', 'Traveller rating', 'Traveller reviews']
    const lines = [head.join(',')].concat(rows.map((r) => [csvCell(r.name), r.plan, r.market, r.requests, r.ackOnTimePct ?? '', r.medianAckMin ?? '', r.instant, r.instantTicketPct ?? '', r.offlineTicketPct ?? '', r.breaches, r.slaScore ?? '', r.rating ?? '', r.ratings, r.reviewsAsked, r.reviewRatePct ?? '', r.travellerRating ?? '', r.travellerReviews].join(',')))
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = `sla-${days}-days.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <PageHeader title="SLA & reviews" subtitle="SLA is the key indicator: how fast suppliers answer, tickets on time (offline and instant), breaches, and what buyers and travellers say."
        action={<div className="flex items-center gap-2">
          <select className="input w-auto py-1.5 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select>
          <Button size="sm" variant="outline" onClick={() => run.mutate()} loading={run.isPending} title="Normally sent every hour"><Send className="size-4" /> Send review requests now</Button>
        </div>} />
      {run.data && <div className="mb-3"><Notice tone="green">Review requests: {plural(run.data.asked, 'buyer')} asked, {run.data.reminded} reminded, {plural(run.data.travellers, 'traveller')} sent a link.</Notice></div>}
      <SlaTiles r={data} />
      <p className="mt-2 text-xs text-muted">
        Offline and request bookings run on the SLA from the start (acknowledge within {data.ackMinutes} min, ticket within {data.ticketHours} h). Instant (online) bookings have no answer timer;
        they need the ticket within {data.instantTicketHours} h, and if an instant booking gets stuck it falls back to the offline SLA. Change the numbers in Supplier Trust and Complaints &amp; SLA.
      </p>

      <Card className="mt-5 overflow-x-auto p-0" title="Suppliers" action={<div className="flex items-center gap-2">
        <input type="search" enterKeyHint="search" className="input w-48 py-1.5 text-sm" placeholder="Find supplier" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size="sm" variant="ghost" onClick={csv} disabled={!rows.length}><Download className="size-4" /> CSV</Button></div>}>
        <table className="table">
          <thead><tr>
            {th('name', 'Supplier', false)}{th('requests', 'Requests')}{th('ackOnTimePct', 'Answered on time')}{th('medianAckMin', 'Typical answer')}
            {th('offlineTicketPct', 'Tickets: offline')}{th('instantTicketPct', 'Tickets: instant')}{th('breaches', 'Breaches')}{th('slaScore', 'SLA score')}
            {th('rating', 'Agent rating')}{th('reviewRatePct', 'Review rate')}{th('travellerRating', 'Traveller rating')}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sellerId}>
                <td><p className="font-medium text-ink">{r.name}</p><p className="text-[11px] text-muted">{r.plan} · {r.market}</p></td>
                <td className="text-right tabular-nums">{r.requests}{r.instant ? <span className="block text-[11px] text-muted">+{r.instant} instant</span> : null}</td>
                <td className="text-right"><Level pct={r.ackOnTimePct} /></td>
                <td className="text-right tabular-nums">{minutes(r.medianAckMin)}</td>
                <td className="text-right"><Level pct={r.offlineTicketPct} /></td>
                <td className="text-right"><Level pct={r.instantTicketPct} /></td>
                <td className="text-right tabular-nums" title={Object.entries(r.breachKinds).map(([k, v]) => `${BREACH_LABEL[k] ?? k}: ${v}`).join('\n')}>
                  <span className={cx(r.breaches > 0 && 'font-semibold text-red-700')}>{r.breaches}</span>
                </td>
                <td className="text-right"><Level pct={r.slaScore} suffix="" /></td>
                <td className="text-right tabular-nums">{stars(r.rating, r.ratings)}</td>
                <td className="text-right tabular-nums">{r.reviewRatePct != null ? `${r.reviewRatePct}%` : '—'}<span className="block text-[11px] text-muted">{r.reviewsAsked} asked</span></td>
                <td className="text-right tabular-nums">{stars(r.travellerRating, r.travellerReviews)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={11} className="text-center text-muted">No supplier activity in this period.</td></tr>}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-[11px] text-muted">Good ≥ 90 · watch 70–89 · poor below 70. Hover the breaches for the kinds. Sorted worst first by default.</p>
    </>
  )
}
