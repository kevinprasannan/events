// CRM dashboard (owner, 27 Nov 2026: "report CRM usage level and SLA level .. some reports for CRM .. analytical view and dashboard way").
// Used by the agency (CRM → Dashboard) and by MP4 admin for one agency (Admin → CRM usage), read only.
import { CrmCostCard } from './CrmUsage'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, AlarmClock, AlertTriangle, CheckCircle2, Clock, Download, Gauge, Mail, ShieldAlert, Trophy, Users } from 'lucide-react'
import { api } from '../lib/api'
import { money } from '../lib/format'
import { csvCell } from '../lib/csv'
import { Card, ErrorNote, Select, Spinner, cx } from './ui'

interface Count { key: string; leads: number; won: number; lost: number; wonValue: number }
interface Point { label: string; start: string; newLeads: number; won: number; lost: number; actions: number }
interface Person {
  id: number; name: string; role: string; active: boolean; actions: number; activities: number; byType: Record<string, number>; leadsAdded: number; stageMoves: number; activeDays: number
  assignedOpen: number; won: number; wonValue: Record<string, number>; actionsPerWeek: number; usageLevel: string
  firstOnTime: number; firstLate: number; followOnTime: number; followLate: number; openOverdue: number; firstOnTimePct?: number | null; followOnTimePct?: number | null; slaPct?: number | null; slaLevel: string
}
export interface CrmAnalytics {
  days: number; zone: string; agency: string; leads: number; open: number; won: number; lost: number; conversion: number; wonValue: Record<string, number>; pipelineValue: Record<string, number>
  avgFirstReplyHours?: number | null; medianFirstReplyHours?: number | null; overdueNow: number; dueToday: number; unread: number; spam: number; emails: number
  firstOnTimePct?: number | null; followOnTimePct?: number | null; slaPct?: number | null; slaLevel: string; usageLevel: string; actionsPerWeek: number; activePeople: number; people: number
  firstTargetMins: number; followGraceMins: number; staffSlaOn: boolean; trend: Point[]; trendBy: string; funnel: { stage: string; count: number; pct: number }[]
  bySource: Count[]; byKind: Count[]; byLabel: Count[]; lostReasons: Record<string, number>; activityTypes: Record<string, number>; heat: number[][]; peopleRows: Person[]; onlyMe: boolean
}

// Levels are states: status colour + icon + word, never colour alone.
const USAGE: Record<string, { tone: string; icon: typeof Gauge; note: string }> = {
  High: { tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200', icon: CheckCircle2, note: '25+ CRM actions a week per person' },
  Medium: { tone: 'bg-sky-50 text-sky-800 ring-sky-200', icon: Activity, note: '8–24 actions a week per person' },
  Low: { tone: 'bg-amber-50 text-amber-800 ring-amber-200', icon: AlertTriangle, note: 'under 8 actions a week per person' },
  'Not using': { tone: 'bg-red-50 text-red-800 ring-red-200', icon: AlertTriangle, note: 'no CRM actions in this period' },
  '—': { tone: 'bg-zinc-50 text-zinc-600 ring-zinc-200', icon: Users, note: '' },
}
const SLA: Record<string, { tone: string; icon: typeof Gauge; note: string }> = {
  Excellent: { tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200', icon: CheckCircle2, note: '90%+ on time' },
  Good: { tone: 'bg-sky-50 text-sky-800 ring-sky-200', icon: CheckCircle2, note: '75–89% on time' },
  Fair: { tone: 'bg-amber-50 text-amber-800 ring-amber-200', icon: AlertTriangle, note: '50–74% on time' },
  Poor: { tone: 'bg-red-50 text-red-800 ring-red-200', icon: AlertTriangle, note: 'under 50% on time' },
  'No data': { tone: 'bg-zinc-50 text-zinc-600 ring-zinc-200', icon: Clock, note: 'no enquiries or follow-ups due yet' },
}
export function LevelChip({ level, kind }: { level: string; kind: 'usage' | 'sla' }) {
  const m = (kind === 'usage' ? USAGE : SLA)[level] ?? USAGE['—']; const I = m.icon
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1', m.tone)} data-level={`${kind}:${level}`}><I className="size-3.5" />{level}</span>
}
const pct = (v?: number | null) => (v == null ? '—' : `${Math.round(v)}%`)
const mins = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''}` : m % 60 === 0 ? `${m / 60} h` : `${m} min`)
const moneys = (r: Record<string, number>) => (Object.keys(r).length ? Object.entries(r).map(([c, v]) => money(v, c)).join(' · ') : '—')

/** One series, one axis: bars with a hover tooltip. */
function Bars({ points, value, title, unit, tip }: { points: Point[]; value: (p: Point) => number; title: string; unit: string; tip?: (p: Point) => string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 640, H = 150, pad = 22
  const max = Math.max(1, ...points.map(value))
  const bw = (W - pad) / Math.max(1, points.length)
  const gap = Math.min(2, bw * 0.2)
  const ticks = [0, Math.ceil(max / 2), max]
  const total = points.reduce((a, p) => a + value(p), 0)
  return (
    <div className="relative" data-chart={title}>
      <div className="mb-1 flex items-baseline justify-between"><p className="text-sm font-semibold">{title}</p><span className="text-xs text-muted">{total} {unit} in total</span></div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full" role="img" aria-label={`${title}: ${total} ${unit}`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => { const y = H - (t / max) * (H - 8); return <g key={t}><line x1={pad} x2={W} y1={y} y2={y} className="stroke-line" strokeWidth={1} /><text x={pad - 4} y={y + 3} textAnchor="end" className="fill-muted text-[9px]">{t}</text></g> })}
        {points.map((p, i) => {
          const v = value(p); const h = (v / max) * (H - 8); const x = pad + i * bw + gap / 2; const w = Math.max(1, bw - gap)
          return (
            <g key={p.start} onMouseEnter={() => setHover(i)}>
              <rect x={pad + i * bw} y={0} width={bw} height={H} fill="transparent" />
              {v > 0 && <path d={`M${x},${H} v${-Math.max(0, h - 4)} q0,-4 4,-4 h${Math.max(0, w - 8)} q4,0 4,4 v${Math.max(0, h - 4)} z`} className={cx('fill-brand', hover != null && hover !== i && 'opacity-50')} />}
            </g>
          )
        })}
        {points.map((p, i) => (points.length <= 14 || i % Math.ceil(points.length / 10) === 0) && <text key={'l' + p.start} x={pad + i * bw + bw / 2} y={H + 13} textAnchor="middle" className="fill-muted text-[9px]">{p.label}</text>)}
      </svg>
      {hover != null && points[hover] && (
        <div className="pointer-events-none absolute top-6 z-10 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `min(calc(${((hover + 0.5) / points.length) * 100}% ), calc(100% - 11rem))` }}>
          <b>{points[hover].label}</b><br />{value(points[hover])} {unit}{tip ? <><br /><span className="text-muted">{tip(points[hover])}</span></> : null}
        </div>
      )}
    </div>
  )
}

function Heat({ heat }: { heat: number[][] }) {
  const max = Math.max(1, ...heat.flat())
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  return (
    <div className="overflow-x-auto" data-chart="heat">
      <div className="grid min-w-[520px] grid-cols-[34px_repeat(24,minmax(0,1fr))] gap-[2px] text-[9px]">
        <span />{Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center text-muted">{h % 3 === 0 ? h : ''}</span>)}
        {heat.map((row, d) => [<span key={'d' + d} className="pr-1 text-right text-muted">{days[d]}</span>, ...row.map((v, h) => (
          <span key={`${d}-${h}`} title={`${days[d]} ${String(h).padStart(2, '0')}:00 · ${v} new lead${v === 1 ? '' : 's'}`} className="h-5 rounded-[3px] bg-brand" style={{ opacity: v === 0 ? 0.06 : 0.18 + 0.82 * (v / max) }} />
        ))])}
      </div>
    </div>
  )
}

function CountTable({ title, rows }: { title: string; rows: Count[] }) {
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-muted">No data.</p> : (
        <table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr><th className="py-1">Name</th><th className="text-right">Leads</th><th className="text-right">Won</th><th className="text-right">Conv.</th><th className="text-right">Won value</th></tr></thead>
          <tbody>{rows.slice(0, 12).map((c) => <tr key={c.key} className="border-t border-line"><td className="py-1.5">{c.key}</td><td className="text-right tabular-nums">{c.leads}</td><td className="text-right tabular-nums">{c.won}</td><td className="text-right tabular-nums">{c.won + c.lost ? `${Math.round((100 * c.won) / (c.won + c.lost))}%` : '—'}</td><td className="text-right tabular-nums">{c.wonValue ? money(c.wonValue) : '—'}</td></tr>)}</tbody></table>
      )}
    </Card>
  )
}

export function CrmDashboard({ base = '/crm/analytics', initialDays = 30 }: { base?: string; initialDays?: number }) {
  const [days, setDays] = useState(initialDays)
  const r = useQuery({ queryKey: ['crm', 'analytics', base, days], queryFn: () => api.get<CrmAnalytics>(`${base}?days=${days}`) })
  if (r.isLoading) return <Spinner />
  if (!r.data) return <ErrorNote error={r.error} />
  const x = r.data
  const csv = () => {
    const head = ['Person', 'Role', 'Usage level', 'Actions', 'Actions a week', 'Calls', 'WhatsApp', 'Emails', 'Meetings', 'Notes', 'Leads added', 'Stage moves', 'Active days', 'Open now', 'Won', 'First contact on time %', 'Follow-ups on time %', 'Overdue now', 'SLA level']
    const lines = x.peopleRows.map((p) => [p.name, p.role, p.usageLevel, p.actions, p.actionsPerWeek, p.byType.Call ?? 0, p.byType.WhatsApp ?? 0, p.byType.Email ?? 0, p.byType.Meeting ?? 0, p.byType.Note ?? 0, p.leadsAdded, p.stageMoves, p.activeDays, p.assignedOpen, p.won, p.firstOnTimePct ?? '', p.followOnTimePct ?? '', p.openOverdue, p.slaLevel])
    const text = [head, ...lines].map((l) => l.map(csvCell).join(',')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' })); a.download = `crm-usage-sla-${days}d.csv`; a.click()
  }
  const U = USAGE[x.usageLevel] ?? USAGE['—'], S = SLA[x.slaLevel] ?? SLA['No data']
  const tiles: [string, string | number, typeof Gauge, boolean?][] = [
    ['New leads', x.leads, Users], ['Open now', x.open, Activity], ['Won', x.won, Trophy], ['Conversion', `${x.conversion}%`, Gauge],
    ['First reply (avg / median)', x.avgFirstReplyHours != null ? `${x.avgFirstReplyHours} h / ${x.medianFirstReplyHours} h` : '—', Clock], ['Follow-ups overdue', x.overdueNow, AlarmClock, x.overdueNow > 0],
    ['Unread', x.unread, Mail, x.unread > 0], ['Emails received', x.emails, Mail], ['In spam', x.spam, ShieldAlert],
  ]
  const fmax = Math.max(1, ...x.funnel.map((f) => f.count))
  const types = Object.entries(x.activityTypes).sort((a, b) => b[1] - a[1]); const tmax = Math.max(1, ...types.map((t) => t[1]))
  return (
    <div className="space-y-4" data-crm-dashboard>
      <CrmCostCard />
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted">{x.agency} · times on {x.zone}</p>
        <div className="ml-auto flex gap-2">
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period" data-crm-days>{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select>
          <button type="button" onClick={csv} className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 text-sm font-semibold" data-crm-csv><Download className="size-4" /> CSV</button>
        </div>
      </div>

      {/* The two headline levels */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className={cx('rounded-2xl p-4 ring-1', U.tone)} data-usage-level={x.usageLevel}>
          <p className="flex items-center gap-2 text-xs font-bold tracking-wide uppercase"><U.icon className="size-4" /> CRM usage level</p>
          <p className="mt-1 text-3xl font-bold">{x.usageLevel}</p>
          <p className="mt-1 text-sm">{x.actionsPerWeek} actions a week per person · {x.activePeople} of {x.people} {x.people === 1 ? 'person' : 'people'} used the CRM. {U.note && <span className="opacity-75">({U.note})</span>}</p>
        </div>
        <div className={cx('rounded-2xl p-4 ring-1', S.tone)} data-sla-level={x.slaLevel}>
          <p className="flex items-center gap-2 text-xs font-bold tracking-wide uppercase"><S.icon className="size-4" /> CRM SLA level</p>
          <p className="mt-1 text-3xl font-bold">{x.slaLevel}{x.slaPct != null && <span className="ml-2 text-lg font-semibold">{pct(x.slaPct)} on time</span>}</p>
          <p className="mt-1 text-sm">First contact within {mins(x.firstTargetMins)}: <b>{pct(x.firstOnTimePct)}</b> · follow-ups done by their time (+{mins(x.followGraceMins)}): <b>{pct(x.followOnTimePct)}</b>.
            <span className="block text-xs opacity-75">{x.staffSlaOn ? 'Targets from Staff SLA.' : 'Targets from Staff SLA settings (Staff SLA alerts are off; switch them on in Staff SLA).'} Website, email and own leads.</span></p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(([l, v, I, warn]) => (
          <div key={l} className="rounded-xl border border-line bg-white p-3" data-kpi={l}><p className="flex items-center gap-1 text-xs text-muted"><I className="size-3.5" />{l}</p><p className={cx('mt-0.5 text-xl font-bold tabular-nums', warn && 'text-red-600')}>{v}</p></div>
        ))}
        <div className="col-span-2 rounded-xl border border-line bg-white p-3 lg:col-span-1"><p className="text-xs text-muted">Won value</p><p className="mt-0.5 text-sm font-bold">{moneys(x.wonValue)}</p><p className="mt-1 text-xs text-muted">Open pipeline</p><p className="text-sm font-semibold">{moneys(x.pipelineValue)}</p></div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card><Bars points={x.trend} value={(p) => p.newLeads} title={`New leads per ${x.trendBy}`} unit="new leads" tip={(p) => `${p.won} won · ${p.lost} lost that ${x.trendBy}`} /></Card>
        <Card><Bars points={x.trend} value={(p) => p.actions} title={`Team CRM actions per ${x.trendBy}`} unit="actions" /></Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Funnel: how far leads got">
          <div className="space-y-2" data-chart="funnel">{x.funnel.map((f) => (
            <div key={f.stage} className="grid grid-cols-[90px_1fr_80px] items-center gap-2 text-sm">
              <span>{f.stage}</span>
              <div className="h-6 rounded bg-paper"><div className="h-6 rounded bg-brand" style={{ width: `${(f.count / fmax) * 100}%`, opacity: 0.45 + 0.55 * (f.count / fmax) }} title={`${f.count} leads (${f.pct}%)`} /></div>
              <span className="text-right tabular-nums">{f.count} <span className="text-xs text-muted">{f.pct}%</span></span>
            </div>
          ))}</div>
          <p className="mt-2 text-xs text-muted">Of the {x.leads} leads that came in during the period. Lost: {x.lost}.</p>
        </Card>
        <Card title="When enquiries arrive">
          <Heat heat={x.heat} />
          <p className="mt-2 text-xs text-muted">New leads by weekday and hour ({x.zone}). Darker = more. Plan who is on duty at the busy hours.</p>
        </Card>
      </div>

      <Card title={x.onlyMe ? 'My CRM usage and SLA' : 'Usage and SLA per person'}>
        <div className="table-wrap">
          <table className="table text-sm" data-people-table>
            <thead><tr><th>Person</th><th>Usage</th><th className="text-right">Actions / week</th><th className="text-right">Calls · WA · Email · Notes</th><th className="text-right">Active days</th><th className="text-right">Open now</th><th className="text-right">Won</th><th className="text-right">First contact on time</th><th className="text-right">Follow-ups on time</th><th className="text-right">Overdue</th><th>SLA</th></tr></thead>
            <tbody>{x.peopleRows.map((p) => (
              <tr key={p.id} data-person={p.id}>
                <td className="min-w-48"><b>{p.name}</b><span className="block text-xs text-muted">{p.role}{p.leadsAdded ? ` · ${p.leadsAdded} leads added` : ''}{p.stageMoves ? ` · ${p.stageMoves} stage moves` : ''}</span></td>
                <td><LevelChip level={p.usageLevel} kind="usage" /></td>
                <td className="text-right tabular-nums">{p.actionsPerWeek}<span className="block text-xs text-muted">{p.actions} in total</span></td>
                <td className="text-right text-xs tabular-nums">{p.byType.Call ?? 0} · {p.byType.WhatsApp ?? 0} · {p.byType.Email ?? 0} · {(p.byType.Note ?? 0) + (p.byType.Meeting ?? 0)}</td>
                <td className="text-right tabular-nums">{p.activeDays}</td>
                <td className="text-right tabular-nums">{p.assignedOpen}</td>
                <td className="text-right tabular-nums">{p.won}{Object.keys(p.wonValue).length > 0 && <span className="block text-xs text-muted">{moneys(p.wonValue)}</span>}</td>
                <td className="text-right tabular-nums">{pct(p.firstOnTimePct)}<span className="block text-xs text-muted">{p.firstOnTime} / {p.firstOnTime + p.firstLate}</span></td>
                <td className="text-right tabular-nums">{pct(p.followOnTimePct)}<span className="block text-xs text-muted">{p.followOnTime} / {p.followOnTime + p.followLate}</span></td>
                <td className={cx('text-right tabular-nums', p.openOverdue > 0 && 'font-semibold text-red-600')}>{p.openOverdue}</td>
                <td><LevelChip level={p.slaLevel} kind="sla" /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">Actions = leads added, edits, stage moves, calls, WhatsApp, emails, meetings and notes logged in the CRM. Usage: High 25+, Medium 8–24, Low under 8 a week. SLA: Excellent 90%+, Good 75%+, Fair 50%+, Poor below. "Team (unassigned)" = work on leads nobody was assigned to.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="What the team logged">
          {types.length === 0 ? <p className="text-sm text-muted">Nothing logged yet.</p> : <div className="space-y-1.5">{types.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[80px_1fr_40px] items-center gap-2 text-sm"><span>{k}</span><div className="h-4 rounded bg-paper"><div className="h-4 rounded bg-brand" style={{ width: `${(v / tmax) * 100}%` }} /></div><span className="text-right tabular-nums">{v}</span></div>
          ))}</div>}
        </Card>
        <Card title="Why leads were lost">
          {Object.keys(x.lostReasons).length === 0 ? <p className="text-sm text-muted">No lost leads.</p> : <ul className="space-y-1 text-sm">{Object.entries(x.lostReasons).map(([k, v]) => <li key={k} className="flex justify-between border-b border-line py-1"><span>{k}</span><b>{v}</b></li>)}</ul>}
        </Card>
        <CountTable title="By label" rows={x.byLabel} />
        <CountTable title="By source" rows={x.bySource} />
        <CountTable title="By type" rows={x.byKind} />
      </div>
    </div>
  )
}
