// Staff SLA (owner, 26 Nov 2026: "Some of the user operation only for that we need SLA" → time limits for staff work inside an agency):
// the per-person report (on time / late / overdue, on-time %, hand-overs, by operation), the open-work list with time left / late by and
// "Hand over" (to another staff login or the owner, reason required; the deadline does not reset), and the settings form.
// Used by /app/staff-sla, the agency Productivity page (staff level) and, read only, Admin → User productivity (agency staff level).
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlarmClock, ArrowRightLeft, CheckCircle2, Clock, Hourglass, Timer, Users } from 'lucide-react'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Modal, Notice, Select, Spinner, Stat, Textarea, cx } from './ui'
import { brandName } from '../lib/brand'

export interface SlaOpCount { onTime: number; late: number; open: number; overdue: number }
export interface SlaPersonRow { id: number; name: string; role: string; total: number; onTime: number; late: number; open: number; overdue: number; onTimePct?: number | null; handoversGiven: number; handoversReceived: number; byOp: Record<string, SlaOpCount> }
export interface SlaReport { enabled: boolean; from: string; to: string; people: SlaPersonRow[]; totals: SlaPersonRow; ops: Record<string, string>; measures: Record<string, string>; canEdit: boolean; canHandover: boolean; myStaffId?: number | null; zone: string; agency: string }
export interface SlaItem { key: string; op: string; measure: string; label: string; itemKind: string; itemId: number; title: string; reference?: string | null; link: string; start: string; due: string; doneAt?: string | null; state: 'ontime' | 'late' | 'open' | 'overdue'; person: number; personName: string; assignee?: number | null; assigneeName: string; doer?: number | null; minsLeft: number; handedFrom?: string | null; handReason?: string | null; handedAt?: string | null }
export interface SlaPersonOpt { id: number; name: string; role: string }
export interface SlaOpen { enabled: boolean; items: SlaItem[]; people: SlaPersonOpt[]; canHandoverAll: boolean; myStaffId?: number | null }
export interface SlaSettings {
  enabled: boolean; enabledAt?: string | null
  crmOn: boolean; crmFirstMins: number; crmFollowGraceMins: number
  todoOn: boolean; todoGraceMins: number; todoNoDueMins: number
  bookingOn: boolean; bookingAnswerMins: number; ticketMins: number
  supplierOn: boolean; supplierAnswerMins: number; visaStepMins: number; preqOfferMins: number
  tripOn: boolean; tripGraceMins: number
  remindBeforeMins: number; alertStaff: boolean; alertOwner: boolean; dailySummary: boolean; dailyHour: number
}

export const span = (mins: number) => {
  const m = Math.abs(mins)
  return m < 90 ? `${Math.max(1, Math.round(m))} min` : m < 48 * 60 ? `${(m / 60).toFixed(1).replace(/\.0$/, '')} h` : `${(m / 1440).toFixed(1).replace(/\.0$/, '')} days`
}
const pctTone = (p?: number | null) => (p == null ? 'gray' : p >= 90 ? 'green' : p >= 70 ? 'amber' : 'red') as 'gray' | 'green' | 'amber' | 'red'
const STATE: Record<SlaItem['state'], [string, 'green' | 'red' | 'brand' | 'amber']> = { ontime: ['On time', 'green'], late: ['Late', 'red'], open: ['Open', 'brand'], overdue: ['Overdue', 'amber'] }

/** Per person: on-time %, on time / late / overdue now / open, hand-overs, and the same per operation. */
export function SlaPeopleTable({ report, onPick }: { report: SlaReport; onPick?: (p: SlaPersonRow) => void }) {
  const ops = Object.entries(report.ops)
  if (report.people.length === 0) return <Empty title="Nothing yet">No work with a time limit in this period.</Empty>
  return (
    <div className="space-y-3" data-sla-people>
      <div className="table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr>
              <th>Person</th><th title="Done on time out of all finished or overdue work">On time %</th><th>On time</th><th>Late</th><th title="Not done and past the limit now">Overdue now</th><th>Open</th>
              <th title="Handed over to someone else / received from someone">Hand-overs</th>
              {ops.map(([k, l]) => <th key={k}>{l}</th>)}
            </tr>
          </thead>
          <tbody>
            {report.people.map((p) => (
              <tr key={p.id} data-sla-person={p.id} className={cx(onPick && 'cursor-pointer')} onClick={() => onPick?.(p)}>
                <td><p className="font-semibold text-ink">{p.name}</p><p className="text-xs text-muted">{p.role === 'ReadOnly' ? 'Read-only' : p.role}</p></td>
                <td>{p.onTimePct == null ? <span className="text-muted">-</span> : <Badge tone={pctTone(p.onTimePct)}>{p.onTimePct}%</Badge>}</td>
                <td className="tabular-nums">{p.onTime}</td>
                <td className="tabular-nums">{p.late ? <b className="text-red-700">{p.late}</b> : 0}</td>
                <td className="tabular-nums">{p.overdue ? <Badge tone="amber">{p.overdue}</Badge> : 0}</td>
                <td className="tabular-nums">{p.open}</td>
                <td className="text-sm tabular-nums">{p.handoversGiven} out · {p.handoversReceived} in</td>
                {ops.map(([k]) => { const c = p.byOp[k]; const n = c ? c.onTime + c.late + c.open + c.overdue : 0; return (
                  <td key={k} className="text-xs tabular-nums whitespace-nowrap">{n === 0 ? <span className="text-muted">-</span> : <><span className="text-emerald-700">{c.onTime}✓</span> · <span className={c.late ? 'text-red-700' : ''}>{c.late} late</span>{c.overdue > 0 && <> · <span className="text-amber-700">{c.overdue} overdue</span></>}{c.open > 0 && <> · {c.open} open</>}</>}</td>
                ) })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 md:hidden">
        {report.people.map((p) => (
          <button key={p.id} type="button" onClick={() => onPick?.(p)} className="card w-full p-3 text-left" data-sla-person-card={p.id}>
            <div className="flex items-center justify-between gap-2"><b className="truncate text-sm text-ink">{p.name}</b>{p.onTimePct != null && <Badge tone={pctTone(p.onTimePct)}>{p.onTimePct}% on time</Badge>}</div>
            <p className="mt-1 text-xs text-muted">{p.onTime} on time · {p.late} late · {p.overdue} overdue · {p.open} open · {p.handoversGiven} handed over</p>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Totals on top of the report. */
export function SlaStats({ report }: { report: SlaReport }) {
  const t = report.totals
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-sla-stats>
      <Stat label="On time" value={t.onTimePct == null ? '-' : `${t.onTimePct}%`} hint={`${t.onTime} of ${t.onTime + t.late + t.overdue}`} icon={<CheckCircle2 className="size-5" />} />
      <Stat label="Late" value={t.late} icon={<AlarmClock className="size-5" />} />
      <Stat label="Overdue now" value={t.overdue} icon={<Hourglass className="size-5" />} />
      <Stat label="Open" value={t.open} icon={<Clock className="size-5" />} />
      <Stat label="Hand-overs" value={t.handoversGiven} icon={<ArrowRightLeft className="size-5" />} />
    </div>
  )
}

/** Open work, soonest due first, with time left / late by and the hand-over button. */
export function OpenWorkList({ open, readOnly, onHandover }: { open: SlaOpen; readOnly?: boolean; onHandover?: (i: SlaItem) => void }) {
  const [person, setPerson] = useState('all')
  const people = useMemo(() => [...new Map(open.items.map((i) => [i.person, i.personName])).entries()], [open.items])
  const list = open.items.filter((i) => person === 'all' || String(i.person) === person)
  const canHand = (i: SlaItem) => !readOnly && (open.canHandoverAll || (open.myStaffId != null && i.assignee === open.myStaffId))
  if (open.items.length === 0) return <Empty title="Nothing waiting">No open work with a time limit right now.</Empty>
  return (
    <div className="space-y-3" data-sla-open>
      {people.length > 1 && (
        <Select aria-label="Person" className="max-w-xs" value={person} onChange={(e) => setPerson(e.target.value)} data-sla-filter>
          <option value="all">Everyone ({open.items.length})</option>
          {people.map(([id, n]) => <option key={id} value={id}>{n} ({open.items.filter((i) => i.person === id).length})</option>)}
        </Select>
      )}
      <ul className="space-y-2">
        {list.map((i) => (
          <li key={i.key} className={cx('card flex flex-col gap-2 p-3 sm:flex-row sm:items-center', i.state === 'overdue' && 'border-amber-300')} data-sla-item={i.key} data-sla-state={i.state}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATE[i.state][1]}>{i.state === 'overdue' ? `Late by ${span(-i.minsLeft)}` : `${span(i.minsLeft)} left`}</Badge>
                <span className="text-xs font-semibold text-muted">{i.label}</span>
              </div>
              <Link to={i.link} className="mt-1 block truncate font-semibold text-ink hover:text-brand">{i.title}{i.reference && <span className="ml-1.5 text-xs font-normal text-muted">{i.reference}</span>}</Link>
              <p className="text-xs text-muted">Due {dateTime(i.due)} · with <b className="text-ink/80">{i.assigneeName}</b></p>
              {i.handedFrom && <p className="mt-0.5 text-xs text-ink/70" data-sla-handed>Handed over from {i.handedFrom}: {i.handReason}</p>}
            </div>
            {onHandover && canHand(i) && <Button size="sm" variant="outline" onClick={() => onHandover(i)} data-sla-handover-btn={i.key}><ArrowRightLeft className="size-4" /> Hand over</Button>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Hand an item to another staff login or the owner, with a reason. The deadline stays as it was. */
export function HandoverModal({ item, people, onClose, onDone }: { item: SlaItem; people: SlaPersonOpt[]; onClose: () => void; onDone: () => void }) {
  const choices = people.filter((p) => p.id !== (item.assignee ?? -1))
  const [to, setTo] = useState<string>(choices[0] ? String(choices[0].id) : '')
  const [reason, setReason] = useState('')
  const go = useMutation({
    mutationFn: () => api.post('/staff-sla/handover', { kind: item.itemKind, itemId: item.itemId, toStaffId: Number(to), reason }),
    onSuccess: () => { onDone(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Hand over work" size="md">
      <div className="space-y-4" data-sla-handover>
        <div className="rounded-xl bg-paper p-3 text-sm">
          <p className="font-semibold text-ink">{item.title}</p>
          <p className="text-xs text-muted">{item.label} · now with {item.assigneeName}</p>
          <p className={cx('mt-1 text-xs font-semibold', item.state === 'overdue' ? 'text-amber-700' : 'text-brand')}>
            {item.state === 'overdue' ? `Already late by ${span(-item.minsLeft)}.` : `${span(item.minsLeft)} left.`} The deadline doesn't reset: the customer is still waiting.
          </p>
        </div>
        <Select label="Hand over to" value={to} onChange={(e) => setTo(e.target.value)} data-sla-to>
          {choices.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id > 0 ? ` (${p.role})` : ''}</option>)}
        </Select>
        <Textarea label="Reason (required)" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. On leave tomorrow; the customer asked for a Hindi speaker" data-sla-reason />
        <Notice>The new person, the previous one and the owner / Managers are told. Hand-overs are counted on the Staff SLA report.</Notice>
        <ErrorNote error={go.error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={go.isPending} disabled={!to || reason.trim().length < 3} onClick={() => go.mutate()} data-sla-handover-go><ArrowRightLeft className="size-4" /> Hand over</Button>
        </div>
      </div>
    </Modal>
  )
}

type NumKey = { [K in keyof SlaSettings]-?: SlaSettings[K] extends number ? K : never }[keyof SlaSettings]
type BoolKey = { [K in keyof SlaSettings]-?: SlaSettings[K] extends boolean ? K : never }[keyof SlaSettings]

/** Settings form (owner / Manager edit; others read). Limits typed in hours or minutes, stored in minutes. */
export function SlaSettingsForm({ initial, canEdit, zone, onSaved }: { initial: SlaSettings; canEdit: boolean; zone: string; onSaved: () => void }) {
  const [s, setS] = useState(initial)
  useEffect(() => setS(initial), [initial])
  const save = useMutation({ mutationFn: () => api.put('/staff-sla/settings', s), onSuccess: onSaved })
  const set = <K extends keyof SlaSettings>(k: K, v: SlaSettings[K]) => setS((x) => ({ ...x, [k]: v }))
  const lim = (k: NumKey, label: string, unit: 'h' | 'min' = 'h') => (
    <label className="block text-sm">
      <span className="text-xs font-semibold text-muted">{label}</span>
      <span className="mt-1 flex items-center gap-2">
        <input type="number" min={0} step={unit === 'h' ? 0.25 : 5} disabled={!canEdit} className="input w-28" data-sla-limit={k}
          value={unit === 'h' ? +(Number(s[k]) / 60).toFixed(2) : Number(s[k])}
          onChange={(e) => set(k, Math.round(Number(e.target.value) * (unit === 'h' ? 60 : 1)) as never)} />
        <span className="text-xs text-muted">{unit === 'h' ? 'hours' : 'minutes'}</span>
      </span>
    </label>
  )
  const tick = (k: BoolKey, label: string) => (
    <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" disabled={!canEdit} checked={!!s[k]} onChange={(e) => set(k, e.target.checked as never)} data-sla-tick={k} /> {label}</label>
  )
  return (
    <div className="space-y-4" data-sla-settings>
      {!canEdit && <Notice tone="amber">Only the owner or a Manager can change these.</Notice>}
      <Card>
        {tick('enabled', 'Use Staff SLA for my agency')}
        <p className="mt-1 text-xs text-muted">Off: nothing is counted or alerted. Alerts only cover work due after the day it is switched on.</p>
      </Card>
      <div className={cx('grid gap-4 lg:grid-cols-2', !s.enabled && 'opacity-60')}>
        <Card title="CRM leads">
          {tick('crmOn', 'Count CRM leads')}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{lim('crmFirstMins', 'First contact of a new lead within')}{lim('crmFollowGraceMins', 'Follow-up done within its time +', 'min')}</div>
          <p className="mt-2 text-xs text-muted">New manual, website and email leads: a call, WhatsApp, email or note logged (or the stage moved). Counts for the lead's assigned person.</p>
        </Card>
        <Card title="To-do tasks">
          {tick('todoOn', 'Count to-do tasks')}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{lim('todoGraceMins', 'Done by the due time +', 'min')}{lim('todoNoDueMins', 'No due time: done within')}</div>
          <p className="mt-2 text-xs text-muted">Tasks given to a staff login (Assigned to = their name) count for them; others for the owner.</p>
        </Card>
        <Card title="Booking requests you sell">
          {tick('bookingOn', 'Count booking requests')}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{lim('bookingAnswerMins', 'Answer a request within', 'min')}{lim('ticketMins', 'Ticket / PNR within (after confirming)')}</div>
          <p className="mt-2 text-xs text-muted">Acknowledge, accept, counter or reject. Credited to the staff login who did it, else to the person it was handed to.</p>
        </Card>
        <Card title="Supplier requests & visas">
          {tick('supplierOn', 'Count supplier requests, visa steps and product requests')}
          <div className="mt-3 grid gap-3 sm:grid-cols-3">{lim('supplierAnswerMins', 'Answer a request to supplier')}{lim('visaStepMins', 'Next visa step')}{lim('preqOfferMins', 'Offer / decline a product request')}</div>
          <p className="mt-2 text-xs text-muted">Visa steps count while it is your turn (documents received, visa approved), not while the embassy is working.</p>
        </Card>
        <Card title="Before-travel checklist">
          {tick('tripOn', 'Count before-travel checklist items (hotel confirmation no., name lists, vouchers …)')}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{lim('tripGraceMins', "Done by the item's due time (D-N) +", 'min')}</div>
          <p className="mt-2 text-xs text-muted">Each item is due a set number of days before travel. Credited to the staff login who ticked it, else to the person the booking was handed to.</p>
        </Card>
      </div>
      <Card title="Alerts">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            {tick('alertStaff', 'Remind the staff member before the limit, and tell them when it is late')}
            {lim('remindBeforeMins', 'Reminder before the limit', 'min')}
          </div>
          <div className="space-y-2">
            {tick('alertOwner', 'Tell the owner and Managers when work goes late')}
            {tick('dailySummary', 'Daily summary of late and overdue work per person')}
            <Select label={`Daily summary at (${zone})`} value={s.dailyHour} disabled={!canEdit} onChange={(e) => set('dailyHour', Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </Select>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted">Staff are told by email (and WhatsApp when your WhatsApp alerts add-on has "Staff SLA" ticked); the owner by the bell and email. Each alert goes once.</p>
      </Card>
      <ErrorNote error={save.error} />
      {canEdit && <div className="flex pb-16"><Button loading={save.isPending} onClick={() => save.mutate()} data-sla-save>Save Staff SLA settings</Button></div>}
    </div>
  )
}

/** Short summary card for the agency Productivity page (staff level). */
export function StaffSlaSummaryCard() {
  const q = useQuery({ queryKey: ['staff-sla', 'report', 30], queryFn: () => api.get<SlaReport>('/staff-sla') })
  const r = q.data
  return (
    <Card title={<span className="flex items-center gap-2"><Timer className="size-4 text-brand" /> Staff SLA (last 30 days)</span>} action={<Link to="/app/staff-sla" className="text-sm font-semibold text-brand">Open Staff SLA</Link>}>
      <div data-prod-sla>
        {!r ? <Spinner /> : !r.enabled ? <p className="text-sm text-muted">Staff SLA is off. {r.canEdit && <Link to="/app/staff-sla?tab=settings" className="font-semibold text-brand">Switch it on</Link>} to see who works on time.</p>
          : <SlaPeopleTable report={r} />}
      </div>
    </Card>
  )
}

/** Admin → User productivity (agency staff level): one agency's Staff SLA, read only. Super admin. */
export function AdminStaffSla() {
  const list = useQuery({ queryKey: ['admin', 'staff-sla', 'agencies'], queryFn: () => api.get<{ id: number; agency: string; enabled: boolean; staff: number }[]>('/admin/staff-sla/agencies') })
  const [id, setId] = useState<number | null>(null)
  useEffect(() => { if (id == null && list.data?.length) setId(list.data[0].id) }, [list.data, id])
  const q = useQuery({ queryKey: ['admin', 'staff-sla', id], enabled: id != null, queryFn: () => api.get<{ report: SlaReport; open: SlaOpen }>(`/admin/staff-sla/${id}`) })
  return (
    <Card title={<span className="flex items-center gap-2"><Users className="size-4 text-brand" /> Staff SLA per agency (read only)</span>}>
      <div className="space-y-4" data-admin-sla>
        <ErrorNote error={list.error || q.error} />
        {list.data && list.data.length === 0 && <p className="text-sm text-muted">No agency has staff logins yet.</p>}
        {list.data && list.data.length > 0 && (
          <Select label="Agency" className="max-w-md" value={id ?? ''} onChange={(e) => setId(Number(e.target.value))} data-admin-sla-agency>
            {list.data.map((a) => <option key={a.id} value={a.id}>{a.agency} · {a.staff} staff · Staff SLA {a.enabled ? 'on' : 'off'}</option>)}
          </Select>
        )}
        {id != null && (!q.data ? <Spinner /> : !q.data.report.enabled ? <p className="text-sm text-muted">This agency hasn't switched Staff SLA on. Only the agency sets it; {brandName()} only views it.</p> : (
          <>
            <SlaStats report={q.data.report} />
            <SlaPeopleTable report={q.data.report} />
            <h3 className="text-sm font-semibold text-ink">Open work ({q.data.open.items.length})</h3>
            <OpenWorkList open={q.data.open} readOnly />
          </>
        ))}
      </div>
    </Card>
  )
}
