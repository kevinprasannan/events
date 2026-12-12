import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Info, Plus, RotateCcw, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { ChatPanel, PLATFORM_NOTICE } from '../../components/ChatPanel'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Spinner, Tabs, Textarea } from '../../components/ui'
import { promptBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

export interface Complaint {
  id: number; reference: string; raisedBy: string; raisedById: number; bookingId?: number | null; bookingReference?: string | null; againstSellerId?: number | null; againstSeller?: string | null
  category: string; subject: string; description: string; status: 'Open' | 'InProgress' | 'Resolved' | 'Closed'; priority: string; assignedTo?: string | null; resolution?: string | null
  upheld: boolean; createdAt: string; updatedAt: string; resolvedAt?: string | null; messages: number
}
export const COMPLAINT_TONE: Record<string, 'amber' | 'blue' | 'green' | 'gray'> = { Open: 'amber', InProgress: 'blue', Resolved: 'green', Closed: 'gray' }
export const COMPLAINT_LABEL: Record<string, string> = { Open: 'Open', InProgress: 'In progress', Resolved: 'Resolved', Closed: 'Closed' }

/**
 * MP4 is the technology provider (23 Nov 2026). Two kinds, same records:
 * - Complaints (/app/complaints): **technical problems with the platform only**, sent to MP4 technical support ("Raise a complaint only for technical").
 * - Requests to suppliers (/app/supplier-requests): a problem with a booking (PNR, delay, service) sent to that booking's supplier, raised from the
 *   booking; the supplier answers and marks it resolved, the agency that sent it closes it (solved or not). Only a request: not guaranteed.
 */
export default function Complaints() { return <ComplaintList mode="technical" /> }
export function SupplierRequests() { return <ComplaintList mode="supplier" /> }

function ComplaintList({ mode }: { mode: 'technical' | 'supplier' }) {
  const { user } = useAuth()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const q = useQuery({ queryKey: ['complaints'], queryFn: () => api.get<Complaint[]>('/complaints') })
  const [open, setOpen] = useState<Complaint | null>(null)
  const [tab, setTab] = useState<'sent' | 'received'>('sent')
  const bookingId = Number(sp.get('booking')) || null
  const openId = Number(sp.get('open')) || null
  const supplier = mode === 'supplier'
  // Old links: a booking request opened on the Complaints page (or raised there) moves to Requests to suppliers.
  useEffect(() => { if (!supplier && bookingId) nav(`/app/supplier-requests?booking=${bookingId}`, { replace: true }) }, [supplier, bookingId, nav])
  useEffect(() => {
    if (!openId || !q.data) return
    const c = q.data.find((x) => x.id === openId)
    if (!c) return
    if (!supplier && c.bookingId != null) { nav(`/app/supplier-requests?open=${openId}`, { replace: true }); return }
    if (supplier && c.againstSellerId === user?.id) setTab('received')
    setOpen(c)
  }, [openId, q.data, supplier, nav, user?.id])
  const [raising, setRaising] = useState(supplier && !!bookingId)
  const all = (q.data ?? []).filter((c) => (supplier ? c.bookingId != null : c.bookingId == null))
  const rows = supplier ? all.filter((c) => (tab === 'sent' ? c.raisedById === user?.id : c.againstSellerId === user?.id)) : all
  const noun = supplier ? 'request' : 'complaint'
  return (
    <>
      {supplier
        ? <PageHeader title="Requests to suppliers" subtitle="A problem with a booking (PNR, ticket, delay, service) is sent to its supplier as a request: they are alerted, answer in the chat and mark it resolved; you close it. Open the booking and use “Request to supplier”." />
        : <PageHeader title="Complaints" subtitle={`Only for technical problems with the platform (logins, screens, errors, payments on the platform). They go to ${brandName()} technical support.`} action={<Button onClick={() => setRaising(true)}><Plus className="size-4" /> New complaint</Button>} />}
      <p className="mb-4 flex items-start gap-2 rounded-lg border border-line bg-white p-3 text-sm text-muted" data-platform-notice><Info className="mt-0.5 size-4 shrink-0 text-brand" />
        {supplier ? <span>{PLATFORM_NOTICE} A request is not guaranteed: how a supplier handles requests shows on their SLA score.</span>
          : <span>For a problem with a booking, don't raise a complaint: open the booking and send a <b>Request to supplier</b> (see <a className="font-semibold text-brand underline" href="/app/supplier-requests">Requests to suppliers</a>). {PLATFORM_NOTICE}</span>}
      </p>
      {supplier && <Tabs value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[
        { value: 'sent', label: `Sent by me (${all.filter((c) => c.raisedById === user?.id).length})` },
        { value: 'received', label: `Sent to me (${all.filter((c) => c.againstSellerId === user?.id && c.status !== 'Closed').length} open)` },
      ]} />}
      {q.isLoading ? <Spinner /> : !rows.length ? (
        <Empty title={supplier ? (tab === 'sent' ? 'No requests sent' : 'No requests from buyers') : 'No complaints'}>
          {supplier ? (tab === 'sent' ? 'Open a booking in My Tickets and use “Request to supplier” when something is wrong.' : 'Requests from your buyers about their bookings appear here.') : 'Something not working on the platform? Raise a complaint.'}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Reference</th><th>Subject</th>{supplier && <th>Booking</th>}<th>Status</th><th>Updated</th><th /></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td className="font-mono text-xs font-semibold">{c.reference}</td>
                <td><b>{c.subject}</b><span className="block text-xs text-muted">{c.category}{supplier ? (tab === 'sent' ? ` · to ${c.againstSeller}` : ` · from ${c.raisedBy}`) : ''}</span></td>
                {supplier && <td className="font-mono text-xs">{c.bookingReference ?? '—'}</td>}
                <td><Badge tone={COMPLAINT_TONE[c.status]}>{COMPLAINT_LABEL[c.status]}</Badge></td>
                <td className="text-xs whitespace-nowrap">{date(c.updatedAt, true)}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(c)}>Open{c.messages ? ` (${c.messages})` : ''}</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {raising && <RaiseModal bookingId={supplier ? bookingId : null} onClose={(c) => { setRaising(false); setSp({}); if (c) setOpen(c) }} />}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={`${open.reference} · ${open.subject}`} size="lg">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={COMPLAINT_TONE[open.status]}>{COMPLAINT_LABEL[open.status]}</Badge><span className="text-muted">{open.bookingId != null ? 'Request to supplier' : 'Technical complaint'} · {open.category}{open.bookingReference ? ` · booking ${open.bookingReference}` : ''} · {date(open.createdAt, true)}</span></div>
            <p className="rounded-lg bg-paper p-3 text-sm whitespace-pre-line">{open.description}</p>
            {open.resolution && <Card title="Resolution"><p className="text-sm whitespace-pre-line">{open.resolution}</p></Card>}
            {open.bookingId != null && <ComplaintActions c={open} onDone={setOpen} />}
            <p className="label">{open.bookingId != null ? `Conversation between ${open.raisedBy} and ${open.againstSeller ?? 'the supplier'}` : `Conversation with ${brandName()} technical support`}</p>
            <ChatPanel kind="Complaint" id={open.id} />
          </div>
        </Modal>
      )}
      <span className="hidden">{noun}</span>
    </>
  )
}

/** The two agencies settle a request to the supplier: supplier in progress / resolved; the agency that sent it closes (solved or not) or reopens. */
function ComplaintActions({ c, onDone }: { c: Complaint; onDone: (c: Complaint) => void }) {
  const { user } = useAuth()
  const qc = useQueryClient()
  const m = useMutation({
    mutationFn: (body: { action: string; resolution?: string | null; solved?: boolean | null }) => api.post<Complaint>(`/complaints/${c.id}/status`, body),
    onSuccess: (x) => { void qc.invalidateQueries({ queryKey: ['complaints'] }); onDone(x) },
  })
  const supplier = c.againstSellerId === user?.id
  const raiser = c.raisedById === user?.id
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-paper p-3" data-complaint-actions>
      {supplier && c.status === 'Open' && <Button size="sm" variant="outline" loading={m.isPending} onClick={() => m.mutate({ action: 'progress' })}>Working on it</Button>}
      {supplier && (c.status === 'Open' || c.status === 'InProgress') &&
        <Button size="sm" variant="success" loading={m.isPending} onClick={async () => { const r = await promptBox(`What did you do to solve it? ${c.raisedBy} sees this.`); if (r?.trim()) m.mutate({ action: 'resolved', resolution: r }) }}><CheckCircle2 className="size-3.5" /> Mark resolved</Button>}
      {raiser && c.status !== 'Closed' && <>
        <Button size="sm" variant="success" loading={m.isPending} onClick={async () => m.mutate({ action: 'close', solved: true, resolution: await promptBox('Anything to add? (optional)') || null })}><CheckCircle2 className="size-3.5" /> Close: solved</Button>
        <Button size="sm" variant="outline" loading={m.isPending} onClick={async () => { const r = await promptBox("Close as not solved: what's still wrong? This counts on the supplier's SLA score."); if (r?.trim()) m.mutate({ action: 'close', solved: false, resolution: r }) }}><XCircle className="size-3.5" /> Close: not solved</Button>
      </>}
      {raiser && (c.status === 'Resolved' || c.status === 'Closed') && <Button size="sm" variant="ghost" loading={m.isPending} onClick={() => m.mutate({ action: 'reopen' })}><RotateCcw className="size-3.5" /> Reopen</Button>}
      <span className="text-xs text-muted">{supplier ? 'You are the supplier: answer in the chat and mark it resolved.' : raiser ? `${c.againstSeller ?? 'The supplier'} answers and resolves it; you close it.` : ''}</span>
      <ErrorNote error={m.error} />
    </div>
  )
}

function RaiseModal({ bookingId, onClose }: { bookingId: number | null; onClose: (c?: Complaint) => void }) {
  const qc = useQueryClient()
  // Technical complaints have their own list (all technical issues); requests to suppliers the booking list.
  const cats = useQuery({ queryKey: ['complaint-categories', !!bookingId], queryFn: () => api.get<string[]>(`/complaints/categories${bookingId ? '' : '?kind=technical'}`) })
  const [f, setF] = useState({ category: '', subject: '', description: '' })
  const m = useMutation({
    mutationFn: () => api.post<Complaint>('/complaints', { bookingId, category: f.category || cats.data?.[0] || (bookingId ? 'Other' : 'Other technical issue'), subject: f.subject, description: f.description }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['complaints'] }); onClose(c) },
  })
  return (
    <Modal open onClose={() => onClose()} title={bookingId ? 'Request to supplier' : 'New complaint (technical)'} size="md">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        {bookingId ? <p className="text-sm text-muted">About booking #{bookingId}. It is sent to the supplier as a request: they are alerted and can answer and resolve it with you.</p>
          : <p className="text-sm text-muted">Only for technical problems with the platform; it goes to {brandName()} technical support. For a problem with a booking, open the booking and use “Request to supplier”.</p>}
        <label className="block"><span className="label">{bookingId ? 'What is it about?' : 'Technical issue'}</span>
          <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{(cats.data ?? []).map((c) => <option key={c}>{c}</option>)}</select></label>
        <Input label="Subject" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        <Textarea label={bookingId ? 'What is wrong' : 'What happened'} required rows={5} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <ErrorNote error={m.error} />
        {bookingId && <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900" data-no-guarantee>This only raises a request. A reply or a solution is not guaranteed: {brandName()} is the technology platform and does not resolve it. How the supplier handles it shows on their SLA score.</p>}
        <Button type="submit" className="w-full" loading={m.isPending}>{bookingId ? 'Send request to the supplier' : 'Send to technical support'}</Button>
      </form>
    </Modal>
  )
}
