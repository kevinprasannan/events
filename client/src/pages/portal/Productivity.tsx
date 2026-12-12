import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowDownUp, CalendarRange, Download, LogIn, Mail, Search, Send, Settings2, Timer, Trophy, Users, Workflow } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime, money } from '../../lib/format'
import { csvQuoted } from '../../lib/csv'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, ButtonLink, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Stat, Tabs, cx } from '../../components/ui'
import { AdminStaffSla, StaffSlaSummaryCard } from '../../components/StaffSla'
import { AXIS } from '../../lib/dateFormat'

interface Row {
  id: number; name: string; sub?: string | null; logins: number; activeDays: number; actions: number; lastSeen?: string | null; work: number; areas: Record<string, number>
  answerMins?: number | null; confirmHours?: number | null; breaches?: number | null; overdue?: number | null; onTimePct?: number | null
  bookings?: number | null; bookingValue?: Record<string, number> | null; sales?: number | null; salesValue?: Record<string, number> | null; looks?: number | null; lookToBook?: number | null; conversionPct?: number | null
}
interface Day { day: string; actions: number; work: number }
interface Report { level: string; from: string; to: string; levels: { key: string; label: string }[]; rows: Row[]; days: Day[]; totals: { users: number; activeUsers: number; logins: number; actions: number; work: number }; areaLabels: Record<string, string>; canSettings: boolean }
interface Detail { row: Row; days: Day[]; recent: { at: string; title: string; area?: string | null }[] }

type Col = { key: string; label: string; title?: string; num: (r: Row) => number | null | undefined; show: (r: Row) => React.ReactNode }
const mins = (m?: number | null) => (m == null ? '-' : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`)
const hrs = (h?: number | null) => (h == null ? '-' : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`)
const pct = (p?: number | null) => (p == null ? '-' : `${p}%`)
const moneyList = (v?: Record<string, number> | null) => (v ? Object.entries(v).map(([c, n]) => money(n, c)).join(' · ') : '')
const valueOf = (v?: Record<string, number> | null) => (v ? Object.values(v).reduce((a, b) => a + b, 0) : 0)

const BASE: Col[] = [
  { key: 'logins', label: 'Logins', num: (r) => r.logins, show: (r) => r.logins },
  { key: 'activeDays', label: 'Days active', num: (r) => r.activeDays, show: (r) => r.activeDays },
  { key: 'actions', label: 'Actions', title: 'Everything done in the app (saves, changes, messages), from the activity log', num: (r) => r.actions, show: (r) => r.actions },
  { key: 'work', label: 'Work done', title: 'Finished work: tickets issued, requests answered, visa steps, payments confirmed, to-dos, CRM follow-ups…', num: (r) => r.work, show: (r) => <b className="text-brand">{r.work}</b> },
]
const COLS: Record<string, Col[]> = {
  admins: [...BASE,
    { key: 'onTime', label: 'To-dos on time', num: (r) => r.onTimePct, show: (r) => pct(r.onTimePct) },
    { key: 'overdue', label: 'Overdue', num: (r) => r.overdue, show: (r) => (r.overdue ? <Badge tone="red">{r.overdue}</Badge> : 0) }],
  agencies: [...BASE,
    { key: 'answer', label: 'Answer time', title: 'Average time to acknowledge / answer a booking request (request-only and offline listings)', num: (r) => r.answerMins, show: (r) => mins(r.answerMins) },
    { key: 'confirm', label: 'Confirm time', title: 'Average time from booking to confirmed / ticket issued', num: (r) => r.confirmHours, show: (r) => hrs(r.confirmHours) },
    { key: 'breaches', label: 'SLA breaches', num: (r) => r.breaches, show: (r) => (r.breaches ? <Badge tone="red">{r.breaches}</Badge> : 0) },
    { key: 'overdue', label: 'Overdue', title: 'Overdue to-dos plus booking requests waiting over 24 hours', num: (r) => r.overdue, show: (r) => (r.overdue ? <Badge tone="amber">{r.overdue}</Badge> : 0) },
    { key: 'sales', label: 'Sales', num: (r) => r.sales, show: (r) => <span>{r.sales ?? 0}{r.salesValue && <span className="block text-xs text-muted">{moneyList(r.salesValue)}</span>}</span> },
    { key: 'bookings', label: 'Bookings', num: (r) => r.bookings, show: (r) => <span>{r.bookings ?? 0}{r.bookingValue && <span className="block text-xs text-muted">{moneyList(r.bookingValue)}</span>}</span> },
    { key: 'l2b', label: 'Look-to-book', title: 'Searches, views and quotes per booking', num: (r) => r.lookToBook, show: (r) => (r.lookToBook == null ? (r.looks ? `${r.looks} : 0` : '-') : `${r.lookToBook} : 1`) },
    { key: 'conv', label: 'Requests won', title: 'Share of booking requests received that were confirmed', num: (r) => r.conversionPct, show: (r) => pct(r.conversionPct) }],
  staff: [...BASE,
    { key: 'answer', label: 'Answer time', num: (r) => r.answerMins, show: (r) => mins(r.answerMins) },
    { key: 'confirm', label: 'Confirm time', num: (r) => r.confirmHours, show: (r) => hrs(r.confirmHours) },
    { key: 'bookings', label: 'Bookings made', num: (r) => r.bookings, show: (r) => r.bookings ?? 0 },
    { key: 'sales', label: 'Tickets issued', num: (r) => r.sales, show: (r) => <span>{r.sales ?? 0}{r.salesValue && <span className="block text-xs text-muted">{moneyList(r.salesValue)}</span>}</span> },
    { key: 'overdue', label: 'Overdue to-dos', num: (r) => r.overdue, show: (r) => (r.overdue ? <Badge tone="amber">{r.overdue}</Badge> : 0) }],
  subagents: [...BASE,
    { key: 'bookings', label: 'Orders', num: (r) => r.bookings, show: (r) => r.bookings ?? 0 },
    { key: 'value', label: 'Order value', num: (r) => valueOf(r.bookingValue), show: (r) => moneyList(r.bookingValue) || '-' }],
}

const RANGES: [string, number][] = [['7 days', 7], ['30 days', 30], ['90 days', 90], ['1 year', 365]]
const iso = (d: Date) => d.toISOString().slice(0, 10)

/**
 * User productivity (owner, 22 Nov 2026: "needed every level"): the MP4 admin team, agencies, agency staff and sub-agents.
 * Activity (logins, days active, actions), work done, speed & SLA and business results, by level of access.
 */
export default function Productivity({ admin = false }: { admin?: boolean }) {
  const { user } = useAuth()
  const [days, setDays] = useState(30)
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null)
  const [level, setLevel] = useState('')
  const [find, setFind] = useState('')
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: 'work', desc: true })
  const [open, setOpen] = useState<Row | null>(null)
  const [settings, setSettings] = useState(false)

  const range = useMemo(() => {
    if (custom) return { from: new Date(custom.from + 'T00:00:00'), to: new Date(new Date(custom.to + 'T00:00:00').getTime() + 86_400_000) }
    const to = new Date(); return { from: new Date(to.getTime() - days * 86_400_000), to }
  }, [days, custom])
  const qs = `from=${range.from.toISOString()}&to=${range.to.toISOString()}`
  const q = useQuery({ queryKey: ['productivity', level, qs], queryFn: () => api.get<Report>(`/productivity?level=${level}&${qs}`), placeholderData: (p) => p })
  const r = q.data
  // First load: the server picks the viewer's first level. Later the tab decides (the old data shows while the new level loads).
  useEffect(() => { if (r && !level) setLevel(r.level) }, [r, level])

  const cols = COLS[r?.level ?? 'agencies'] ?? BASE
  const rows = useMemo(() => {
    const t = find.trim().toLowerCase()
    const list = (r?.rows ?? []).filter((x) => !t || x.name.toLowerCase().includes(t) || (x.sub ?? '').toLowerCase().includes(t))
    const col = cols.find((c) => c.key === sort.key)
    return col ? [...list].sort((a, b) => ((col.num(a) ?? -1) - (col.num(b) ?? -1)) * (sort.desc ? -1 : 1)) : list
  }, [r, find, sort, cols])

  const csv = () => {
    if (!r) return
    const head = ['Name', 'Details', ...cols.map((c) => c.label), 'Last seen', ...Object.values(r.areaLabels)]
    const cell = csvQuoted
    const lines = [head.map(cell).join(',')]
    for (const x of rows) {
      lines.push([x.name, x.sub ?? '', ...cols.map((c) => c.key === 'sales' ? `${x.sales ?? 0} ${moneyList(x.salesValue)}` : c.key === 'bookings' ? `${x.bookings ?? 0} ${moneyList(x.bookingValue)}` : c.key === 'value' ? moneyList(x.bookingValue) : c.num(x) ?? ''),
        x.lastSeen ? dateTime(x.lastSeen) : '', ...Object.keys(r.areaLabels).map((k) => x.areas[k] ?? 0)].map(cell).join(','))
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }))
    a.download = `productivity-${r.level}-${iso(range.from)}-to-${iso(new Date(range.to.getTime() - 1))}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  const subtitle = admin
    ? (r?.canSettings ? 'The admin team, agencies, agency staff and sub-agents: activity, work done, speed and business results.' : 'Your own work: logins, actions, work done and to-dos.')
    : user?.staff && user.staff.role !== 'Manager' ? 'Your own work as a staff member.' : 'Your agency, your staff logins and your sub-agents: activity, work done, speed and business results.'

  return (
    <div>
      <PageHeader title={admin ? 'User productivity' : 'Productivity'} subtitle={subtitle}
        action={<div className="flex flex-wrap gap-2">
          {r?.canSettings && <Button variant="outline" onClick={() => setSettings(true)}><Settings2 className="size-4" /> Email & staff settings</Button>}
          {!admin && <span data-prod-sla-link><ButtonLink to="/app/staff-sla" variant="outline"><Timer className="size-4" /> Staff SLA</ButtonLink></span>}
          <Button variant="outline" onClick={csv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>
        </div>} />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <div className="flex gap-1 rounded-xl border border-line bg-white p-1">
          {RANGES.map(([l, n]) => (
            <button key={n} type="button" onClick={() => { setDays(n); setCustom(null) }} className={cx('rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors', !custom && days === n ? 'bg-brand text-on-brand' : 'text-muted hover:bg-paper hover:text-ink')}>{l}</button>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <Input label="From" type="date" value={custom?.from ?? iso(range.from)} max={iso(new Date())} onChange={(e) => e.target.value && setCustom({ from: e.target.value, to: custom?.to ?? iso(new Date()) })} />
          <Input label="To" type="date" value={custom?.to ?? iso(new Date(range.to.getTime() - 1))} max={iso(new Date())} onChange={(e) => e.target.value && setCustom({ from: custom?.from ?? iso(range.from), to: e.target.value })} />
        </div>
        <span className="mb-2 flex items-center gap-1 text-xs text-muted"><CalendarRange className="size-3.5" /> Days in India time</span>
      </div>

      {r && r.levels.length > 1 && <Tabs value={level || r.level} onChange={(v) => { setLevel(v); setFind(''); setSort({ key: 'work', desc: true }) }} tabs={r.levels.map((l) => ({ value: l.key, label: l.label }))} />}
      <ErrorNote error={q.error} />
      {!r ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label={r.level === 'agencies' ? 'Agencies' : r.level === 'subagents' ? 'Sub-agents' : 'People'} value={r.totals.users} icon={<Users className="size-5" />} />
            <Stat label="Active" value={r.totals.activeUsers} hint={r.totals.users ? `${Math.round((100 * r.totals.activeUsers) / r.totals.users)}% did something` : undefined} icon={<Activity className="size-5" />} />
            <Stat label="Logins" value={r.totals.logins.toLocaleString('en-IN')} icon={<LogIn className="size-5" />} />
            <Stat label="Actions" value={r.totals.actions.toLocaleString('en-IN')} icon={<Workflow className="size-5" />} />
            <Stat label="Work done" value={r.totals.work.toLocaleString('en-IN')} icon={<Trophy className="size-5" />} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card title="Day by day"><DayChart days={r.days} /></Card>
            <Card title="Most work done"><TopBars rows={[...r.rows].sort((a, b) => b.work - a.work).filter((x) => x.work > 0).slice(0, 8)} onPick={setOpen} /></Card>
          </div>

          <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search by name" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search by name" />
            </div>
            <p className="text-xs text-muted">Click a column to sort, a name for the day-by-day detail.</p>
          </div>
          {rows.length === 0 ? (
            <Empty title="Nobody here yet">
              {r.level === 'staff' && !admin ? <>Add staff logins on <Link to="/app/staff" className="font-semibold text-brand">Staff logins</Link> so each person's work is counted.</> : 'Nothing to show for this level.'}
            </Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    {cols.map((c) => (
                      <th key={c.key} title={c.title} className="cursor-pointer select-none" onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : true }))}>
                        <span className={cx('inline-flex items-center gap-1', sort.key === c.key && 'text-brand')}>{c.label}<ArrowDownUp className="size-3" /></span>
                      </th>
                    ))}
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id} className="cursor-pointer" onClick={() => setOpen(x)}>
                      <td><p className="font-semibold text-brand">{x.name}</p>{x.sub && <p className="text-xs text-muted">{x.sub}</p>}</td>
                      {cols.map((c) => <td key={c.key} className="tabular-nums">{c.show(x)}</td>)}
                      <td className="text-sm whitespace-nowrap text-muted">{x.lastSeen ? dateTime(x.lastSeen) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.level === 'staff' && (admin ? (r.canSettings && <div className="mt-6"><AdminStaffSla /></div>) : <div className="mt-6"><StaffSlaSummaryCard /></div>)}
          <p className="mt-3 text-xs text-muted">
            Counted from the activity log, bookings, SLA breaches, to-dos, looks and website orders. "Work done" counts finished work once (a booking confirmed counts one ticket however many times it is saved).
            {r.level === 'agencies' && ' Agency figures include their staff logins.'}
          </p>
        </>
      )}
      {open && r && <DetailModal level={r.level} row={open} qs={qs} labels={r.areaLabels} onClose={() => setOpen(null)} />}
      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </div>
  )
}

/** Day-by-day actions (bars) and work done (line). Hand-written SVG. */
function DayChart({ days }: { days: Day[] }) {
  const [hover, setHover] = useState<number | null>(null)
  if (!days.length) return <p className="text-sm text-muted">No days in range.</p>
  const W = 640, H = 200, P = 28
  const max = Math.max(1, ...days.map((d) => Math.max(d.actions, d.work)))
  const bw = (W - P * 2) / days.length
  const y = (v: number) => H - P - (v / max) * (H - P * 2)
  const line = days.map((d, i) => `${i ? 'L' : 'M'}${P + bw * i + bw / 2},${y(d.work)}`).join(' ')
  const h = hover != null ? days[hover] : null
  const label = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...AXIS })
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand/30" /> Actions</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-accent" /> Work done</span>
        {h && <span className="ml-auto font-semibold text-ink">{label(h.day)}: {h.actions} actions · {h.work} work</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto block h-auto max-h-64 w-full" role="img" aria-label="Actions and work done per day" onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => <line key={f} x1={P} x2={W - P} y1={y(max * f)} y2={y(max * f)} stroke="var(--color-line)" strokeDasharray={f ? '3 4' : undefined} />)}
        <text x={P - 6} y={y(max) + 4} textAnchor="end" fontSize="10" fill="var(--color-muted)">{max}</text>
        {days.map((d, i) => (
          <g key={d.day} onMouseEnter={() => setHover(i)}>
            <rect x={P + bw * i} y={P / 2} width={bw} height={H - P * 1.5} fill="transparent" />
            <rect x={P + bw * i + bw * 0.15} y={y(d.actions)} width={Math.max(1, bw * 0.7)} height={H - P - y(d.actions)} rx={Math.min(3, bw / 4)} fill="var(--color-brand)" opacity={hover === i ? 0.55 : 0.28} />
          </g>
        ))}
        <path d={line} fill="none" stroke="var(--color-accent)" strokeWidth="2" strokeLinejoin="round" />
        {days.length <= 45 && days.map((d, i) => d.work > 0 && <circle key={d.day} cx={P + bw * i + bw / 2} cy={y(d.work)} r={2.5} fill="var(--color-accent)" />)}
        {[0, Math.floor(days.length / 2), days.length - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => (
          <text key={i} x={P + bw * i + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{label(days[i].day)}</text>
        ))}
      </svg>
    </div>
  )
}

function TopBars({ rows, onPick }: { rows: Row[]; onPick: (r: Row) => void }) {
  if (!rows.length) return <p className="text-sm text-muted">No finished work in this period yet.</p>
  const max = Math.max(...rows.map((r) => r.work))
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={r.id}>
          <button type="button" onClick={() => onPick(r)} className="w-full text-left">
            <div className="flex items-center justify-between gap-2 text-sm"><span className="truncate"><span className="mr-1.5 text-xs text-muted">{i + 1}</span>{r.name}</span><b className="tabular-nums">{r.work}</b></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-gradient-to-r from-brand to-accent" style={{ width: `${(100 * r.work) / max}%` }} /></div>
          </button>
        </li>
      ))}
    </ul>
  )
}

function DetailModal({ level, row, qs, labels, onClose }: { level: string; row: Row; qs: string; labels: Record<string, string>; onClose: () => void }) {
  const q = useQuery({ queryKey: ['productivity-detail', level, row.id, qs], queryFn: () => api.get<Detail>(`/productivity/detail?level=${level}&id=${row.id}&${qs}`) })
  const d = q.data
  const areas = Object.entries(d?.row.areas ?? row.areas).sort((a, b) => b[1] - a[1])
  const max = Math.max(1, ...areas.map(([, n]) => n))
  return (
    <Modal open onClose={onClose} title={<span>{row.name}{row.sub && <span className="ml-2 text-sm font-normal text-muted">{row.sub}</span>}</span>} size="xl">
      {!d ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Logins" value={d.row.logins} icon={<LogIn className="size-5" />} />
            <Stat label="Days active" value={d.row.activeDays} icon={<CalendarRange className="size-5" />} />
            <Stat label="Actions" value={d.row.actions} icon={<Workflow className="size-5" />} />
            <Stat label="Work done" value={d.row.work} icon={<Trophy className="size-5" />} />
          </div>
          {(d.row.answerMins != null || d.row.confirmHours != null || d.row.onTimePct != null || d.row.breaches) ? (
            <div className="flex flex-wrap gap-2 text-sm">
              {d.row.answerMins != null && <Badge tone="brand"><Timer className="size-3.5" /> Answers in {mins(d.row.answerMins)}</Badge>}
              {d.row.confirmHours != null && <Badge tone="brand"><Timer className="size-3.5" /> Confirms in {hrs(d.row.confirmHours)}</Badge>}
              {d.row.onTimePct != null && <Badge tone="green">To-dos on time {d.row.onTimePct}%</Badge>}
              {!!d.row.breaches && <Badge tone="red">{d.row.breaches} SLA breaches</Badge>}
              {!!d.row.overdue && <Badge tone="amber">{d.row.overdue} overdue</Badge>}
            </div>
          ) : null}
          <DayChart days={d.days} />
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold">Work done by kind</h3>
              {areas.length === 0 ? <p className="text-sm text-muted">No finished work in this period.</p> : (
                <ul className="space-y-2">
                  {areas.map(([k, n]) => (
                    <li key={k} className="text-sm">
                      <div className="flex justify-between"><span>{labels[k] ?? k}</span><b>{n}</b></div>
                      <div className="mt-1 h-1.5 rounded-full bg-paper"><div className="h-full rounded-full bg-brand" style={{ width: `${(100 * n) / max}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Latest activity</h3>
              <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
                {d.recent.length === 0 && <li className="p-3 text-muted">Nothing recorded in this period.</li>}
                {d.recent.map((a, i) => (
                  <li key={i} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:gap-3">
                    <span className="shrink-0 text-xs whitespace-nowrap text-muted sm:w-36">{dateTime(a.at)}</span>
                    <span className="min-w-0 flex-1 break-words">{a.title}{a.area && <Badge tone="green" className="ml-1.5">{a.area}</Badge>}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

interface EmailSettings { enabled: boolean; frequency: 'Daily' | 'Weekly'; hour: number; weekday: number; admins: boolean; agencies: boolean; lastSentAt?: string | null }
interface StaffSettings { enabled: boolean; maxByPlan: Record<string, number> }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Super admin: the scheduled email and how many staff logins each plan gets. */
function SettingsModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const e = useQuery({ queryKey: ['admin', 'prod-email'], queryFn: () => api.get<EmailSettings>('/admin/productivity/settings') })
  const s = useQuery({ queryKey: ['admin', 'staff-settings'], queryFn: () => api.get<StaffSettings>('/admin/staff/settings') })
  const [em, setEm] = useState<EmailSettings | null>(null)
  const [st, setSt] = useState<StaffSettings | null>(null)
  useEffect(() => { if (e.data && !em) setEm(e.data) }, [e.data, em])
  useEffect(() => { if (s.data && !st) setSt(s.data) }, [s.data, st])
  const save = useMutation({
    mutationFn: async () => { await api.put('/admin/productivity/settings', em); await api.put('/admin/staff/settings', st) },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin'] }); onClose() },
  })
  const test = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/productivity/send-now') })
  return (
    <Modal open onClose={onClose} title="Productivity email & staff logins" size="lg">
      {!em || !st ? <Spinner /> : (
        <div className="space-y-6">
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 font-semibold"><Mail className="size-4 text-brand" /> Scheduled email</h3>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={em.enabled} onChange={(x) => setEm({ ...em, enabled: x.target.checked })} /> Send the productivity summary by email</label>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select label="How often" value={em.frequency} onChange={(x) => setEm({ ...em, frequency: x.target.value as EmailSettings['frequency'] })}>
                <option value="Daily">Daily (yesterday)</option><option value="Weekly">Weekly (last 7 days)</option>
              </Select>
              {em.frequency === 'Weekly' && <Select label="On" value={em.weekday} onChange={(x) => setEm({ ...em, weekday: Number(x.target.value) })}>{WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</Select>}
              <Select label="At (India time)" value={em.hour} onChange={(x) => setEm({ ...em, hour: Number(x.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={em.admins} onChange={(x) => setEm({ ...em, admins: x.target.checked })} /> Admins (Super admins: every level; other admins: their own work)</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={em.agencies} onChange={(x) => setEm({ ...em, agencies: x.target.checked })} /> Agencies (their own figures and their staff)</label>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {em.lastSentAt ? <>Last sent {dateTime(em.lastSentAt)}.</> : 'Not sent yet.'}
              <Button size="sm" variant="outline" type="button" loading={test.isPending} onClick={() => test.mutate()}><Send className="size-3.5" /> Send me one now</Button>
              {test.data && <span className="text-emerald-700">{test.data.message}</span>}
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-brand" /> Agency staff logins</h3>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={st.enabled} onChange={(x) => setSt({ ...st, enabled: x.target.checked })} /> Agencies may add staff logins</label>
            <div className="grid gap-3 sm:grid-cols-5">
              {PLANS.map(([k, l]) => <Input key={k} label={l} type="number" min={0} max={500} value={st.maxByPlan[k] ?? 0} onChange={(x) => setSt({ ...st, maxByPlan: { ...st.maxByPlan, [k]: Number(x.target.value) } })} />)}
            </div>
            <Notice>Active staff logins allowed per plan (0 = none). Switching a login off keeps its history.</Notice>
          </section>
          <ErrorNote error={save.error || test.error} />
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
        </div>
      )}
    </Modal>
  )
}
