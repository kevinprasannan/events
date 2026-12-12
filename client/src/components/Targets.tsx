// Sales targets (owner, 26 Nov 2026: "Target need to set monthly, product and account manager ... if target in control like monthly divided
// daily, till-date average is well means 'in control', less means need to push the workforce"). Cards with a progress bar and a marker for
// "where you should be today", the status (Achieved / In control / Push needed) and the needed-per-day figure; the Matsya-yantra celebration
// once per achieved target per viewer. Used on the Targets pages, the Sales pulse (tab + page), the admin Overview (a manager's own card) and
// Account managers.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { CalendarDays, Crosshair } from 'lucide-react'
import { api } from '../lib/api'
import { money } from '../lib/format'
import { useAuth } from '../auth/AuthContext'
import { Badge, Card, cx } from './ui'
import { TargetCelebration } from './TargetCelebration'
import { useAppearance } from './MenuLayout'

export interface TargetPace {
  measure: 'value' | 'count'; target: number; actual: number; pct: number; expectedNow: number; paceRatio: number | null
  status: 'achieved' | 'control' | 'push' | 'missed' | 'upcoming'; label: string; tone: 'green' | 'amber' | 'red' | 'slate'
  needPerDay: number | null; daysLeft: number; projected: number; achievedAt?: string | null; text: string
}
export interface TargetView { id: number; kind: 'product' | 'manager' | 'staff' | 'total'; refId: number; name: string; sub?: string | null; month: string; currency: string; note?: string | null; value?: TargetPace | null; count?: TargetPace | null; mine: boolean }
export interface TargetOption { id: number; name: string; sub?: string | null }
export interface TargetsReport {
  scope: 'admin' | 'agency'; month: string; monthLabel: string; zone: string; now: string; day: number; daysInMonth: number; phase: 'current' | 'past' | 'upcoming'
  targets: TargetView[]; canEdit: boolean; homeCurrency: string; currencies: string[]; products: TargetOption[]; people: TargetOption[]; peopleLabel: string; rules: Record<string, string>
}

const FILL = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500', slate: 'bg-slate-400' }
const TONE = { green: 'green', amber: 'amber', red: 'red', slate: 'gray' } as const

const fmt = (p: TargetPace, cur: string, v: number) => p.measure === 'count' ? `${Math.round(v * 10) / 10}` : money(v, cur)

function PaceLine({ p, cur, onReplay }: { p: TargetPace; cur: string; onReplay?: () => void }) {
  const fill = Math.min(100, p.target > 0 ? (p.actual / p.target) * 100 : 0)
  const mark = Math.min(100, p.target > 0 ? (p.expectedNow / p.target) * 100 : 0)
  return (
    <div className="space-y-1.5" data-target-pace={p.measure} data-target-status={p.status}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-semibold text-ink">{p.measure === 'value' ? 'Sales' : 'Bookings'}</span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums"><b>{fmt(p, cur, p.actual)}</b> <span className="text-muted">/ {fmt(p, cur, p.target)}</span></span>
          <Badge tone={TONE[p.tone]}><span aria-hidden data-status-emoji={p.status}>{statusEmoji(p.status, p.tone)}</span>{p.label}</Badge>
        </span>
      </div>
      <div className="m4t-target-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.pct)} aria-label={`${p.measure === 'value' ? 'Sales' : 'Bookings'} ${p.pct}% of the target`}>
        <div className={cx('fill', FILL[p.tone])} style={{ width: `${fill}%` }} />
        {p.status !== 'upcoming' && p.status !== 'achieved' && mark > 0 && <span className="mark" style={{ left: `${mark}%` }} title={`Where you should be today: ${fmt(p, cur, p.expectedNow)}`} data-pace-marker />}
      </div>
      <p className="text-xs text-muted">
        <b className="text-ink">{p.pct}%</b> · {p.text}
        {p.status !== 'achieved' && p.status !== 'upcoming' && p.daysLeft > 0 && <> At this rate: {fmt(p, cur, p.projected)} by the month end.</>}
        {p.status === 'achieved' && onReplay && <> <button type="button" className="font-semibold text-brand underline" onClick={onReplay} data-cele-replay>Replay</button></>}
      </p>
    </div>
  )
}

export function TargetCard({ t, onReplay }: { t: TargetView; onReplay?: (t: TargetView, p: TargetPace) => void }) {
  const worst = [t.value, t.count].filter(Boolean).map((p) => p!.tone).sort((a, b) => ['red', 'amber', 'slate', 'green'].indexOf(a) - ['red', 'amber', 'slate', 'green'].indexOf(b))[0] ?? 'slate'
  return (
    <div className={cx('card space-y-3 border-l-4 p-4', worst === 'green' ? 'border-l-emerald-500' : worst === 'amber' ? 'border-l-amber-500' : worst === 'red' ? 'border-l-red-500' : 'border-l-slate-300')} data-target-card={t.id} data-target-kind={t.kind}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{t.name}{t.mine && <span className="ml-2 rounded-full bg-brand-light px-2 py-0.5 text-[11px] font-semibold text-brand">You</span>}</p>
          <p className="text-xs text-muted">{t.sub} · {t.currency}{t.note ? ` · ${t.note}` : ''}</p>
        </div>
        <Crosshair className="size-5 shrink-0 text-brand/60" />
      </div>
      {t.value && <PaceLine p={t.value} cur={t.currency} onReplay={onReplay ? () => onReplay(t, t.value!) : undefined} />}
      {t.count && <PaceLine p={t.count} cur={t.currency} onReplay={onReplay ? () => onReplay(t, t.count!) : undefined} />}
    </div>
  )
}

type Cele = { title: string; detail: string }
const celeDetail = (t: TargetView, p: TargetPace) => p.measure === 'value' ? `Sales ${money(p.actual, t.currency)} of ${money(p.target, t.currency)}` : `${p.actual} of ${p.target} bookings`

/** Shows the celebration once per viewer (this browser + login) for the targets newly achieved since they last looked: one arrow for all of
 *  them together, never one after another (owner, 26 Nov 2026: "one screen multiple times seeing arrow hit, no need, once enough"). */
let celeShownAt = 0 // one celebration at a time across every target box on the page
export function useCelebrations(report?: TargetsReport) {
  const { user } = useAuth()
  const [cele, setCele] = useState<Cele | null>(null)
  const who = user ? `${user.id}.${user.staff?.id ?? 0}` : 'x'
  const targetOn = useAppearance().value.celeTarget !== 'off' // Settings → Appearance → Target achieved celebration
  useEffect(() => {
    if (!report || !targetOn) return
    const fresh: { t: TargetView; p: TargetPace; key: string }[] = []
    for (const t of report.targets) for (const p of [t.value, t.count]) {
      if (!p || p.status !== 'achieved') continue
      const key = `m4t.target.cele.${who}.${t.id}.${p.measure}.${p.target}`
      let seen = false
      try { seen = localStorage.getItem(key) === '1' } catch { /* private window: show it */ }
      if (!seen) fresh.push({ t, p, key })
    }
    if (fresh.length === 0 || Date.now() - celeShownAt < 60_000) return
    celeShownAt = Date.now()
    for (const f of fresh) try { localStorage.setItem(f.key, '1') } catch { /* ignore */ }
    if (fresh.length === 1) { setCele({ title: `${fresh[0].t.name} · ${report.monthLabel}`, detail: celeDetail(fresh[0].t, fresh[0].p) }); return }
    const names = [...new Set(fresh.map((f) => f.t.name))]
    setCele({ title: `${names.length > 1 ? `${names.length} targets` : names[0]} · ${report.monthLabel}`, detail: names.length > 1 ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '') : 'Sales value and bookings both reached' })
  }, [report, who, targetOn])
  const overlay = <TargetCelebration open={!!cele} title={cele?.title ?? ''} detail={cele?.detail ?? ''} onClose={() => setCele(null)} />
  const replay = (t: TargetView, p: TargetPace) => setCele({ title: `${t.name} · ${report?.monthLabel ?? ''}`, detail: celeDetail(t, p) })
  return { overlay, replay }
}

export function TargetGrid({ report, emptyText }: { report: TargetsReport; emptyText?: ReactNode }) {
  const { overlay, replay } = useCelebrations(report)
  return (
    <>
      {overlay}
      {report.targets.length === 0 ? (emptyText ?? null) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-target-grid>
          {report.targets.map((t) => <TargetCard key={t.id} t={t} onReplay={replay} />)}
        </div>
      )}
    </>
  )
}

/** The targets box for the Sales pulse, the admin Overview and Account managers. mine = only the viewer's own (manager / staff) targets. */
export function TargetCards({ scope, mine, title = 'Sales targets', hideEmpty }: { scope: 'admin' | 'agency'; mine?: boolean; title?: string; hideEmpty?: boolean }) {
  const { data } = useQuery({
    queryKey: ['targets', scope, 'current', !!mine],
    queryFn: () => api.get<TargetsReport>(scope === 'admin' ? `/admin/targets${mine ? '?mine=true' : ''}` : '/targets'),
    refetchInterval: 120_000,
  })
  const report = useMemo(() => data && mine ? { ...data, targets: data.targets.filter((t) => t.mine) } : data, [data, mine])
  if (!report) return null
  if (report.targets.length === 0 && (hideEmpty || !report.canEdit)) return null
  const to = scope === 'admin' ? '/admin/targets' : '/app/targets'
  return (
    <Card title={<span className="flex items-center gap-2"><Crosshair className="size-4 text-brand" />{title} · {report.monthLabel}</span>}
      action={<Link to={to} className="text-sm font-semibold text-brand">{report.canEdit ? 'Set targets' : 'All targets'} →</Link>} tour="targets">
      <p className="-mt-1 mb-3 flex items-center gap-1 text-xs text-muted"><CalendarDays className="size-3.5" /> Day {report.day} of {report.daysInMonth} · the bar's mark = where you should be today</p>
      <TargetGrid report={report} emptyText={<p className="text-sm text-muted" data-target-empty>No targets for {report.monthLabel} yet. <Link to={to} className="font-semibold text-brand underline">Set them</Link></p>} />
    </Card>
  )
}

/** Status emoji (owner, 26 Nov 2026: "Push needed: some emoji"): achieved = bullseye (Arjuna hit the target), in control = thumbs up,
 *  push needed = flexed arm when close (amber), fire when far behind (red). */
export function statusEmoji(status: string, tone?: string) {
  return status === 'achieved' ? '🎯' : status === 'control' ? '👍' : tone === 'red' ? '🔥' : '💪'
}
