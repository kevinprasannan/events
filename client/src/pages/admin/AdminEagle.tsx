import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, Eye, RefreshCw, Search, ShieldCheck, ShoppingCart } from 'lucide-react'
import { api } from '../../lib/api'
import { Badge, Card, Empty, PageHeader, Spinner, cx } from '../../components/ui'

// ---------------- Types (match Infrastructure/EagleView.cs) ----------------
interface Req { type: string; ref: string; title: string; buyer?: string | null; seller?: string | null; place?: string | null; createdAt: string; dueAt?: string | null; overdue: boolean; status: string; link: string }
interface LookRow { key: string; looks: number; searches: number; views: number; quotes: number; bookings: number; ratio?: number | null }
interface Agency { id: number; agency: string; plan: string; looks: number; bookings: number; ratio?: number | null; neverBooks: boolean; spike: boolean; avgDaily: number }
interface Eagle {
  days: number; at: string; counts: { type: string; open: number; overdue: number }[]; requests: Req[]; looks: number; bookings: number; ratio?: number | null
  byAction: Record<string, number>; byActor: Record<string, number>; byCategory: LookRow[]; byPlace: LookRow[]; agencies: Agency[]; hours: { hour: string; looks: number; bookings: number }[]; alerts: string[]
}

const TYPES = ['Booking request', 'Visa application', 'Transfer request', 'Website enquiry', 'Complaint']
const utc = (s: string) => new Date(s.endsWith('Z') ? s : s + 'Z')
const ago = (s: string) => { const m = Math.max(0, Math.round((Date.now() - utc(s).getTime()) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d` }
const until = (s: string) => { const m = Math.round((utc(s).getTime() - Date.now()) / 60000); const a = Math.abs(m); const t = a < 60 ? `${a} min` : a < 2880 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} d`; return m < 0 ? `${t} late` : `in ${t}` }
const n = (v: number) => v.toLocaleString('en-IN')

/** Admin → Live Monitor (was "Eagle view"; renamed 23 Nov 2026): every open request with its SLA, and the looks (searches, views, quotes, API) against bookings, on one screen. */
export default function AdminEagle() {
  const [days, setDays] = useState(1)
  const q = useQuery({ queryKey: ['admin', 'eagle', days], queryFn: () => api.get<Eagle>(`/admin/eagle?days=${days}`), refetchInterval: 30_000 })
  const d = q.data
  return (
    <>
      <PageHeader title="Live Monitor" subtitle="Every open request across the platform with its SLA, and who is looking at what against what gets booked. Refreshes every 30 seconds."
        action={<div className="flex items-center gap-2">
          <select className="input w-40" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period"><option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
          <span className="flex items-center gap-1 text-xs text-muted"><RefreshCw className={cx('size-3.5', q.isFetching && 'animate-spin')} />{d ? new Date(d.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}</span>
        </div>} />
      {!d ? <Spinner /> : <>
        {d.alerts.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> Needs attention</p>
            <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">{d.alerts.map((a) => <li key={a}>• {a}</li>)}</ul>
          </div>
        )}
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile label="Open requests" value={n(d.requests.length)} sub={<span className={d.requests.some((r) => r.overdue) ? 'font-semibold text-red-700' : ''}>{d.requests.filter((r) => r.overdue).length} past the SLA</span>} />
          <Tile label={`Looks (${days === 1 ? '24 h' : `${days} days`})`} value={n(d.looks)} sub={`${n((d.byAction.Search ?? 0) + (d.byAction.Api ?? 0))} searches · ${n(d.byAction.View ?? 0)} views · ${n(d.byAction.Quote ?? 0)} quotes`} icon={Eye} />
          <Tile label="Bookings and orders" value={n(d.bookings)} icon={ShoppingCart} sub="network bookings + website orders" />
          <WafTile />
          <Tile label="Look-to-book" value={d.ratio != null ? `${d.ratio} : 1` : '—'} sub={d.ratio == null ? 'no bookings in the period' : d.ratio >= 1.5 ? `one booking for every ${Math.round(d.ratio)} looks` : `${n(d.bookings)} bookings from ${n(d.looks)} looks`} />
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <Requests d={d} />
          <div className="space-y-4">
            <Hours d={d} />
            <Actors d={d} />
            <LookTable title="By product" rows={d.byCategory} empty="No looks with a product yet." />
            <LookTable title="Top places" rows={d.byPlace} empty="No looks with a place yet." />
          </div>
        </div>
        <Agencies d={d} />
      </>}
    </>
  )
}

function Tile({ label, value, sub, icon: Icon }: { label: string; value: string; sub?: React.ReactNode; icon?: typeof Eye }) {
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      <p className="flex items-center gap-1 text-xs text-muted">{Icon && <Icon className="size-3.5" />}{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  )
}

function Requests({ d }: { d: Eagle }) {
  const [type, setType] = useState('')
  const [late, setLate] = useState(false)
  const [text, setText] = useState('')
  const rows = useMemo(() => d.requests.filter((r) => (!type || r.type === type) && (!late || r.overdue)
    && (!text || `${r.ref} ${r.title} ${r.buyer} ${r.seller} ${r.place}`.toLowerCase().includes(text.toLowerCase()))), [d.requests, type, late, text])
  return (
    <Card title="All open requests">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <button type="button" onClick={() => setType('')} className={cx('rounded-full border px-3 py-1 font-semibold', !type ? 'border-brand bg-brand text-on-brand' : 'border-line')}>All {d.requests.length}</button>
        {TYPES.map((t) => { const c = d.counts.find((x) => x.type === t); return (
          <button key={t} type="button" onClick={() => setType(type === t ? '' : t)} className={cx('rounded-full border px-3 py-1 font-semibold', type === t ? 'border-brand bg-brand text-on-brand' : 'border-line')}>
            {t.endsWith('y') ? `${t.slice(0, -1)}ies` : `${t}s`} {c?.open ?? 0}{c?.overdue ? <span className={cx('ml-1', type === t ? 'text-white' : 'text-red-700')}>· {c.overdue} late</span> : null}
          </button>) })}
        <label className="ml-auto flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={late} onChange={(e) => setLate(e.target.checked)} /> Past the SLA only</label>
      </div>
      <label className="relative mb-3 block"><Search className="absolute top-2.5 left-3 size-4 text-muted" /><input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search reference, agency, place…" value={text} onChange={(e) => setText(e.target.value)} /></label>
      {rows.length === 0 ? <Empty title="Nothing open here">All caught up.</Empty> : (<>
        {/* Phones: one card per request (27 Nov 2026). */}
        <div className="max-h-[640px] divide-y divide-line overflow-y-auto rounded-xl border border-line md:hidden" data-eagle-cards>
          {rows.slice(0, 300).map((r) => (
            <div key={`${r.type}-${r.ref}-${r.title}`} className={cx('p-3', r.overdue && 'bg-red-50/60')} data-eagle-card>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold tracking-wide text-muted uppercase">{r.type}</span>
                <span className="text-xs whitespace-nowrap">{r.dueAt ? <span className={r.overdue ? 'font-semibold text-red-700' : 'text-muted'}>SLA {until(r.dueAt)}</span> : r.overdue ? <Badge tone="red">Late</Badge> : null}</span>
              </div>
              <p className="mt-0.5 text-sm"><Link to={r.link} className="font-mono text-xs text-brand">{r.ref}</Link> {r.title}</p>
              {r.place && <p className="text-xs text-muted">{r.place}</p>}
              <p className="mt-1 text-xs">{r.buyer ?? '—'} <span className="text-muted">→ {r.seller ?? '—'}</span></p>
              <p className="mt-1 text-xs text-muted">Open for {ago(r.createdAt)} · {r.status}</p>
            </div>
          ))}
        </div>
        <div className="table-wrap max-h-[640px] overflow-y-auto max-md:hidden">
          <table className="table text-sm">
            <thead className="sticky top-0 bg-white"><tr><th>Request</th><th>Buyer → supplier</th><th>Open for</th><th>SLA</th><th>Status</th></tr></thead>
            <tbody>{rows.slice(0, 300).map((r) => (
              <tr key={`${r.type}-${r.ref}-${r.title}`} className={r.overdue ? 'bg-red-50/60' : ''}>
                <td className="min-w-0"><span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">{r.type}</span>
                  <Link to={r.link} className="font-mono text-xs text-brand">{r.ref}</Link> <span className="block max-w-72 truncate" title={r.title}>{r.title}</span>{r.place && <span className="block text-xs text-muted">{r.place}</span>}</td>
                <td className="text-xs"><span className="block">{r.buyer ?? '—'}</span><span className="block text-muted">→ {r.seller ?? '—'}</span></td>
                <td className="text-xs whitespace-nowrap tabular-nums">{ago(r.createdAt)}</td>
                <td className="text-xs whitespace-nowrap">{r.dueAt ? <span className={r.overdue ? 'font-semibold text-red-700' : 'text-muted'}>{until(r.dueAt)}</span> : r.overdue ? <Badge tone="red">Late</Badge> : <span className="text-muted">—</span>}</td>
                <td className="text-xs">{r.status}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>)}
    </Card>
  )
}

/** Looks per hour (last 24 hours) as bars, with the bookings of each hour written underneath. */
function Hours({ d }: { d: Eagle }) {
  const max = Math.max(1, ...d.hours.map((h) => h.looks))
  const W = 480, H = 120, bw = W / 24
  return (
    <Card title="Looks per hour (last 24 h)">
      <svg viewBox={`0 0 ${W} ${H + 34}`} className="w-full" role="img" aria-label="Looks per hour">
        <line x1={0} x2={W} y1={H} y2={H} stroke="currentColor" className="text-line" />
        {d.hours.map((h, i) => {
          const bh = (h.looks / max) * (H - 8)
          const label = utc(h.hour).toLocaleTimeString('en-IN', { hour: '2-digit', hour12: false })
          return (
            <g key={h.hour}>
              <title>{`${label}:00 · ${h.looks} looks · ${h.bookings} bookings`}</title>
              <rect x={i * bw + 2} y={H - bh} width={bw - 4} height={Math.max(bh, h.looks ? 2 : 0)} rx={2} className="fill-brand/80" />
              {h.bookings > 0 && <text x={i * bw + bw / 2} y={H + 13} textAnchor="middle" className="fill-emerald-700 text-[10px] font-semibold">{h.bookings}</text>}
              {i % 3 === 0 && <text x={i * bw + bw / 2} y={H + 28} textAnchor="middle" className="fill-muted text-[10px]">{label}</text>}
            </g>
          )
        })}
      </svg>
      <p className="mt-1 text-xs text-muted"><span className="mr-1 inline-block size-2.5 rounded-sm bg-brand/80" />looks (highest hour {n(max)}) · <b className="text-emerald-700">green numbers</b> = bookings in that hour</p>
    </Card>
  )
}

function Actors({ d }: { d: Eagle }) {
  const order = [['Agent', 'Agents (logged in)'], ['Portal', 'Agency websites'], ['Partner', 'Partner API'], ['Public', 'Public visitors']] as const
  const total = Math.max(1, Object.values(d.byActor).reduce((a, b) => a + b, 0))
  return (
    <Card title="Who is looking">
      <div className="space-y-2 text-sm">
        {order.map(([k, label]) => { const v = d.byActor[k] ?? 0; return (
          <div key={k} className="grid grid-cols-[130px_1fr_70px] items-center gap-2">
            <span>{label}</span>
            <span className="h-2.5 rounded-full bg-paper"><span className="block h-2.5 rounded-full bg-brand/70" style={{ width: `${(v / total) * 100}%` }} /></span>
            <span className="text-right tabular-nums">{n(v)}</span>
          </div>) })}
      </div>
    </Card>
  )
}

function LookTable({ title, rows, empty }: { title: string; rows: LookRow[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.looks))
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-muted">{empty}</p> : (
        <div className="-mx-5 overflow-x-auto px-5"><table className="table text-sm">
          <thead><tr><th>Name</th><th>Looks</th><th className="text-right">Bookings</th><th className="text-right">Look : book</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key} title={`${r.searches} searches · ${r.views} views · ${r.quotes} quotes`}>
              <td>{r.key}</td>
              <td><span className="flex items-center gap-2"><span className="h-2 w-16 rounded-full bg-paper sm:w-24"><span className="block h-2 rounded-full bg-brand/70" style={{ width: `${(r.looks / max) * 100}%` }} /></span><span className="tabular-nums">{n(r.looks)}</span></span></td>
              <td className="text-right tabular-nums">{n(r.bookings)}</td>
              <td className={cx('text-right tabular-nums', r.ratio == null && r.looks >= 30 && 'font-semibold text-amber-800')}>{r.ratio != null ? `${r.ratio} : 1` : r.looks ? 'no booking' : '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  )
}

function Agencies({ d }: { d: Eagle }) {
  return (
    <Card title="Agencies: looks against bookings" className="mt-4">
      {d.agencies.length === 0 ? <p className="text-sm text-muted">No agency looks in the period yet.</p> : (<>
        <div className="divide-y divide-line rounded-xl border border-line md:hidden" data-eagle-agency-cards>
          {d.agencies.map((a) => (
            <div key={a.id} className={cx('p-3 text-sm', (a.spike || a.neverBooks) && 'bg-amber-50/60')}>
              <p className="font-semibold">{a.agency} <span className="text-xs font-normal text-muted">· {a.plan}</span></p>
              <p className="mt-1 text-xs tabular-nums">{n(a.looks)} looks <span className="text-muted">(usual {a.avgDaily ? n(a.avgDaily) : '—'} a day)</span> · {n(a.bookings)} bookings · look : book {a.ratio != null ? `${a.ratio} : 1` : '—'}</p>
              {(a.spike || a.neverBooks) && <p className="mt-1 space-x-1">{a.spike && <Badge tone="amber">Spike today</Badge>}{a.neverBooks && <Badge tone="red">Looks, never books</Badge>}</p>}
            </div>
          ))}
          <p className="p-3 text-xs text-muted">Limits per plan and per agency are set in <Link to="/admin/look-to-book" className="text-brand">Look-to-book</Link>.</p>
        </div>
        <div className="table-wrap max-md:hidden">
          <table className="table text-sm">
            <thead><tr><th>Agency</th><th>Plan</th><th className="text-right">Looks</th><th className="text-right">Usual per day</th><th className="text-right">Bookings</th><th className="text-right">Look : book</th><th>Flags</th></tr></thead>
            <tbody>{d.agencies.map((a) => (
              <tr key={a.id} className={a.spike || a.neverBooks ? 'bg-amber-50/60' : ''}>
                <td className="font-semibold">{a.agency}</td><td className="text-xs">{a.plan}</td>
                <td className="text-right tabular-nums">{n(a.looks)}</td><td className="text-right text-muted tabular-nums">{a.avgDaily ? n(a.avgDaily) : '—'}</td>
                <td className="text-right tabular-nums">{n(a.bookings)}</td><td className="text-right tabular-nums">{a.ratio != null ? `${a.ratio} : 1` : '—'}</td>
                <td className="space-x-1">{a.spike && <Badge tone="amber">Spike today</Badge>}{a.neverBooks && <Badge tone="red">Looks, never books</Badge>}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="mt-2 text-xs text-muted">Limits per plan and per agency are set in <Link to="/admin/look-to-book" className="text-brand">Look-to-book</Link>.</p>
        </div>
      </>)}
    </Card>
  )
}

/** Owner, 30 Nov 2026: "add firewall tile to Live Monitor also": blocked / would block since the server started, rules blocking, waiting;
 *  opens the firewall screen. Hidden for admins who can't open it. */
function WafTile() {
  const q = useQuery({ queryKey: ['admin', 'waf'], queryFn: () => api.get<{ settings: { enabled: boolean; patterns: string; probes: string; bots: string; rate: string }; forcedOff: boolean; stats: { blocked: number; monitored: number }[]; waiting: unknown[] }>('/admin/waf'), refetchInterval: 30_000, retry: false })
  const w = q.data
  if (!w) return null
  const on = w.settings.enabled && !w.forcedOff
  const modes = [w.settings.patterns, w.settings.probes, w.settings.bots, w.settings.rate]
  const blocked = w.stats.reduce((n, x) => n + x.blocked, 0), would = w.stats.reduce((n, x) => n + x.monitored, 0)
  return (
    <Link to="/admin/waf" className="card hx-lift block p-4" data-eagle-waf={on ? 'on' : 'off'}>
      <p className="flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="size-3.5" /> Firewall (WAF) · {on ? `${modes.filter((m) => m === 'Block').length} of 4 blocking` : 'off'}</p>
      <p className="mt-1 text-2xl font-bold"><span className={blocked ? 'text-red-700' : ''}>{n(blocked)}</span> <span className="text-xs font-medium text-muted">blocked</span></p>
      <p className="text-xs text-muted"><span className={would ? 'font-semibold text-amber-700' : ''}>{n(would)} would block</span> · {n(w.waiting.length)} waiting · since restart</p>
    </Link>
  )
}
