// Health monitor (owner, 25 Nov 2026: "need health monitor, server and service performance"): server (CPU, memory, disk, uptime),
// requests (count, answer time, server errors), database, services (email, WhatsApp, AI, gateway, payments, Google Maps, jobs), 24-hour
// charts, the slowest / busiest / failing API endpoints, and the alert limits. Refreshes every 30 seconds.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Activity, RefreshCw, Server, Settings2, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, Input, PageHeader, Spinner, cx } from '../../components/ui'

type Tile = { key: string; label: string; value: string; state: string; note: string | null }
type Svc = { name: string; state: string; note: string }
type Ep = { endpoint: string; count: number; errors: number; avgMs: number; p95Ms: number; maxMs: number; lastAt: string }
type Pt = { at: string; value: number }
type Limits = { alerts: boolean; cpuPercent: number; memoryPercent: number; diskFreePercent: number; errorPercent: number; p95Ms: number; dbMs: number }
type View = { at: string; startedAt: string; uptime: string; host: string; os: string; runtime: string; cores: number; tiles: Tile[]; services: Svc[]; slowest: Ep[]; busiest: Ep[]; errors: Ep[]; charts: Record<string, Pt[]>; limits: Limits }

const TONE: Record<string, string> = { ok: 'border-emerald-200 bg-emerald-50', warn: 'border-amber-200 bg-amber-50', bad: 'border-red-200 bg-red-50', off: 'border-line bg-paper' }
const DOT: Record<string, string> = { ok: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500', off: 'bg-slate-300' }
// A character per tile whose mood follows its state (owner, 26 Nov 2026: "CPU heart smile if good, memory brain, requests a shop with a small
// or big crowd, speed, errors thinking…"). Returns [emoji, mood caption].
function mood(t: Tile): [string, string] {
  const s = t.state
  const n = Number((t.value ?? '').replace(/[^0-9.]/g, '')) || 0
  switch (t.key) {
    case 'cpu': return s === 'bad' ? ['💔🥵', 'Overheating'] : s === 'warn' ? ['💛😅', 'Racing'] : ['💚😊', 'Calm heartbeat']
    case 'memory': return s === 'bad' ? ['🧠🤯', 'Overloaded'] : s === 'warn' ? ['🧠😵‍💫', 'Crowded mind'] : ['🧠😊', 'Clear head']
    case 'disk': return s === 'bad' ? ['🗄️😱', 'Full'] : s === 'warn' ? ['🗄️😬', 'Getting full'] : ['🗄️😊', 'Roomy']
    case 'requests': return n === 0 ? ['🏪💤', 'Quiet shop'] : n < 300 ? ['🏪🧑‍💼', 'A few customers'] : n < 3000 ? ['🏪👥', 'Busy shop'] : ['🏪👨‍👩‍👧‍👦', 'Crowd at the door']
    case 'speed': return s === 'bad' ? ['🐌', 'Very slow'] : s === 'warn' ? ['🐢', 'Slow'] : ['🐇', 'Quick']
    case 'errors': return s === 'bad' ? ['🚨', 'Many errors'] : s === 'warn' ? ['🤔', 'A few errors'] : n === 0 ? ['😇', 'No errors'] : ['👍', 'Fine']
    case 'db': return s === 'bad' ? ['🗃️🔌', 'Not reachable'] : s === 'warn' ? ['🗃️🐢', 'Slow'] : ['🗃️⚡', 'Quick']
    case 'uptime': return /min$/.test(t.value) ? ['🌱', 'Just started'] : ['🌳', 'Running steady']
    default: return ['📊', '']
  }
}
const SVC_ICON: Record<string, string> = { 'Email (SMTP)': '📧', 'WhatsApp (NEXA)': '💬', AI: '🤖', 'Payment gateway': '💳', 'Payments (24 h)': '💰', 'Google Maps': '🗺️', 'Background jobs': '⚙️' }
const SVC_STATE: Record<string, string> = { ok: '✅', warn: '⚠️', bad: '❌', off: '💤' }
const WORD: Record<string, string> = { ok: 'OK', warn: 'Watch', bad: 'Problem', off: 'Off' }

function Spark({ pts }: { pts: Pt[] }) {
  if (pts.length < 2) return <p className="py-6 text-center text-xs text-muted">Collecting… (one point a minute)</p>
  const w = 320, h = 70, max = Math.max(1, ...pts.map((p) => p.value))
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * w, h - (p.value / max) * (h - 6) - 3])
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-[70px] w-full" preserveAspectRatio="none" aria-hidden>
        <path d={`${line} L${w},${h} L0,${h} Z`} className="fill-brand/10" /><path d={line} className="fill-none stroke-brand" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="flex justify-between text-[11px] text-muted"><span>{new Date(pts[0].at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><span>now {last.value} · max {max}</span></p>
    </div>
  )
}

function EpTable({ title, rows, mode }: { title: string; rows: Ep[]; mode: 'slow' | 'busy' | 'err' }) {
  return (
    <Card title={title} className="min-w-0">
      {!rows.length ? <p className="text-sm text-muted">{mode === 'err' ? 'No server errors since the last restart.' : 'No requests yet.'}</p> : (<>
        {/* Phones: one small card per endpoint (27 Nov 2026). */}
        <ul className="divide-y divide-line md:hidden" data-ep-cards={mode}>
          {rows.map((r) => (
            <li key={r.endpoint} className="py-2 text-xs">
              <p className="font-mono break-all">{r.endpoint}</p>
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-muted tabular-nums">
                <span>{r.count} calls</span>
                <span className={cx(r.errors > 0 && 'font-semibold text-red-700')}>{r.errors} errors</span>
                <span>avg {r.avgMs.toFixed(0)} ms</span>
                <span className={cx(r.p95Ms > 2000 && 'font-semibold text-amber-800')}>95% {r.p95Ms.toFixed(0)} ms</span>
                <span>max {r.maxMs.toFixed(0)} ms</span>
              </p>
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto max-md:hidden"><table className="table w-full text-xs"><thead><tr><th className="px-2 py-1.5 text-left">Endpoint</th><th className="px-2 text-right">Calls</th><th className="px-2 text-right">Errors</th><th className="px-2 text-right">Avg</th><th className="px-2 text-right">95%</th><th className="px-2 text-right">Max</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.endpoint}><td className="max-w-[260px] truncate px-2 py-1 font-mono" title={r.endpoint}>{r.endpoint}</td><td className="px-2 text-right">{r.count}</td><td className={cx('px-2 text-right', r.errors > 0 && 'font-semibold text-red-700')}>{r.errors}</td><td className="px-2 text-right">{r.avgMs.toFixed(0)} ms</td><td className={cx('px-2 text-right', r.p95Ms > 2000 && 'font-semibold text-amber-800')}>{r.p95Ms.toFixed(0)} ms</td><td className="px-2 text-right">{r.maxMs.toFixed(0)} ms</td></tr>)}</tbody></table></div>
      </>)}
    </Card>
  )
}

export default function AdminHealth() {
  const q = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api.get<View>('/admin/health'), refetchInterval: 30_000 })
  const [lim, setLim] = useState<Limits | null>(null)
  useEffect(() => { if (q.data && !lim) setLim(q.data.limits) }, [q.data, lim])
  const save = useMutation({ mutationFn: () => api.put<Limits>('/admin/health/limits', lim) })
  const v = q.data
  if (!v) return <Spinner />
  const worst = v.tiles.some((t) => t.state === 'bad') || v.services.some((s) => s.state === 'bad') ? 'bad' : v.tiles.some((t) => t.state === 'warn') || v.services.some((s) => s.state === 'warn') ? 'warn' : 'ok'
  return (
    <div className="space-y-4" data-admin-health>
      <PageHeader title="Health monitor" subtitle="Server and service performance: refreshes every 30 seconds. History is kept from the last restart (up to 24 hours)."
        action={
          <div className="flex flex-wrap gap-2">
            {/* Owner, 26 Nov 2026: one-click links to the servers (load) and all settings pages from here. */}
            <Link to="/admin/servers" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand/50 hover:text-brand" data-health-link="servers"><Server className="size-4" /> Servers &amp; load</Link>
            <Link to="/admin/waf" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand/50 hover:text-brand" data-health-link="waf"><ShieldCheck className="size-4" /> Firewall (WAF)</Link>
            <Link to="/admin/settings" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand/50 hover:text-brand" data-health-link="settings"><Settings2 className="size-4" /> All settings</Link>
            <Button variant="outline" size="sm" loading={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className="size-4" /> Refresh</Button>
          </div>
        } />
      <div className={cx('flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm', TONE[worst])} data-health-overall={worst}>
        <span className="text-2xl" aria-hidden>{worst === 'ok' ? '😄' : worst === 'warn' ? '🤔' : '🚑'}</span><Activity className="size-5" /><b>{worst === 'ok' ? 'All good' : worst === 'warn' ? 'Something to watch' : 'Needs attention'}</b>
        <span className="min-w-0 break-words text-muted">{v.host} · {v.os} · {v.runtime} · {v.cores} cores · up {v.uptime}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-health-tiles>
        {v.tiles.map((t) => (
          <div key={t.key} className={cx('rounded-xl border p-4', TONE[t.state] ?? TONE.ok)} data-health-tile={t.key} data-state={t.state}>
            <div className="flex items-start justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs text-muted"><span className={cx('size-2 rounded-full', DOT[t.state])} />{t.label}</p>
              <span className="m4t-health-mood text-3xl leading-none" title={mood(t)[1]} aria-label={mood(t)[1]} data-mood={mood(t)[1]}>{mood(t)[0]}</span>
            </div>
            <p className="mt-1 text-xl font-bold">{t.value} <span className="text-xs font-medium text-muted">{mood(t)[1]}</span></p>{t.note && <p className="mt-0.5 truncate text-[11px] text-muted" title={t.note}>{t.note}</p>}
          </div>
        ))}
      </div>
      <Card title="Services">
        <div className="divide-y divide-line-soft" data-health-services>{v.services.map((s) => (
          <div key={s.name} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="text-lg" aria-hidden>{SVC_ICON[s.name] ?? '🔧'}</span><span aria-hidden>{SVC_STATE[s.state] ?? '✅'}</span><b className="w-40">{s.name}</b>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', s.state === 'ok' ? 'bg-emerald-100 text-emerald-800' : s.state === 'warn' ? 'bg-amber-100 text-amber-800' : s.state === 'bad' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-600')}>{WORD[s.state] ?? s.state}</span>
            <span className="w-full break-words text-xs text-muted sm:w-auto sm:min-w-0 sm:flex-1">{s.note}</span>
          </div>
        ))}</div>
      </Card>
      <WafCard />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0" data-health-charts>
        {Object.entries(v.charts).map(([k, pts]) => <Card key={k} title={k}><Spark pts={pts} /></Card>)}
      </div>
      <div className="grid gap-3 xl:grid-cols-3 [&>*]:min-w-0">
        <EpTable title="Slowest (95% answer time)" rows={v.slowest} mode="slow" />
        <EpTable title="Busiest" rows={v.busiest} mode="busy" />
        <EpTable title="Server errors" rows={v.errors} mode="err" />
      </div>
      {lim && (
        <Card title="Alert limits">
          <div className="space-y-3" data-health-limits>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={lim.alerts} onChange={(e) => setLim({ ...lim, alerts: e.target.checked })} /> <b>Alert admins</b> (bell + email, once an hour per problem) when a limit is crossed</label>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Input label="CPU above (%)" type="number" value={lim.cpuPercent} onChange={(e) => setLim({ ...lim, cpuPercent: Number(e.target.value) })} />
              <Input label="Memory above (%)" type="number" value={lim.memoryPercent} onChange={(e) => setLim({ ...lim, memoryPercent: Number(e.target.value) })} />
              <Input label="Disk free below (%)" type="number" value={lim.diskFreePercent} onChange={(e) => setLim({ ...lim, diskFreePercent: Number(e.target.value) })} />
              <Input label="Errors above (%)" type="number" step="0.1" value={lim.errorPercent} onChange={(e) => setLim({ ...lim, errorPercent: Number(e.target.value) })} />
              <Input label="95% answer above (ms)" type="number" value={lim.p95Ms} onChange={(e) => setLim({ ...lim, p95Ms: Number(e.target.value) })} />
              <Input label="Database above (ms)" type="number" value={lim.dbMs} onChange={(e) => setLim({ ...lim, dbMs: Number(e.target.value) })} />
            </div>
            <ErrorNote error={save.error} />
            <Button loading={save.isPending} onClick={() => save.mutate()}>Save limits</Button>
          </div>
        </Card>
      )}
    </div>
  )
}

/** Owner, 30 Nov 2026: "WAF add in link health monitor also": the firewall at a glance (on / off, rules blocking / monitoring, blocked and
 *  would-block since the server started, connections waiting, time a check takes) with a link to its screen. */
type WafView = { settings: { enabled: boolean; patterns: string; probes: string; bots: string; rate: string }; forcedOff: boolean; stats: { rule: string; monitored: number; blocked: number }[]; waiting: unknown[]; checked: number; avgMicros: number }
function WafCard() {
  const q = useQuery({ queryKey: ['admin', 'waf'], queryFn: () => api.get<WafView>('/admin/waf'), refetchInterval: 30_000, retry: false })
  const w = q.data
  if (!w) return null
  const modes = [w.settings.patterns, w.settings.probes, w.settings.bots, w.settings.rate]
  const on = w.settings.enabled && !w.forcedOff
  const blocked = w.stats.reduce((n, x) => n + x.blocked, 0), would = w.stats.reduce((n, x) => n + x.monitored, 0)
  const state = !on ? 'off' : modes.every((m) => m === 'Off') ? 'warn' : 'ok'
  return (
    <Card title="Firewall (WAF)" action={<Link to="/admin/waf" className="text-sm font-semibold text-brand" data-health-waf-open>Open the firewall →</Link>}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" data-health-waf={state}>
        <span className="flex items-center gap-2"><span className="text-lg" aria-hidden>🛡️</span><span aria-hidden>{SVC_STATE[state] ?? '✅'}</span><b>{on ? 'On' : 'Off'}</b></span>
        <span><b>{modes.filter((m) => m === 'Block').length}</b> of 4 rules blocking · <b>{modes.filter((m) => m === 'Monitor').length}</b> monitoring</span>
        <span>Blocked <b className="text-red-700">{blocked}</b> · would block <b className="text-amber-700">{would}</b></span>
        <span>Waiting <b>{w.waiting.length}</b></span>
        <span>Check time <b>{w.avgMicros.toLocaleString()} µs</b> <span className="text-xs text-muted">({w.checked.toLocaleString()} requests)</span></span>
      </div>
    </Card>
  )
}
