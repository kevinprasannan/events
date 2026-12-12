import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing, CalendarClock } from 'lucide-react'
import { api } from '../lib/api'
import { date } from '../lib/format'
import type { Booking } from '../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Select, Textarea, cx } from './ui'

// ---------------- Types (match Infrastructure/BookingChanges.cs) ----------------
export type ChangeKind = 'Schedule' | 'Terminal' | 'FlightNumber' | 'Date' | 'Cancellation' | 'Hotel' | 'Other'
export interface BookingChange {
  id: number; bookingId: number; bookingReference: string; title: string; kind: ChangeKind; oldValue?: string | null; newValue?: string | null; note?: string | null
  actionRequired: boolean; status: 'Pending' | 'Accepted' | 'Rejected' | 'NoAnswer' | 'Info'; respondBy?: string | null; choice?: string | null; responseNote?: string | null
  respondedAt?: string | null; postedBy: string; createdAt: string; fromSupplier: boolean; canRespond: boolean; customerNotified: boolean; buyer?: string | null; seller?: string | null; travelDate?: string | null
}
export const CHANGE_LABEL: Record<ChangeKind, string> = {
  Schedule: 'Schedule change', Terminal: 'Terminal change', FlightNumber: 'Flight number change', Date: 'Date change', Cancellation: 'Cancelled by airline / supplier', Hotel: 'Hotel change', Other: 'Other change',
}
const OLD_NEW: Record<ChangeKind, [string, string]> = {
  Schedule: ['Old time', 'New time (e.g. dep 06:40 / arr 09:05)'], Terminal: ['Old terminal', 'New terminal'], FlightNumber: ['Old flight no.', 'New flight no.'],
  Date: ['Old date', 'New date'], Cancellation: ['What was cancelled', 'Alternative offered (optional)'], Hotel: ['Old hotel / room', 'New hotel / room'], Other: ['Before', 'After'],
}
export const STATUS_TONE: Record<string, 'amber' | 'green' | 'red' | 'gray' | 'blue'> = { Pending: 'amber', Accepted: 'green', Rejected: 'red', NoAnswer: 'red', Info: 'blue' }
export const STATUS_LABEL: Record<string, string> = { Pending: 'Waiting for answer', Accepted: 'Accepted', Rejected: 'Rejected', NoAnswer: 'No answer', Info: 'For information' }

/** One change, with Accept / Reject for the buyer. */
export function ChangeCard({ c, onDone, showBooking }: { c: BookingChange; onDone?: () => void; showBooking?: boolean }) {
  const qc = useQueryClient()
  const [rejecting, setRejecting] = useState(false)
  const [choice, setChoice] = useState('Refund')
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: (accept: boolean) => api.post(`/booking-changes/${c.id}/respond`, { accept, choice: accept ? null : choice, note: note || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['booking-changes'] }); onDone?.() },
  })
  return (
    <div className={cx('rounded-lg border p-3 text-sm', c.kind === 'Cancellation' ? 'border-red-200 bg-red-50/50' : c.status === 'Pending' || c.status === 'NoAnswer' ? 'border-amber-300 bg-amber-50/50' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold"><CalendarClock className="size-4 text-brand" />{CHANGE_LABEL[c.kind]}{showBooking && <span className="font-mono text-xs font-normal text-muted">{c.bookingReference}</span>}</p>
        <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}{c.choice ? `: ${c.choice.toLowerCase()}` : ''}</Badge>
      </div>
      {showBooking && <p className="text-xs text-muted">{c.title}{c.travelDate ? ` · ${date(c.travelDate)}` : ''}</p>}
      {(c.oldValue || c.newValue) && <p className="mt-1"><span className="text-muted line-through">{c.oldValue ?? '—'}</span> → <b>{c.newValue ?? '—'}</b></p>}
      {c.note && <p className="mt-1 whitespace-pre-line">{c.note}</p>}
      <p className="mt-1 text-xs text-muted">From {c.postedBy} · {date(c.createdAt, true)}{c.customerNotified ? ' · customer informed' : ''}{c.respondBy && c.status === 'Pending' ? ` · answer by ${date(c.respondBy, true)}` : ''}</p>
      {c.responseNote && <p className="mt-1 text-xs">Answer: {c.responseNote}</p>}
      {c.canRespond && c.actionRequired && (
        rejecting ? (
          <div className="mt-2 space-y-2">
            <div className="flex gap-2">{['Refund', 'Alternative'].map((x) => <button key={x} type="button" onClick={() => setChoice(x)} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', choice === x ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{x === 'Refund' ? 'I want a refund' : 'Offer an alternative'}</button>)}</div>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the supplier (optional)" />
            <div className="flex gap-2"><Button size="sm" variant="danger" loading={m.isPending} onClick={() => m.mutate(false)}>Send rejection</Button><Button size="sm" variant="outline" onClick={() => setRejecting(false)}>Back</Button></div>
          </div>
        ) : (
          <div className="mt-2 flex gap-2"><Button size="sm" variant="success" loading={m.isPending} onClick={() => m.mutate(true)}>Accept</Button><Button size="sm" variant="outline" onClick={() => setRejecting(true)}>Reject</Button></div>
        )
      )}
      <ErrorNote error={m.error} />
    </div>
  )
}

/** Booking detail: the changes on this booking; the seller can send a new one. */
export function ChangesBox({ b }: { b: Booking }) {
  const q = useQuery({ queryKey: ['booking-changes', b.id], queryFn: () => api.get<BookingChange[]>(`/bookings/${b.id}/changes`) })
  const [posting, setPosting] = useState(false)
  const live = b.status === 'Confirmed' || b.status === 'Pending'
  if (b.source !== 'Network' || (!q.data?.length && !(b.isSeller && live))) return null
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between"><h4 className="label mb-0">Changes after booking</h4>
        {b.isSeller && live && <Button size="sm" variant="outline" onClick={() => setPosting(true)}><BellRing className="size-4" /> Send a change</Button>}</div>
      {q.data?.map((c) => <ChangeCard key={c.id} c={c} onDone={() => void q.refetch()} />)}
      {!q.data?.length && <p className="text-xs text-muted">Schedule, terminal or flight changes, or a cancellation by the airline: send it here. The buyer, every agency down a resale chain and the customers are alerted.</p>}
      {posting && <ChangeModal title={`Send a change on ${b.reference}`} path={`/bookings/${b.id}/changes`} onClose={() => setPosting(false)} onDone={() => { setPosting(false); void q.refetch() }} />}
    </div>
  )
}

/** The form for a change (one booking, or every booking on a listing). */
export function ChangeModal({ title, path, onClose, onDone, listing }: { title: string; path: string; onClose: () => void; onDone: (msg: string) => void; listing?: boolean }) {
  const [f, setF] = useState({ kind: 'Schedule' as ChangeKind, oldValue: '', newValue: '', note: '', actionRequired: true, travelDate: '' })
  const m = useMutation({
    mutationFn: () => api.post<{ message: string }>(path, { ...f, oldValue: f.oldValue || null, newValue: f.newValue || null, note: f.note || null, travelDate: listing && f.travelDate ? f.travelDate : null }),
    onSuccess: (r) => onDone(r.message),
  })
  const [oldL, newL] = OLD_NEW[f.kind]
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate() }
  return (
    <Modal open onClose={onClose} title={title} size="md">
      <form className="space-y-3" onSubmit={submit}>
        <Select label="What changed" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ChangeKind })}>{(Object.keys(CHANGE_LABEL) as ChangeKind[]).map((k) => <option key={k} value={k}>{CHANGE_LABEL[k]}</option>)}</Select>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={oldL} value={f.oldValue} onChange={(e) => setF({ ...f, oldValue: e.target.value })} />
          <Input label={newL} value={f.newValue} onChange={(e) => setF({ ...f, newValue: e.target.value })} />
        </div>
        <Textarea label="Note" rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={f.kind === 'Cancellation' ? 'Why, and what you offer: refund, next flight...' : 'Anything the buyer and customer should know'} />
        {listing && <Input label="Only bookings travelling on" type="date" value={f.travelDate} onChange={(e) => setF({ ...f, travelDate: e.target.value })} hint="Empty = every live booking on this listing" />}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.actionRequired} onChange={(e) => setF({ ...f, actionRequired: e.target.checked })} />
          <span><b>Buyer must accept or reject</b><span className="block text-xs text-muted">Off: for information only (e.g. a gate or small time change).</span></span></label>
        <p className="rounded-lg bg-paper p-2 text-xs text-muted">Alerts go to the buyer agency (in-app, email, WhatsApp), every agency down a resale chain, and the customers (WhatsApp / email) as admin has set.</p>
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Send the change</Button>
      </form>
    </Modal>
  )
}

/** My Trips: changes waiting for my answer. */
export function PendingChangesCard() {
  const q = useQuery({ queryKey: ['booking-changes', 'pending'], queryFn: () => api.get<BookingChange[]>('/booking-changes/pending'), refetchInterval: 60_000 })
  if (!q.data?.length) return null
  return (
    <Card title={<span className="flex items-center gap-2"><BellRing className="size-4 text-amber-600" /> Changes waiting for your answer ({q.data.length})</span>} className="mb-4">
      <div className="space-y-2">{q.data.map((c) => <ChangeCard key={c.id} c={c} showBooking onDone={() => void q.refetch()} />)}</div>
    </Card>
  )
}

/** Listing page (seller): one change for every live booking on the listing. */
export function ListingChangeButton({ inventoryId }: { inventoryId: number }) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}><BellRing className="size-4" /> Notify bookings of a change</Button>
      {msg && <span className="ml-2 text-sm text-emerald-700">{msg}</span>}
      {open && <ChangeModal listing title="Change for all bookings on this listing" path={`/inventory/${inventoryId}/changes`} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); setMsg(m) }} />}
    </>
  )
}
