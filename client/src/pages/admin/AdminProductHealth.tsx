import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Eye, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { CATEGORIES } from '../../lib/categories'
import { Badge, Button, Card, Empty, ErrorNote, Modal, PageHeader, Spinner, cx } from '../../components/ui'
import { promptBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

/**
 * Admin → Marketplace → Product health (owner, 24 Nov 2026: "i need to check product health"; admin only views and controls; "block at rare,
 * with remark and notification"): how every listing is doing in the period: views and price checks by agents, requests, confirmed bookings,
 * look-to-book, revenue, cancellations, stock, dates, content, trust hold, price vs market, rating; a score (Healthy / Watch / Poor) and flags.
 * The only action is the rare "Take off sale" with a remark; the agency is told.
 */
type Tone = 'green' | 'amber' | 'red' | 'gray' | 'blue'
interface Flag { key: string; label: string; tone: Tone }
interface Row {
  id: number; title: string; category: string; sellerId: number; seller: string; status: string; visibility: string; mode: string; currency: string; price: number; marketPrice?: number | null
  views: number; quotes: number; requests: number; confirmed: number; lost: number; revenue: number; conversion?: number | null; available: number; total: number; endDate?: string | null
  daysLeft?: number | null; contentScore: number; trustHold: boolean; rating?: number | null; ratings: number; lastBookedAt?: string | null; score: number; band: string; flags: Flag[]
}
interface Data { summary: { listings: number; healthy: number; watch: number; poor: number; offSale: number; flags: Record<string, number>; views: number; requests: number; confirmed: number }; rows: Row[]; allFlags: Flag[]; days: number }
interface Day { day: string; views: number; quotes: number; requests: number; confirmed: number }
const BAND: Record<string, Tone> = { Healthy: 'green', Watch: 'amber', Poor: 'red', 'Off sale': 'gray' }

export default function AdminProductHealth() {
  const [days, setDays] = useState(30)
  const [category, setCategory] = useState('')
  const [band, setBand] = useState('')
  const [flag, setFlag] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Row | null>(null)
  const params = new URLSearchParams({ days: String(days), ...(category ? { category } : {}), ...(band ? { band } : {}), ...(flag ? { flag } : {}), ...(q.trim().length > 1 ? { q: q.trim() } : {}) })
  const d = useQuery({ queryKey: ['admin', 'product-health', params.toString()], queryFn: () => api.get<Data>(`/admin/product-health?${params}`) })
  const s = d.data?.summary
  const tile = (label: string, n: number | undefined, value: string, tone: string) => (
    <button type="button" onClick={() => setBand(band === value ? '' : value)} className={cx('card flex flex-col items-start p-4 text-left hx-lift', band === value && 'ring-2 ring-brand')}>
      <span className="text-xs font-semibold text-muted uppercase">{label}</span><b className={cx('text-2xl tabular-nums', tone)}>{n ?? '—'}</b>
    </button>
  )
  return (
    <>
      <PageHeader title="Content health" subtitle="How every listing is doing: looks, requests, bookings, stock, dates, content, price and rating. View only; deals stay between buyer and supplier." />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-health-tiles>
        {tile('Healthy', s?.healthy, 'Healthy', 'text-emerald-700')}{tile('Watch', s?.watch, 'Watch', 'text-amber-700')}{tile('Poor', s?.poor, 'Poor', 'text-red-700')}{tile('Off sale', s?.offSale, 'Off sale', 'text-muted')}
      </div>
      {s && <p className="mb-3 text-sm text-muted">{s.listings} listings · last {days} days: <b>{s.views}</b> views by agents, <b>{s.requests}</b> requests, <b>{s.confirmed}</b> confirmed.</p>}
      <div className="mb-3 flex flex-wrap gap-2">
        {(d.data?.allFlags ?? []).filter((f) => (s?.flags[f.key] ?? 0) > 0).map((f) => (
          <button key={f.key} type="button" onClick={() => setFlag(flag === f.key ? '' : f.key)} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', flag === f.key ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')} data-health-flag={f.key}>
            {f.label} <span className="opacity-70">{s?.flags[f.key]}</span>
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" /><input className="input w-64 pl-8" placeholder="Listing or agency" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="input w-40" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Product"><option value="">All products</option>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select>
        <select className="input w-36" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period"><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>
      </div>
      <ErrorNote error={d.error} />
      {d.isLoading ? <Spinner /> : !d.data?.rows.length ? <Empty title="No listings match" /> : (
        <Card className="overflow-hidden">
          <div className="-mx-5 -my-5 overflow-x-auto">
            <table className="table" data-health-table>
              <thead><tr><th>Listing</th><th>Health</th><th className="text-right">Views</th><th className="text-right">Requests</th><th className="text-right">Confirmed</th><th className="text-right">Look-to-book</th><th>Stock</th><th>Flags</th></tr></thead>
              <tbody>{d.data.rows.map((r) => (
                <tr key={r.id} className="cursor-pointer" onClick={() => setOpen(r)}>
                  <td className="max-w-72"><b className="block truncate">{r.title}</b><span className="text-xs text-muted">{r.category} · {r.seller}</span></td>
                  <td><Badge tone={BAND[r.band]}>{r.band}</Badge>{r.band !== 'Off sale' && <span className="ml-1 text-xs text-muted tabular-nums">{r.score}</span>}</td>
                  <td className="text-right tabular-nums">{r.views}</td>
                  <td className="text-right tabular-nums">{r.requests}</td>
                  <td className="text-right tabular-nums">{r.confirmed}</td>
                  <td className="text-right text-sm tabular-nums">{r.conversion != null ? `${r.conversion}%` : '—'}</td>
                  <td className="text-xs whitespace-nowrap">{r.total > 0 ? `${r.available} / ${r.total}` : '—'}{r.daysLeft != null && <span className="block text-muted">{r.daysLeft < 0 ? 'dates over' : `${r.daysLeft} days left`}</span>}</td>
                  <td><div className="flex max-w-80 flex-wrap gap-1">{r.flags.map((f) => <Badge key={f.key} tone={f.tone}>{f.label}</Badge>)}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}
      {open && <Detail r={open} days={days} onClose={() => setOpen(null)} />}
    </>
  )
}

function Detail({ r, days, onClose }: { r: Row; days: number; onClose: () => void }) {
  const qc = useQueryClient()
  const series = useQuery({ queryKey: ['admin', 'product-health', r.id, days], queryFn: () => api.get<Day[]>(`/admin/product-health/${r.id}/days?days=${days}`) })
  const setStatus = useMutation({
    mutationFn: (b: { status: string; reason?: string }) => api.patch(`/admin/inventory/${r.id}/status`, b),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'product-health'] }); onClose() },
  })
  const max = Math.max(1, ...(series.data ?? []).map((x) => x.views))
  const facts: [string, string][] = [
    ['Price', `${money(r.price, r.currency)}${r.marketPrice ? ` · market ${money(r.marketPrice, r.currency)}` : ''}`],
    ['Price checks', String(r.quotes)], ['Cancelled / rejected', String(r.lost)], ['Revenue (confirmed)', money(r.revenue, r.currency)],
    ['Listing content', `${r.contentScore}%`], ['Rating', r.rating != null ? `${r.rating} ★ (${r.ratings})` : 'No ratings yet'],
    ['Last booking', r.lastBookedAt ? date(r.lastBookedAt) : 'None'], ['Ends', r.endDate ? date(r.endDate) : 'Open'],
    ['Sold as', `${r.mode} · ${r.visibility}`], ['Status', r.status],
  ]
  return (
    <Modal open onClose={onClose} title={r.title} size="lg">
      <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={BAND[r.band]}>{r.band}{r.band !== 'Off sale' ? ` · ${r.score}` : ''}</Badge><span className="text-muted">{r.category} · {r.seller}</span>
        <Link className="ml-auto font-semibold text-brand" to={`/admin/agents?q=${encodeURIComponent(r.seller)}`}>Agency</Link></div>
      {r.flags.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{r.flags.map((f) => <Badge key={f.key} tone={f.tone}>{f.label}</Badge>)}</div>}
      <div className="mt-4">
        <p className="label flex items-center gap-1"><Activity className="size-3.5" /> Last {days} days: views (bars), requests and confirmed (dots)</p>
        {series.isLoading ? <Spinner /> : (
          <div className="flex h-28 items-end gap-[2px] rounded-lg border border-line bg-paper p-2" data-health-chart>
            {(series.data ?? []).map((x) => (
              <div key={x.day} className="relative flex h-full flex-1 flex-col justify-end" title={`${date(x.day)}: ${x.views} views, ${x.quotes} price checks, ${x.requests} requests, ${x.confirmed} confirmed`}>
                <div className="rounded-t bg-brand/60" style={{ height: `${(x.views / max) * 100}%`, minHeight: x.views ? 2 : 0 }} />
                {x.requests > 0 && <span className={cx('absolute -top-1 left-1/2 size-2 -translate-x-1/2 rounded-full', x.confirmed ? 'bg-emerald-600' : 'bg-accent')} />}
              </div>
            ))}
          </div>
        )}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-lg bg-paper p-2"><dt className="flex items-center gap-1 text-xs text-muted"><Eye className="size-3" /> Views</dt><dd className="font-semibold">{r.views}</dd></div>
        <div className="rounded-lg bg-paper p-2"><dt className="text-xs text-muted">Requests → confirmed</dt><dd className="font-semibold">{r.requests} → {r.confirmed}</dd></div>
        <div className="rounded-lg bg-paper p-2"><dt className="text-xs text-muted">Look-to-book</dt><dd className="font-semibold">{r.conversion != null ? `${r.conversion}%` : '—'}</dd></div>
        {facts.map(([k, v]) => <div key={k} className="rounded-lg bg-paper p-2"><dt className="text-xs text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
      </dl>
      <div className="mt-5 rounded-lg border border-line p-3 text-sm">
        <p className="text-muted">Admin only watches. Prices, stock and deals are the supplier's. Take a listing off sale only when it breaks the rules; the agency is told with your remark.</p>
        <div className="mt-2 flex gap-2">
          {r.status === 'Active'
            ? <Button size="sm" variant="danger" loading={setStatus.isPending} onClick={async () => { const reason = await promptBox(`Take "${r.title}" off sale? Write the remark the agency will get.`, { title: 'Take off sale', required: true, multiline: true, okLabel: 'Take off sale' }); if (reason?.trim()) setStatus.mutate({ status: 'Paused', reason: reason.trim() }) }}>Take off sale</Button>
            : r.status === 'Paused' && <Button size="sm" variant="outline" loading={setStatus.isPending} onClick={() => setStatus.mutate({ status: 'Active', reason: `Checked by ${brandName()}` })}>Put back on sale</Button>}
        </div>
        <ErrorNote error={setStatus.error} />
      </div>
    </Modal>
  )
}
