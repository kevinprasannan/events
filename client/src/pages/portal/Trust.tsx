import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDashed, FileText, ShieldCheck, Trash2, Upload, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { TrustBadgeRow, type TrustBadges } from '../../components/TrustBadges'
import { BREACH_LABEL, PENALTY_LABEL, penaltyWhat, type Breach, type Penalty } from '../admin/AdminEscalation'
import { MySla } from '../../components/Sla'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, Textarea, cx } from '../../components/ui'

export interface TrustCheck { key: string; name: string; status: string; blocking: boolean; detail: string }
export interface RefundDue { bookingId: number; reference: string; title: string; buyer: string; amount: number; currency: string; cancelledAt: string; dueAt: string; overdue: boolean; refundedAt?: string | null; refundReference?: string | null; disputedAt?: string | null; disputeNote?: string | null }
export interface TrustCard {
  enabled: boolean; status: string; legalName?: string | null; registrationType?: string | null; registrationNumber?: string | null; memberships?: string | null; adminNote?: string | null
  submittedAt?: string | null; reviewedAt?: string | null; turnaroundHours: number; ticketHours: number; refundDays: number; maxTurnaroundHours: number
  trustScore: number; checks: TrustCheck[]; badges: TrustBadges; documents: { id: number; docType: string; fileName: string; uploadedAt: string }[]; requiredDocuments: string[]
  held: { id: number; title: string; contentScore: number; reason?: string | null }[]; refunds: RefundDue[]; ratings: { stars: number; comment?: string | null; buyer: string; title: string; createdAt: string }[]; holdReason?: string | null
}

const STATE: Record<string, { tone: 'green' | 'amber' | 'red' | 'gray'; Icon: typeof CheckCircle2 }> = {
  Pass: { tone: 'green', Icon: CheckCircle2 }, Fail: { tone: 'red', Icon: XCircle }, 'In review': { tone: 'amber', Icon: CircleDashed },
  'Not submitted': { tone: 'gray', Icon: CircleDashed }, 'Not enough data': { tone: 'gray', Icon: CircleDashed },
}

/** The five checks as a list (also used by admin). */
export function CheckList({ checks }: { checks: TrustCheck[] }) {
  return (
    <ul className="divide-y divide-line/70">
      {checks.map((c) => {
        const st = STATE[c.status] ?? STATE['Not enough data']
        return (
          <li key={c.key} className="flex items-start gap-3 py-3">
            <st.Icon className={cx('mt-0.5 size-5 shrink-0', st.tone === 'green' ? 'text-emerald-600' : st.tone === 'red' ? 'text-red-600' : st.tone === 'amber' ? 'text-amber-600' : 'text-gray-400')} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">{c.name} <Badge tone={st.tone}>{c.status}</Badge>{c.blocking && <Badge tone="red">Keeps you off the network</Badge>}</p>
              <p className="text-sm text-muted">{c.detail}</p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default function Trust() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['trust'], queryFn: () => api.get<TrustCard>('/trust') })
  const [refund, setRefund] = useState<RefundDue | null>(null)
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const d = q.data
  const refresh = () => void qc.invalidateQueries({ queryKey: ['trust'] })
  return (
    <>
      <PageHeader title="Trust & verification" subtitle="What buyers see about you, and what keeps your listings on the open network." />
      {d.holdReason && d.enabled && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> <span>Your listings are <b>not on the open network</b> right now: {d.holdReason}. Agents you have a handshake with still see them.</span>
        </div>
      )}
      {!d.enabled && <div className="mb-4"><Notice>The trust gate is not switched on yet. Your score and badges are shown to buyers, but nothing is held back.</Notice></div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4" /> Your trust</span>}>
          <p className="text-4xl font-bold text-brand">{d.trustScore}<span className="text-base font-normal text-muted">/100</span></p>
          <TrustBadgeRow trust={d.badges} className="mt-2" />
          <p className="mt-3 text-xs text-muted">Score from: company verified (20), listing completeness (20), service level (30), refunds on time (15), buyer ratings (15).</p>
        </Card>
        <Card title="The checks"><CheckList checks={d.checks} /></Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <VerificationCard d={d} onChange={refresh} />
        <PromisesCard d={d} onChange={refresh} />
      </div>

      {d.held.length > 0 && (
        <Card title="Listings not on the open network" className="mt-6">
          <div className="-m-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Listing</th><th className="text-right">Complete</th><th>Why</th><th /></tr></thead>
              <tbody>{d.held.map((h) => (
                <tr key={h.id}><td className="font-semibold">{h.title}</td><td className="text-right tabular-nums">{h.contentScore}%</td><td className="text-xs text-muted">{h.reason ?? 'Below the completeness level'}</td>
                  <td className="text-right"><Link to={`/app/inventory/${h.id}`} className="text-sm font-semibold text-brand underline">Complete it</Link></td></tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}

      <PenaltiesCard />

      <Card title="Refunds for cancelled bookings" className="mt-6">
        <p className="mb-3 text-xs text-muted">When a booking the buyer paid you directly is cancelled, refund within your promised {plural(d.refundDays, 'day')} and mark it here. The platform does not hold the money.</p>
        {!d.refunds.length ? <p className="text-sm text-muted">No refunds due.</p> : (
          <div className="-mx-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Booking</th><th>Buyer</th><th className="text-right">Amount</th><th>Due</th><th>Status</th><th /></tr></thead>
              <tbody>{d.refunds.map((r) => (
                <tr key={r.bookingId} className={r.overdue ? 'bg-red-50/60' : undefined}>
                  <td><span className="font-mono text-xs font-semibold">{r.reference}</span><span className="block max-w-56 truncate text-xs">{r.title}</span></td>
                  <td className="text-sm">{r.buyer}</td>
                  <td className="text-right tabular-nums">{money(r.amount, r.currency)}</td>
                  <td className="text-xs whitespace-nowrap">{date(r.dueAt)}</td>
                  <td>{r.refundedAt ? <Badge tone="green">Refunded {date(r.refundedAt)}</Badge> : r.overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone="amber">Due</Badge>}
                    {r.disputedAt && <span className="block text-xs text-red-700">Dispute: {r.disputeNote}</span>}</td>
                  <td className="text-right">{!r.refundedAt && <Button size="sm" variant="success" onClick={() => setRefund(r)}>Mark refunded</Button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <MySla />

      {d.ratings.length > 0 && (
        <Card title="What buyers say" className="mt-6">
          <ul className="space-y-2">{d.ratings.map((r, i) => (
            <li key={i} className="rounded-lg bg-paper p-3 text-sm"><b className="text-amber-600">{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</b> · {r.buyer} · <span className="text-muted">{r.title} · {date(r.createdAt)}</span>{r.comment && <p className="mt-1">{r.comment}</p>}</li>
          ))}</ul>
        </Card>
      )}
      {refund && <RefundModal r={refund} onClose={() => { setRefund(null); refresh() }} />}
    </>
  )
}

function VerificationCard({ d, onChange }: { d: TrustCard; onChange: () => void }) {
  const [f, setF] = useState({ legalName: '', registrationType: '', registrationNumber: '', memberships: '' })
  const [docType, setDocType] = useState('')
  useEffect(() => { setF({ legalName: d.legalName ?? '', registrationType: d.registrationType ?? '', registrationNumber: d.registrationNumber ?? '', memberships: d.memberships ?? '' }) }, [d])
  useEffect(() => { if (!docType) setDocType(d.requiredDocuments.find((r) => !d.documents.some((x) => x.docType === r)) ?? d.requiredDocuments[0] ?? 'Other') }, [d, docType])
  const save = useMutation({ mutationFn: () => api.put('/trust/profile', { ...f, turnaroundHours: d.turnaroundHours, ticketHours: d.ticketHours, refundDays: d.refundDays }), onSuccess: onChange })
  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('docType', docType); fd.append('file', file); return api.post('/trust/documents', fd) },
    onSuccess: onChange,
  })
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/trust/documents/${id}`), onSuccess: onChange })
  const submit = useMutation({ mutationFn: async () => { await api.put('/trust/profile', { ...f, turnaroundHours: d.turnaroundHours, ticketHours: d.ticketHours, refundDays: d.refundDays }); return api.post('/trust/submit') }, onSuccess: onChange })
  const locked = d.status === 'Pending'
  const missing = d.requiredDocuments.filter((r) => !d.documents.some((x) => x.docType === r))
  return (
    <Card title="Background: company verification">
      <div className="mb-3 flex items-center gap-2 text-sm">Status: <Badge tone={d.status === 'Verified' ? 'green' : d.status === 'Pending' ? 'amber' : d.status === 'Rejected' ? 'red' : 'gray'}>{d.status === 'NotSubmitted' ? 'Not submitted' : d.status === 'Pending' ? 'In review' : d.status}</Badge>
        {d.status === 'Rejected' && d.adminNote && <span className="text-red-700">{d.adminNote}</span>}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Company legal name" value={f.legalName} disabled={locked} onChange={(e) => setF({ ...f, legalName: e.target.value })} />
        <Input label="Registration type" value={f.registrationType} disabled={locked} placeholder="GST / PAN / Trade licence / TRN / EIN" onChange={(e) => setF({ ...f, registrationType: e.target.value })} />
        <Input label="Registration number" value={f.registrationNumber} disabled={locked} onChange={(e) => setF({ ...f, registrationNumber: e.target.value })} />
        <Input label="Memberships (optional)" value={f.memberships} disabled={locked} placeholder="IATA, TAAI, ADTOI…" onChange={(e) => setF({ ...f, memberships: e.target.value })} />
      </div>
      <div className="mt-4">
        <p className="label">Documents {d.requiredDocuments.length > 0 && <span className="font-normal normal-case text-muted">(needed: {d.requiredDocuments.join(', ')})</span>}</p>
        <ul className="space-y-1 text-sm">
          {d.documents.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2 rounded-md bg-paper px-2 py-1">
              <a href={`/api/trust/documents/${x.id}/file`} onClick={(e) => { e.preventDefault(); void openPrivate(`/trust/documents/${x.id}/file`) }} className="flex items-center gap-1 text-brand underline"><FileText className="size-3.5" />{x.docType}</a>
              <span className="truncate text-xs text-muted">{x.fileName}</span>
              {!locked && <button type="button" className="text-muted hover:text-red-600" onClick={() => remove.mutate(x.id)} aria-label="Remove"><Trash2 className="size-3.5" /></button>}
            </li>
          ))}
        </ul>
        {!locked && d.status !== 'Verified' && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <select className="input w-auto py-1.5 text-sm" value={docType} onChange={(e) => setDocType(e.target.value)} aria-label="Document type">
              {[...d.requiredDocuments, 'IATA certificate', 'Other'].map((t) => <option key={t}>{t}</option>)}
            </select>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold"><Upload className="size-4" /> Upload PDF / JPG / PNG
              <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = '' }} /></label>
          </div>
        )}
      </div>
      <ErrorNote error={save.error || upload.error || remove.error || submit.error} />
      {d.status !== 'Verified' && !locked && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
          <Button variant="accent" loading={submit.isPending} disabled={missing.length > 0} onClick={() => submit.mutate()}>Send for verification</Button>
          {missing.length > 0 && <span className="self-center text-xs text-muted">Upload {missing.join(', ')} first.</span>}
        </div>
      )}
      {locked && <p className="mt-3 text-sm text-amber-700">Sent on {d.submittedAt ? date(d.submittedAt) : ''}. Our team will check the documents.</p>}
      {d.status === 'Verified' && <p className="mt-3 text-sm text-emerald-700">Verified{d.reviewedAt ? ` on ${date(d.reviewedAt)}` : ''}. Changing the company name or registration needs a new check.</p>}
    </Card>
  )
}

/** Opens a private file with the login token (the API checks the owner). */
async function openPrivate(url: string) {
  const token = localStorage.getItem('m4t.token')
  const res = await fetch(`/api${url}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (!res.ok) return
  const blob = await res.blob()
  window.open(URL.createObjectURL(blob), '_blank', 'noopener')
}
export { openPrivate }

function PromisesCard({ d, onChange }: { d: TrustCard; onChange: () => void }) {
  const [f, setF] = useState({ t: '', k: '', r: '' })
  const [saved, setSaved] = useState(false)
  useEffect(() => { setF({ t: String(d.turnaroundHours), k: String(d.ticketHours), r: String(d.refundDays) }) }, [d])
  const save = useMutation({
    mutationFn: () => api.put('/trust/profile', { legalName: d.legalName, registrationType: d.registrationType, registrationNumber: d.registrationNumber, memberships: d.memberships, turnaroundHours: Number(f.t), ticketHours: Number(f.k), refundDays: Number(f.r) }),
    onSuccess: () => { setSaved(true); onChange() },
  })
  return (
    <Card title="Agility, SLA and refunds: what you promise">
      <p className="mb-3 text-xs text-muted">Buyers see these. The platform measures what really happens; requests not answered in time expire.</p>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate() }}>
        <Input label="Answer booking requests within (hours)" type="number" min={1} max={d.maxTurnaroundHours} value={f.t} onChange={(e) => setF({ ...f, t: e.target.value })} hint={`At most ${d.maxTurnaroundHours} h. A reminder goes out halfway; then the request expires.`} />
        <Input label="Issue the ticket / voucher within (hours after confirming)" type="number" min={1} value={f.k} onChange={(e) => setF({ ...f, k: e.target.value })} />
        <Input label="Refund cancelled bookings within (days)" type="number" min={1} max={90} value={f.r} onChange={(e) => setF({ ...f, r: e.target.value })} hint="Time-bound refunds are your policy; the platform doesn't hold the money." />
        <ErrorNote error={save.error} />
        {saved && <Notice tone="green">Saved.</Notice>}
        <Button type="submit" loading={save.isPending}>Save promises</Button>
      </form>
    </Card>
  )
}

function RefundModal({ r, onClose }: { r: RefundDue; onClose: () => void }) {
  const [ref, setRef] = useState('')
  const m = useMutation({ mutationFn: () => api.post(`/bookings/${r.bookingId}/refunded`, { reference: ref || null }), onSuccess: onClose })
  return (
    <Modal open onClose={onClose} title={`Refund ${r.reference}`} size="sm">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm">{r.buyer} · <b>{money(r.amount, r.currency)}</b></p>
        <Textarea label="Refund reference (UTR / transaction no.)" rows={2} value={ref} onChange={(e) => setRef(e.target.value)} />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" variant="success" loading={m.isPending}>Mark refunded</Button>
      </form>
    </Modal>
  )
}

/** The supplier's own service-level breaches (last 90 days) and penalties. */
function PenaltiesCard() {
  const q = useQuery({ queryKey: ['trust', 'penalties'], queryFn: () => api.get<{ breaches: Breach[]; penalties: Penalty[] }>('/trust/penalties') })
  if (!q.data || (!q.data.breaches.length && !q.data.penalties.length)) return null
  const active = q.data.penalties.filter((p) => p.status === 'Active')
  return (
    <Card title="Service breaches and penalties" className="mt-6">
      <p className="mb-3 text-xs text-muted">Acknowledge every request in Sales quickly, issue tickets and refunds on time. Repeated breaches lead to warnings, trust-score deductions, fines or a network suspension. Write to support if you think one is wrong.</p>
      {active.length > 0 && <div className="mb-3 space-y-1">{active.map((p) => <p key={p.id} className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800"><b>{PENALTY_LABEL[p.kind]}:</b> {penaltyWhat(p)}. {p.reason}</p>)}</div>}
      {q.data.breaches.length > 0 && (
        <div className="-mx-5 overflow-x-auto">
          <table className="table">
            <thead><tr><th>When</th><th>Breach</th><th>Detail</th></tr></thead>
            <tbody>{q.data.breaches.map((b) => (
              <tr key={b.id} className={b.excused ? 'opacity-50' : undefined}><td className="text-xs whitespace-nowrap">{date(b.createdAt, true)}</td>
                <td><Badge tone={b.excused ? 'gray' : 'red'}>{BREACH_LABEL[b.kind] ?? b.kind}</Badge></td><td className="text-sm">{b.detail}{b.excused && ' (excused)'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
