import { PhoneInput } from './PhoneInput'
import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PencilLine, Undo2, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { date } from '../lib/format'
import { Badge, Button, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea } from './ui'
import { brandName } from '../lib/brand'

/**
 * Booking data management (23 Nov 2026: "Data management from admin login.. if anything wrong customer can request to correct it.. but only
 * request"; chose bookings, approve applies). Prices and payments are never edited here.
 * 24 Nov 2026 ("booking correction need supplier or seller only"): the buyer's request goes to the booking's supplier, who approves (value can be
 * adjusted) or rejects; the supplier corrects its own booking directly (not the travel date); MP4 admin only watches (view only, owner 24 Nov 2026).
 */
export interface CorrectableField { field: string; label: string; value?: string | null; kind: 'text' | 'tel' | 'email' | 'date' | 'textarea' | 'number' | 'gender' }
export interface Correction {
  id: number; bookingId: number; bookingReference: string; bookingTitle: string; requestedBy: string; requestedById: number; field: string; label: string
  currentValue?: string | null; newValue?: string | null; reason: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn'; appliedValue?: string | null
  adminName?: string | null; adminNote?: string | null; createdAt: string; decidedAt?: string | null; liveValue?: string | null
}
export interface BookingData {
  bookingId: number; reference: string; title: string; buyer: string; seller: string; fields: CorrectableField[]; corrections: Correction[]
  role?: 'buyer' | 'seller' | 'own' | 'admin'; canRequest?: boolean; canEdit?: boolean; editableFields?: string[] | null
}
const TONE = { Pending: 'amber', Approved: 'green', Rejected: 'red', Withdrawn: 'gray' } as const
const show = (v?: string | null) => (v == null || v === '' ? '—' : v)

function ValueInput({ f, value, onChange, label }: { f: CorrectableField; value: string; onChange: (v: string) => void; label?: string }) {
  const l = label ?? f.label
  if (f.kind === 'textarea') return <Textarea label={l} rows={2} value={value} onChange={(e) => onChange(e.target.value)} />
  if (f.kind === 'tel') return <PhoneInput label={l} value={value} onChange={onChange} />
  if (f.kind === 'gender') return <Select label={l} value={value} onChange={(e) => onChange(e.target.value)}><option value="">—</option><option>Male</option><option>Female</option><option>Other</option></Select>
  return <Input label={l} type={f.kind === 'number' ? 'number' : f.kind} value={value} onChange={(e) => onChange(e.target.value)} />
}

/**
 * On the booking. Buyer: "Request a correction" (sent to the supplier) and the requests sent. Supplier: the buyer's requests to approve / reject,
 * and "Correct booking details". In-house booking: "Correct booking details".
 */
export function CorrectionRequestBox({ bookingId }: { bookingId: number }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['booking-corrections', bookingId], queryFn: () => api.get<BookingData>(`/bookings/${bookingId}/corrections`) })
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const withdraw = useMutation({ mutationFn: (id: number) => api.post(`/booking-corrections/${id}/withdraw`), onSuccess: () => qc.invalidateQueries({ queryKey: ['booking-corrections', bookingId] }) })
  if (!q.data) return null
  const d = q.data
  const seller = d.role === 'seller'
  const waiting = d.corrections.filter((c) => c.status === 'Pending')
  return (
    <div className="rounded-lg border border-line p-4" data-corrections data-role={d.role}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {d.canRequest ? (
          <div><p className="label">Something wrong in this booking?</p><p className="text-xs text-muted">Name spelling, passport no., event date, ticket no. or contact: send a correction request to {d.seller}. The supplier approves or rejects it; nothing changes until then.</p></div>
        ) : (
          <div><p className="label">Booking details</p><p className="text-xs text-muted">{seller ? `Correct names, passport no., PNR, ticket details or contact. ${d.buyer} is told what changed. A new event date is a booking change ("Send a change").` : 'Correct names, passport no., dates, PNR or contact on your own booking.'}</p></div>
        )}
        {d.canRequest && <Button size="sm" variant="outline" onClick={() => setOpen(true)}><PencilLine className="size-3.5" /> Request a correction</Button>}
        {d.canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><PencilLine className="size-3.5" /> Correct booking details</Button>}
      </div>
      {seller && waiting.length > 0 && <div className="mt-3 space-y-2">{waiting.map((c) => <DecideRow key={c.id} c={c} url={`/booking-corrections/${c.id}/decide`} who="supplier" />)}</div>}
      {d.corrections.filter((c) => !seller || c.status !== 'Pending').length > 0 && (
        <ul className="mt-3 divide-y divide-line/70 text-sm">
          {d.corrections.filter((c) => !seller || c.status !== 'Pending').map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
              <Badge tone={TONE[c.status]}>{c.status === 'Pending' ? `Waiting for ${d.seller}` : c.status}</Badge>
              <span><b>{c.label}</b>: {show(c.currentValue)} → <b>{show(c.status === 'Approved' ? c.appliedValue : c.newValue)}</b></span>
              <span className="text-xs text-muted">by {c.requestedBy} · {date(c.createdAt, true)}{c.adminNote ? ` · ${c.adminName ?? 'Supplier'}: ${c.adminNote}` : ''}</span>
              {c.status === 'Pending' && d.canRequest && <button type="button" className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-red-600" onClick={() => withdraw.mutate(c.id)}><Undo2 className="size-3.5" /> Withdraw</button>}
            </li>
          ))}
        </ul>
      )}
      {open && <RequestModal data={d} onClose={() => setOpen(false)} />}
      {editing && <EditBookingData data={d} onClose={() => setEditing(false)} />}
    </div>
  )
}

/** The supplier (or an in-house booking's owner) corrects the booking directly, with a reason the buyer sees. */
function EditBookingData({ data, onClose }: { data: BookingData; onClose: () => void }) {
  const qc = useQueryClient()
  const fields = data.fields.filter((f) => !data.editableFields || data.editableFields.includes(f.field))
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.field, f.value ?? ''])))
  const [reason, setReason] = useState('')
  const changed = fields.filter((f) => (vals[f.field] ?? '') !== (f.value ?? ''))
  const save = useMutation({
    mutationFn: () => api.put<BookingData>(`/bookings/${data.bookingId}/data`, { changes: changed.map((f) => ({ field: f.field, value: vals[f.field] })), reason }),
    onSuccess: (d) => { qc.setQueryData(['booking-corrections', data.bookingId], d); void qc.invalidateQueries({ queryKey: ['bookings'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`Correct booking ${data.reference}`} size="lg">
      <div className="space-y-4" data-supplier-booking-data>
        <p className="text-sm text-muted">{data.title}{data.role === 'seller' ? <> · buyer <b>{data.buyer}</b> is told what changed</> : null}. Prices and payments can't be changed here; every change is in the audit log.</p>
        <div className="grid gap-3 sm:grid-cols-2">{fields.map((f) => <ValueInput key={f.field} f={f} value={vals[f.field] ?? ''} onChange={(v) => setVals({ ...vals, [f.field]: v })} />)}</div>
        <Textarea label={`Why (${changed.length} change${changed.length === 1 ? '' : 's'})`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Name corrected as on the passport" />
        <ErrorNote error={save.error} />
        <Button disabled={!changed.length || reason.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>Save corrections</Button>
      </div>
    </Modal>
  )
}

function RequestModal({ data, onClose }: { data: BookingData; onClose: () => void }) {
  const qc = useQueryClient()
  const [field, setField] = useState(data.fields[0]?.field ?? '')
  const f = data.fields.find((x) => x.field === field)
  const [value, setValue] = useState(f?.value ?? '')
  const [reason, setReason] = useState('')
  useEffect(() => { setValue(data.fields.find((x) => x.field === field)?.value ?? '') }, [field, data.fields])
  const m = useMutation({
    mutationFn: () => api.post<Correction>(`/bookings/${data.bookingId}/corrections`, { field, value, reason }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['booking-corrections', data.bookingId] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`Request a correction · ${data.reference}`} size="md">
      <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }}>
        <Select label="What is wrong" value={field} onChange={(e) => setField(e.target.value)}>{data.fields.map((x) => <option key={x.field} value={x.field}>{x.label}</option>)}</Select>
        {f && <p className="text-sm">Now on the booking: <b>{show(f.value)}</b></p>}
        {f && <ValueInput f={f} value={value} onChange={setValue} label="Correct value" />}
        <Textarea label="Why" required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Name as on the passport is …" />
        <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">This only sends a request to {data.seller}. The supplier approves or rejects it; you are told either way.</p>
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Send correction request</Button>
      </form>
    </Modal>
  )
}

/** Admin: views a booking's details and its correction requests. Owner, 24 Nov 2026: "booking correction need supplier means seller only,
 * admin need only view": the supplier corrects; the edit form shows only when Platform:HandlesServiceIssues is on (canEdit). */
export function AdminBookingData({ bookingId, onClose }: { bookingId: number; onClose: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'booking-data', bookingId], queryFn: () => api.get<BookingData>(`/admin/booking-data/${bookingId}`) })
  const [vals, setVals] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  useEffect(() => { if (q.data) setVals(Object.fromEntries(q.data.fields.map((f) => [f.field, f.value ?? '']))) }, [q.data])
  const changed = q.data ? q.data.fields.filter((f) => (vals[f.field] ?? '') !== (f.value ?? '')) : []
  const save = useMutation({
    mutationFn: () => api.put<BookingData>(`/admin/booking-data/${bookingId}`, { changes: changed.map((f) => ({ field: f.field, value: vals[f.field] })), reason }),
    onSuccess: (d) => { qc.setQueryData(['admin', 'booking-data', bookingId], d); setReason(''); void qc.invalidateQueries({ queryKey: ['admin', 'corrections'] }) },
  })
  const canEdit = !!q.data?.canEdit
  return (
    <Modal open onClose={onClose} title={q.data ? `${canEdit ? 'Edit' : 'Booking'} ${q.data.reference}` : 'Booking'} size="lg">
      {!q.data ? <Spinner /> : !canEdit ? (
        <div className="space-y-4" data-admin-booking-view>
          <p className="text-sm text-muted">{q.data.title} · buyer <b>{q.data.buyer}</b> · seller <b>{q.data.seller}</b></p>
          <p className="rounded-lg bg-paper p-2.5 text-sm">View only. The supplier (<b>{q.data.seller}</b>) corrects booking details and decides the buyer's correction requests. {brandName()} only watches.</p>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            {q.data.fields.map((f) => <div key={f.field} className="border-b border-line-soft pb-1.5"><dt className="text-xs text-muted">{f.label}</dt><dd className="break-words font-medium">{show(f.value)}</dd></div>)}
          </dl>
          {q.data.corrections.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold">Correction requests</h3>
              <ul className="space-y-1.5 text-sm">
                {q.data.corrections.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2">
                    <Badge tone={TONE[c.status]}>{c.status === 'Pending' ? 'Waiting for the supplier' : c.status}</Badge>
                    <span><b>{c.label}</b>: {show(c.currentValue)} → <b>{show(c.status === 'Approved' ? c.appliedValue : c.newValue)}</b></span>
                    <span className="text-xs text-muted">by {c.requestedBy} · {date(c.decidedAt ?? c.createdAt, true)}{c.adminNote ? ` · ${c.adminNote}` : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4" data-admin-booking-data>
          <p className="text-sm text-muted">{q.data.title} · buyer <b>{q.data.buyer}</b> · seller <b>{q.data.seller}</b>. Prices and payments can't be changed. Every change is in the audit log and both agencies are told with your remark.</p>
          {q.data.corrections.filter((c) => c.status === 'Pending').map((c) => <p key={c.id} className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">Waiting: {c.requestedBy} asks {c.label} → "{show(c.newValue)}"</p>)}
          <div className="grid gap-3 sm:grid-cols-2">{q.data.fields.map((f) => <ValueInput key={f.field} f={f} value={vals[f.field] ?? ''} onChange={(v) => setVals({ ...vals, [f.field]: v })} />)}</div>
          <Textarea label={`Remark for both agencies (${changed.length} change${changed.length === 1 ? '' : 's'})`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <ErrorNote error={save.error} />
          {save.isSuccess && !changed.length && <p className="text-sm text-emerald-700">Saved.</p>}
          <Button disabled={!changed.length} loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
        </div>
      )}
    </Modal>
  )
}

function DecideRow({ c, onDone, url, who }: { c: Correction; onDone?: () => void; url?: string; who?: 'supplier' | 'admin' }) {
  const qc = useQueryClient()
  const [value, setValue] = useState(c.newValue ?? '')
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: (approve: boolean) => api.post<Correction>(url ?? `/admin/corrections/${c.id}/decide`, { approve, value: approve ? value : null, note }),
    onSuccess: () => { for (const k of [['admin', 'corrections'], ['admin', 'booking-data', c.bookingId], ['booking-corrections', c.bookingId], ['bookings']]) void qc.invalidateQueries({ queryKey: k }); onDone?.() },
  })
  void who
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm" data-decide>
      <p><b>{c.requestedBy}</b> asks to correct <b>{c.label}</b> on <span className="font-mono">{c.bookingReference}</span> · {date(c.createdAt, true)}</p>
      <p>Now: <b>{show(c.liveValue)}</b> → asked: <b>{show(c.newValue)}</b></p>
      <p className="text-muted">Why: {c.reason}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input label="Value to apply (you can adjust it)" value={value} onChange={(e) => setValue(e.target.value)} type={c.field === 'travelDate' ? 'date' : 'text'} />
        <Input label="Note to the agency (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <ErrorNote error={m.error} />
      <div className="flex gap-2">
        <Button size="sm" variant="success" loading={m.isPending} onClick={() => m.mutate(true)}><CheckCircle2 className="size-3.5" /> Approve and apply</Button>
        <Button size="sm" variant="outline" loading={m.isPending} onClick={() => m.mutate(false)}><XCircle className="size-3.5" /> Reject</Button>
      </div>
    </div>
  )
}

/** Admin → Booking corrections: every request (view only; the supplier decides), waiting first. */
export function AdminCorrections() {
  const [sp] = useSearchParams()
  const [tab, setTab] = useState<'Pending' | 'all'>('Pending')
  const q = useQuery({ queryKey: ['admin', 'corrections', tab], queryFn: () => api.get<Correction[]>(`/admin/corrections?status=${tab}`) })
  const [edit, setEdit] = useState<number | null>(null)
  const openId = Number(sp.get('open')) || null
  return (
    <>
      <PageHeader title="Booking corrections" subtitle={`Buyers ask their supplier to correct booking details (names, passport no., dates, PNR, contact); the supplier (seller) approves or rejects. ${brandName()} views only.`} />
      <Tabs value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ value: 'Pending', label: 'Waiting' }, { value: 'all', label: 'All' }]} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title={tab === 'Pending' ? 'No correction requests waiting' : 'No correction requests yet'} /> : (
        <div className="space-y-3">
          {q.data.map((c) => c.status === 'Pending'
            ? (
              <div key={c.id} className={`flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm ${openId === c.id ? 'ring-2 ring-brand' : ''}`} data-admin-correction>
                <Badge tone="amber">Waiting for the supplier</Badge>
                <span className="font-mono text-xs">{c.bookingReference}</span>
                <span><b>{c.label}</b>: {show(c.liveValue)} → <b>{show(c.newValue)}</b></span>
                <span className="text-xs text-muted">by {c.requestedBy} · {date(c.createdAt, true)} · {c.reason}</span>
                <button type="button" className="ml-auto text-xs font-semibold text-muted underline" onClick={() => setEdit(c.bookingId)}>View booking</button>
              </div>
            )
            : (
              <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-3 text-sm">
                <Badge tone={TONE[c.status]}>{c.status}</Badge>
                <span className="font-mono text-xs">{c.bookingReference}</span>
                <span><b>{c.label}</b>: {show(c.currentValue)} → <b>{show(c.status === 'Approved' ? c.appliedValue : c.newValue)}</b></span>
                <span className="text-xs text-muted">by {c.requestedBy} · {c.adminName ? `${c.adminName} · ` : ''}{date(c.decidedAt ?? c.createdAt, true)}{c.adminNote ? ` · ${c.adminNote}` : ''}</span>
              </div>
            ))}
        </div>
      )}
      {edit && <AdminBookingData bookingId={edit} onClose={() => setEdit(null)} />}
    </>
  )
}
