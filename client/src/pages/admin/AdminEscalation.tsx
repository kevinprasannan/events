import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Play, Plus, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { ChatPanel, PLATFORM_NOTICE } from '../../components/ChatPanel'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea } from '../../components/ui'
import { COMPLAINT_LABEL, COMPLAINT_TONE, type Complaint } from '../portal/Complaints'
import VisaDesk from '../portal/VisaDesk'
import { CHANGE_LABEL, STATUS_LABEL, STATUS_TONE, type BookingChange } from '../../components/BookingChanges'
import { PremiumBadge } from '../../components/PremiumBadge'

export interface Breach { id: number; sellerId: number; seller: string; kind: string; detail: string; minutesLate?: number | null; bookingReference?: string | null; excused: boolean; excuseNote?: string | null; createdAt: string }
export interface Penalty { id: number; sellerId: number; seller: string; kind: string; status: string; reason: string; ruleKey?: string | null; breachCount: number; points?: number | null; amount?: number | null; endsAt?: string | null; createdBy: string; createdAt: string; cancelledBy?: string | null; cancelNote?: string | null }
interface Rule { key: string; name: string; count: number; withinDays: number; kind: PenaltyKind; points?: number | null; amount?: number | null; days?: number | null }
interface Settings {
  enabled: boolean; ackMinutes: number; whatsAppOnRequest: boolean; callOnEscalation: boolean; whatsAppAdmins: boolean
  penaltiesEnabled: boolean; rules: Rule[]; chatEmail: boolean; chatWhatsApp: boolean; complaintCategories: string[]; technicalCategories?: string[] | null
}
interface InboxRow { kind: 'Booking' | 'Complaint' | 'Support'; id: number; title: string; lastFrom: string; lastText: string; lastAt: string; unread: number; waitingForSupport: boolean }
type PenaltyKind = 'Warning' | 'ScoreDeduction' | 'Fine' | 'Suspension'

export const BREACH_LABEL: Record<string, string> = { NotAcknowledged: 'Not acknowledged', Expired: 'Request expired', TicketLate: 'Ticket late', RefundOverdue: 'Refund overdue', Complaint: 'Request not solved / upheld complaint', BookedElsewhere: 'Lost: booked elsewhere', Other: 'Other' }
export const PENALTY_LABEL: Record<string, string> = { Warning: 'Warning', ScoreDeduction: 'Score deduction', Fine: 'Fine', Suspension: 'Network suspension' }
export const penaltyWhat = (p: { kind: string; points?: number | null; amount?: number | null; endsAt?: string | null }) =>
  p.kind === 'ScoreDeduction' ? `−${p.points ?? 0} trust points${p.endsAt ? ` until ${date(p.endsAt)}` : ''}`
    : p.kind === 'Fine' ? `${money(p.amount ?? 0)} on the platform-fee bill`
      : p.kind === 'Suspension' ? `Off the network${p.endsAt ? ` until ${date(p.endsAt)}` : ''}` : 'Warning'

/** Admin: complaints, support chats, SLA breaches, penalties and the escalation / penalty rules. */
export default function AdminEscalation() {
  // A notification link (?tab=chats&chat=Kind-ID or ?tab=visas&booking=ID) opens the conversation.
  const [sp] = useSearchParams()
  const [tab, setTab] = useState<'complaints' | 'chats' | 'changes' | 'visas' | 'breaches' | 'penalties' | 'settings'>((['chats', 'visas'] as const).find((t) => t === sp.get('tab')) ?? 'complaints')
  return (
    <>
      <PageHeader title="Complaints & SLA" subtitle="Requests not acknowledged in time are escalated and recorded as breaches; the penalty program applies the rules below. Every penalty can be cancelled." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'complaints', label: 'Complaints' }, { value: 'chats', label: 'Support chats' }, { value: 'changes', label: 'Booking changes' }, { value: 'visas', label: 'Visa tracker' }, { value: 'breaches', label: 'SLA breaches' }, { value: 'penalties', label: 'Penalties' }, { value: 'settings', label: 'Rules & alerts' }]} />
      {tab === 'complaints' ? <Complaints /> : tab === 'chats' ? <Chats /> : tab === 'changes' ? <Changes /> : tab === 'visas' ? <VisaDesk admin /> : tab === 'breaches' ? <Breaches /> : tab === 'penalties' ? <Penalties /> : <SettingsForm />}
    </>
  )
}

function Complaints() {
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['admin', 'complaints', status], queryFn: () => api.get<Complaint[]>(`/admin/complaints${status ? `?status=${status}` : ''}`) })
  const [open, setOpen] = useState<Complaint | null>(null)
  return (
    <>
      <div className="mb-3 flex gap-2"><Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-48"><option value="">All complaints</option>{Object.entries(COMPLAINT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No complaints" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Reference</th><th>From</th><th>About</th><th>Subject</th><th>Status</th><th>Updated</th><th /></tr></thead>
            <tbody>{q.data.map((c) => (
              <tr key={c.id}>
                <td className="font-mono text-xs font-semibold">{c.reference}</td>
                <td>{c.raisedBy} <PremiumBadge id={c.raisedById} compact /></td>
                <td>{c.againstSeller ?? '—'}{c.bookingReference && <span className="block font-mono text-xs text-muted">{c.bookingReference}</span>}</td>
                <td><b>{c.subject}</b><span className="block text-xs text-muted">{c.category} · {c.priority}{c.assignedTo ? ` · ${c.assignedTo}` : ''}</span></td>
                <td><Badge tone={COMPLAINT_TONE[c.status]}>{COMPLAINT_LABEL[c.status]}</Badge>{c.upheld && <Badge tone="red" className="ml-1">Not solved</Badge>}<span className="mt-0.5 block text-[11px] text-muted">{c.bookingId != null ? 'Request to supplier (agencies)' : 'Technical: MP4'}</span></td>
                <td className="text-xs whitespace-nowrap">{date(c.updatedAt, true)}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(c)}>Open{c.messages ? ` (${c.messages})` : ''}</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {open && <ComplaintModal c={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function ComplaintModal({ c, onClose }: { c: Complaint; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ status: c.status, priority: c.priority, assignedTo: c.assignedTo ?? '', resolution: c.resolution ?? '', upheld: c.upheld })
  const m = useMutation({
    mutationFn: () => api.put(`/admin/complaints/${c.id}`, f),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'complaints'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`${c.reference} · ${c.subject}`} size="lg">
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-3">
          <p className="text-sm text-muted">From <b>{c.raisedBy}</b> <PremiumBadge id={c.raisedById} />{c.againstSeller && <> about <b>{c.againstSeller}</b></>}{c.bookingReference && <> · booking <span className="font-mono">{c.bookingReference}</span></>} · {date(c.createdAt, true)}</p>
          <p className="rounded-lg bg-paper p-3 text-sm whitespace-pre-line">{c.description}</p>
          <ChatPanel kind="Complaint" id={c.id} readOnly={c.bookingId ? 'Read only: the buyer agency and the supplier settle booking complaints.' : undefined} />
        </div>
        {c.bookingId ? (
          <div className="space-y-2 rounded-lg bg-paper p-3 text-sm" data-platform-notice>
            <p className="font-semibold">Handled by the agencies</p>
            <p className="text-muted">{PLATFORM_NOTICE} The supplier marks it resolved; {c.raisedBy} closes it (solved or not). Closed as not solved counts on the supplier's SLA score.</p>
            {c.resolution && <p className="whitespace-pre-line"><b>Resolution:</b> {c.resolution}</p>}
          </div>
        ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
          <Select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Complaint['status'] })}>{Object.entries(COMPLAINT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['Low', 'Normal', 'High', 'Urgent'].map((p) => <option key={p}>{p}</option>)}</Select>
          <Input label="Assigned to" value={f.assignedTo} onChange={(e) => setF({ ...f, assignedTo: e.target.value })} />
          <Textarea label="Resolution" rows={4} value={f.resolution} onChange={(e) => setF({ ...f, resolution: e.target.value })} hint="Shown to the agent." />
          {c.againstSellerId && (
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.upheld} onChange={(e) => setF({ ...f, upheld: e.target.checked })} />
              <span><b>Upheld against the supplier</b><span className="block text-xs text-muted">Records a breach that counts toward penalties.</span></span></label>
          )}
          <ErrorNote error={m.error} />
          <Button type="submit" className="w-full" loading={m.isPending}>Save</Button>
        </form>
        )}
      </div>
    </Modal>
  )
}

function Chats() {
  const q = useQuery({ queryKey: ['admin', 'chats'], queryFn: () => api.get<InboxRow[]>('/admin/chats'), refetchInterval: 30_000 })
  const [open, setOpen] = useState<InboxRow | null>(null)
  const [sp] = useSearchParams()
  const linked = sp.get('chat')
  useEffect(() => { if (linked && q.data && !open) { const r = q.data.find((x) => `${x.kind}-${x.id}` === linked); if (r) setOpen(r) } }, [linked, q.data, open])
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No conversations yet">Booking (PNR), complaint and support chats appear here.</Empty>
  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <div className="card divide-y divide-line">
        {q.data.map((r) => (
          <button key={`${r.kind}-${r.id}`} type="button" onClick={() => setOpen(r)} className={`block w-full px-4 py-3 text-left hover:bg-paper ${open?.kind === r.kind && open.id === r.id ? 'bg-brand-light' : ''}`}>
            <div className="flex items-center justify-between gap-2"><b className="truncate text-sm">{r.title}</b>{r.waitingForSupport ? <Badge tone="amber">Waiting</Badge> : r.unread > 0 && <Badge tone="blue">{r.unread}</Badge>}</div>
            <p className="truncate text-xs text-muted">{r.kind} · {r.lastFrom}: {r.lastText}</p>
            <p className="text-[11px] text-muted">{date(r.lastAt, true)}</p>
          </button>
        ))}
      </div>
      <div>{open ? <><p className="mb-2 font-semibold">{open.title}</p><ChatPanel key={`${open.kind}-${open.id}`} kind={open.kind} id={open.id} height="h-[28rem]" readOnly={open.kind === 'Booking' ? 'Read only: this conversation is between the buyer agency and the supplier.' : undefined} /></> : <Empty title="Pick a conversation" />}</div>
    </div>
  )
}

function Breaches() {
  const qc = useQueryClient()
  const [days, setDays] = useState(30)
  const q = useQuery({ queryKey: ['admin', 'penalties', days], queryFn: () => api.get<{ breaches: Breach[]; penalties: Penalty[] }>(`/admin/penalties?days=${days}`) })
  const [excuse, setExcuse] = useState<Breach | null>(null)
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: () => api.post(`/admin/breaches/${excuse!.id}/excuse`, { note }),
    onSuccess: () => { setExcuse(null); setNote(''); void qc.invalidateQueries({ queryKey: ['admin', 'penalties'] }) },
  })
  const run = useMutation({ mutationFn: () => api.post<{ alerts: number; penalties: number }>('/admin/escalation/run', {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'penalties'] }) })
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-40">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select>
        <Button variant="outline" onClick={() => run.mutate()} loading={run.isPending}><Play className="size-4" /> Run checks now</Button>
        {run.data && <span className="text-sm text-muted">{plural(run.data.alerts, 'escalation')}, {run.data.penalties} penalty(ies) applied.</span>}
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.breaches.length ? <Empty title="No breaches" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Supplier</th><th>Breach</th><th>Detail</th><th /></tr></thead>
            <tbody>{q.data.breaches.map((b) => (
              <tr key={b.id} className={b.excused ? 'opacity-50' : undefined}>
                <td className="text-xs whitespace-nowrap">{date(b.createdAt, true)}</td>
                <td>{b.seller}</td>
                <td><Badge tone={b.excused ? 'gray' : 'red'}>{BREACH_LABEL[b.kind] ?? b.kind}</Badge></td>
                <td className="text-sm">{b.detail}{b.excused && <span className="block text-xs text-muted">Excused: {b.excuseNote}</span>}</td>
                <td className="text-right">{!b.excused && <Button size="sm" variant="outline" onClick={() => setExcuse(b)}>Excuse</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {excuse && (
        <Modal open onClose={() => setExcuse(null)} title="Excuse this breach" size="sm">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
            <p className="text-sm">{excuse.seller}: {excuse.detail}</p>
            <Textarea label="Why" required value={note} onChange={(e) => setNote(e.target.value)} hint="It no longer counts toward penalties." />
            <ErrorNote error={m.error} />
            <Button type="submit" className="w-full" loading={m.isPending}>Excuse</Button>
          </form>
        </Modal>
      )}
    </>
  )
}

function Penalties() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'penalties', 90], queryFn: () => api.get<{ breaches: Breach[]; penalties: Penalty[] }>('/admin/penalties?days=90') })
  const [cancel, setCancel] = useState<Penalty | null>(null)
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const m = useMutation({
    mutationFn: () => api.post(`/admin/penalties/${cancel!.id}/cancel`, { note }),
    onSuccess: () => { setCancel(null); setNote(''); void qc.invalidateQueries({ queryKey: ['admin', 'penalties'] }) },
  })
  return (
    <>
      <div className="mb-3"><Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add a penalty</Button></div>
      {q.isLoading ? <Spinner /> : !q.data?.penalties.length ? <Empty title="No penalties" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Supplier</th><th>Penalty</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>{q.data.penalties.map((p) => (
              <tr key={p.id} className={p.status !== 'Active' ? 'opacity-60' : undefined}>
                <td className="text-xs whitespace-nowrap">{date(p.createdAt, true)}<span className="block text-muted">{p.createdBy}</span></td>
                <td>{p.seller}</td>
                <td><b>{PENALTY_LABEL[p.kind]}</b><span className="block text-xs text-muted">{penaltyWhat(p)}</span></td>
                <td className="text-sm">{p.reason}</td>
                <td><Badge tone={p.status === 'Active' ? 'red' : 'gray'}>{p.status}</Badge>{p.cancelledBy && <span className="block text-xs text-muted">by {p.cancelledBy}: {p.cancelNote}</span>}</td>
                <td className="text-right">{p.status === 'Active' && <Button size="sm" variant="outline" onClick={() => setCancel(p)}>Cancel</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {cancel && (
        <Modal open onClose={() => setCancel(null)} title="Cancel this penalty" size="sm">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
            <p className="text-sm">{cancel.seller}: {PENALTY_LABEL[cancel.kind]} ({penaltyWhat(cancel)})</p>
            <Textarea label="Why" required value={note} onChange={(e) => setNote(e.target.value)} />
            <ErrorNote error={m.error} />
            <Button type="submit" className="w-full" loading={m.isPending}>Cancel penalty</Button>
          </form>
        </Modal>
      )}
      {adding && <AddPenalty onClose={() => setAdding(false)} />}
    </>
  )
}

function AddPenalty({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const sellers = useQuery({ queryKey: ['admin', 'trust', 'all'], queryFn: () => api.get<{ userId: number; agency: string }[]>('/admin/trust/sellers') })
  const [f, setF] = useState<{ sellerId: number; kind: PenaltyKind; reason: string; points: number; amount: number; days: number }>({ sellerId: 0, kind: 'Warning', reason: '', points: 10, amount: 500, days: 7 })
  const m = useMutation({
    mutationFn: () => api.post('/admin/penalties', { sellerId: f.sellerId, kind: f.kind, reason: f.reason, points: f.kind === 'ScoreDeduction' ? f.points : null, amount: f.kind === 'Fine' ? f.amount : null, days: f.kind === 'ScoreDeduction' || f.kind === 'Suspension' ? f.days : null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'penalties'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Add a penalty" size="md">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <Select label="Supplier" required value={f.sellerId || ''} onChange={(e) => setF({ ...f, sellerId: Number(e.target.value) })}><option value="">Choose…</option>{(sellers.data ?? []).map((s) => <option key={s.userId} value={s.userId}>{s.agency}</option>)}</Select>
        <Select label="Penalty" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as PenaltyKind })}>{Object.entries(PENALTY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <div className="grid grid-cols-2 gap-3">
          {f.kind === 'ScoreDeduction' && <Input label="Points" type="number" min={1} max={100} value={f.points} onChange={(e) => setF({ ...f, points: Number(e.target.value) })} />}
          {f.kind === 'Fine' && <Input label="Amount (INR)" type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: Number(e.target.value) })} />}
          {(f.kind === 'ScoreDeduction' || f.kind === 'Suspension') && <Input label="For (days)" type="number" min={1} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} />}
        </div>
        <Textarea label="Reason" required value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} hint="The supplier sees this." />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Apply penalty</Button>
      </form>
    </Modal>
  )
}

function SettingsForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'escalation', 'settings'], queryFn: () => api.get<Settings>('/admin/escalation/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [cats, setCats] = useState('')
  const [tech, setTech] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) { setS(q.data); setCats(q.data.complaintCategories.join('\n')); setTech((q.data.technicalCategories ?? []).join('\n')) } }, [q.data])
  const save = useMutation({
    mutationFn: (v: Settings) => api.put<Settings>('/admin/escalation/settings', v),
    onSuccess: (r) => { setS(r); setCats(r.complaintCategories.join('\n')); setTech((r.technicalCategories ?? []).join('\n')); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'escalation'] }) },
  })
  if (!s) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const set = (p: Partial<Settings>) => { setSaved(false); setS({ ...s, ...p }) }
  const setRule = (i: number, p: Partial<Rule>) => set({ rules: s.rules.map((r, j) => (j === i ? { ...r, ...p } : r)) })
  const T = ({ k, label, hint }: { k: keyof Settings; label: string; hint?: string }) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={s[k] as boolean} onChange={(e) => set({ [k]: e.target.checked } as Partial<Settings>)} /><span><b>{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>
  )
  const num = (v: string) => (v === '' ? null : Math.max(0, Number(v) || 0))
  return (
    <form className="max-w-5xl space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...s, complaintCategories: cats.split('\n').map((c) => c.trim()).filter(Boolean), technicalCategories: tech.split('\n').map((c) => c.trim()).filter(Boolean) }) }}>
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Escalation">
          <div className="space-y-3">
            <T k="enabled" label="Escalate requests that aren't acknowledged" hint="Alerts the supplier again, the buyer agency and MP4 admin, and marks the booking SLA delayed." />
            <Input label="Acknowledge within (minutes)" type="number" min={5} value={s.ackMinutes} onChange={(e) => set({ ackMinutes: Math.max(5, Number(e.target.value) || 0) })} />
            <T k="whatsAppOnRequest" label="WhatsApp the supplier on every new request" />
            <T k="callOnEscalation" label="Missed-call alert to the supplier on escalation" />
            <T k="whatsAppAdmins" label="WhatsApp MP4 admins on escalation" />
          </div>
        </Card>
        <Card title="Chat and complaints">
          <div className="space-y-3">
            <T k="chatEmail" label="Email new chat messages" hint="At most once every 10 minutes per person and conversation." />
            <T k="chatWhatsApp" label="WhatsApp new chat messages" />
            <Textarea label="Complaint categories: technical issues to MP4 (one per line)" rows={6} value={tech} onChange={(e) => { setSaved(false); setTech(e.target.value) }} />
            <Textarea label="Request to supplier categories: booking problems (one per line)" rows={5} value={cats} onChange={(e) => { setSaved(false); setCats(e.target.value) }} />
          </div>
        </Card>
      </div>
      <Card title="Penalty program" action={<Button type="button" size="sm" variant="outline" onClick={() => set({ rules: [...s.rules, { key: `rule${Date.now()}`, name: 'New rule', count: 5, withinDays: 30, kind: 'Warning' }] })}><Plus className="size-4" /> Rule</Button>}>
        <div className="mb-3"><T k="penaltiesEnabled" label="Apply penalties automatically" hint="Runs every hour. Counts breaches (not excused) per supplier in the window; each rule applies once per window. Admin can cancel any penalty." /></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Rule</th><th>Breaches</th><th>Within (days)</th><th>Penalty</th><th>Points</th><th>Fine (INR)</th><th>For (days)</th><th /></tr></thead>
            <tbody>{s.rules.map((r, i) => (
              <tr key={r.key}>
                <td><input className="input" value={r.name} onChange={(e) => setRule(i, { name: e.target.value })} /></td>
                <td><input className="input w-20" type="number" min={1} value={r.count} onChange={(e) => setRule(i, { count: Math.max(1, Number(e.target.value) || 1) })} /></td>
                <td><input className="input w-20" type="number" min={1} value={r.withinDays} onChange={(e) => setRule(i, { withinDays: Math.max(1, Number(e.target.value) || 1) })} /></td>
                <td><select className="input" value={r.kind} onChange={(e) => setRule(i, { kind: e.target.value as PenaltyKind })}>{Object.entries(PENALTY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                <td><input className="input w-20" type="number" disabled={r.kind !== 'ScoreDeduction'} value={r.points ?? ''} onChange={(e) => setRule(i, { points: num(e.target.value) })} /></td>
                <td><input className="input w-24" type="number" disabled={r.kind !== 'Fine'} value={r.amount ?? ''} onChange={(e) => setRule(i, { amount: num(e.target.value) })} /></td>
                <td><input className="input w-20" type="number" disabled={r.kind !== 'ScoreDeduction' && r.kind !== 'Suspension'} value={r.days ?? ''} onChange={(e) => setRule(i, { days: num(e.target.value) })} /></td>
                <td><button type="button" className="text-muted hover:text-red-600" onClick={() => set({ rules: s.rules.filter((_, j) => j !== i) })} aria-label="Remove rule"><Trash2 className="size-4" /></button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">Fines are added to the supplier's monthly platform-fee bill. Amounts are placeholders until you set real ones.</p>
      </Card>
      <Notice tone="amber">WhatsApp alerts go through MSG91 (or NEXA on Settings → WhatsApp) and missed calls through MSG91 once its keys are set on the server (see DEPLOY.md). Until then they are only logged.</Notice>
      <ErrorNote error={save.error} />
      <div className="flex items-center gap-3"><Button type="submit" loading={save.isPending}>Save</Button>{saved && <span className="text-sm text-green-700">Saved.</span>}</div>
    </form>
  )
}

interface ChangeSettings { enabled: boolean; respondHours: number; agentSms: boolean; agentWhatsApp: boolean; customerSms: boolean; customerWhatsApp: boolean; customerEmail: boolean; alertOnCancel: boolean }

/** Changes after booking (schedule, terminal, cancellation...): every one sent, the answers, and the alert settings. */
function Changes() {
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['admin', 'booking-changes', status], queryFn: () => api.get<BookingChange[]>(`/admin/booking-changes${status ? `?status=${status}` : ''}`) })
  const sq = useQuery({ queryKey: ['admin', 'change-settings'], queryFn: () => api.get<ChangeSettings>('/admin/booking-changes/settings') })
  const [s, setS] = useState<ChangeSettings | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (sq.data) setS(sq.data) }, [sq.data])
  const save = useMutation({ mutationFn: (v: ChangeSettings) => api.put<ChangeSettings>('/admin/booking-changes/settings', v), onSuccess: (r) => { setS(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'change-settings'] }) } })
  const T = ({ k, label }: { k: keyof ChangeSettings; label: string }) => s && (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={s[k] as boolean} onChange={(e) => { setSaved(false); setS({ ...s, [k]: e.target.checked }) }} />{label}</label>
  )
  return (
    <div className="space-y-6">
      {s && (
        <Card title="Alerts for changes after booking">
          <form className="grid gap-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save.mutate(s) }}>
            <div className="space-y-2"><T k="enabled" label="Sellers can send changes" /><T k="alertOnCancel" label="Tell customers when a supplier cancels" />
              <Input label="Buyer answers within (hours)" type="number" min={1} max={240} value={s.respondHours} onChange={(e) => { setSaved(false); setS({ ...s, respondHours: Number(e.target.value) || 1 }) }} /></div>
            <div className="space-y-2"><p className="label">Agencies (always in-app and email)</p><T k="agentWhatsApp" label="WhatsApp" /></div>
            <div className="space-y-2"><p className="label">End customers</p><T k="customerWhatsApp" label="WhatsApp" /><T k="customerEmail" label="Email (portal orders)" />
              <div className="flex items-center gap-3 pt-2"><Button type="submit" size="sm" loading={save.isPending}>Save</Button>{saved && <span className="text-sm text-green-700">Saved.</span>}</div></div>
            <ErrorNote error={save.error} />
          </form>
        </Card>
      )}
      <div>
        <div className="mb-3"><Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-56"><option value="">All changes</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
        {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No changes sent yet" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Sent</th><th>Booking</th><th>Change</th><th>Seller → buyer</th><th>Answer</th></tr></thead>
              <tbody>{q.data.map((c) => (
                <tr key={c.id}>
                  <td className="text-xs whitespace-nowrap">{date(c.createdAt, true)}</td>
                  <td><span className="font-mono text-xs font-semibold">{c.bookingReference}</span><span className="block max-w-56 truncate text-xs text-muted">{c.title}</span></td>
                  <td><b>{CHANGE_LABEL[c.kind]}</b>{(c.oldValue || c.newValue) && <span className="block text-xs">{c.oldValue ?? '—'} → {c.newValue ?? '—'}</span>}{c.customerNotified && <span className="block text-xs text-muted">customer informed</span>}</td>
                  <td className="text-sm">{c.seller} → {c.buyer}</td>
                  <td><Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}{c.choice ? `: ${c.choice.toLowerCase()}` : ''}</Badge>{c.respondedAt && <span className="block text-xs text-muted">{date(c.respondedAt, true)}</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
