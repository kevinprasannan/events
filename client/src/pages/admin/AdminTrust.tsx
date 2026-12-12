import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, Tabs, Textarea } from '../../components/ui'
import { CheckList, openPrivate, type RefundDue, type TrustCard } from '../portal/Trust'

interface Row { userId: number; agency: string; plan: string; market: string; status: string; trustScore: number; responseScore?: number | null; slaScore?: number | null; refundScore?: number | null; rating?: number | null; ratingCount: number; overdueRefunds: number; heldListings: number; holdReason?: string | null; submittedAt?: string | null }
interface Settings {
  enabled: boolean; gateVerification: boolean; gateContent: boolean; gateSla: boolean; gateRefunds: boolean
  contentMin: number; slaMin: number; slaMinEvents: number; refundGraceDays: number
  defaultTurnaroundHours: number; maxTurnaroundHours: number; defaultTicketHours: number; defaultRefundDays: number
  autoExpire: boolean; remindAtPercent: number; ratings: boolean; windowDays: number; requiredDocuments: Record<string, string[]>
  instantTicketHours: number; reviewRequests: boolean; reviewAfterDays: number; reviewReminderDays: number; travellerReviews: boolean
}

const pct = (v?: number | null) => (v == null ? '—' : `${v}%`)

export default function AdminTrust() {
  const [tab, setTab] = useState<'pending' | 'all' | 'held' | 'disputes' | 'settings'>('pending')
  return (
    <>
      <PageHeader title="Supplier trust" subtitle="Company verification, listing completeness, response and ticket service levels, refunds and ratings. Gates keep weak suppliers off the open network." />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'pending', label: 'To verify' }, { value: 'all', label: 'All suppliers' }, { value: 'held', label: 'Off the network' }, { value: 'disputes', label: 'Refund disputes' }, { value: 'settings', label: 'Settings' }]} /></div>
      {tab === 'settings' ? <SettingsForm /> : tab === 'disputes' ? <Disputes /> : <Sellers filter={tab === 'all' ? undefined : tab} />}
    </>
  )
}

function Sellers({ filter }: { filter?: string }) {
  const q = useQuery({ queryKey: ['admin', 'trust', filter], queryFn: () => api.get<Row[]>(`/admin/trust/sellers${filter ? `?filter=${filter}` : ''}`) })
  const [open, setOpen] = useState<number | null>(null)
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title={filter === 'pending' ? 'Nothing to verify' : 'No suppliers here'} />
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Supplier</th><th>Verification</th><th className="text-right">Trust</th><th className="text-right">Response</th><th className="text-right">SLA</th><th className="text-right">Refunds</th><th className="text-right">Rating</th><th>On the network</th><th /></tr></thead>
        <tbody>{q.data.map((r) => (
          <tr key={r.userId} className={r.holdReason ? 'bg-red-50/40' : undefined}>
            <td><b>{r.agency}</b><span className="block text-xs text-muted">{r.plan} · {r.market}</span></td>
            <td><Badge tone={r.status === 'Verified' ? 'green' : r.status === 'Pending' ? 'amber' : r.status === 'Rejected' ? 'red' : 'gray'}>{r.status === 'NotSubmitted' ? 'Not submitted' : r.status}</Badge>{r.submittedAt && r.status === 'Pending' && <span className="block text-xs text-muted">sent {date(r.submittedAt)}</span>}</td>
            <td className="text-right font-semibold tabular-nums">{r.trustScore}</td>
            <td className="text-right tabular-nums">{pct(r.responseScore)}</td>
            <td className="text-right tabular-nums">{pct(r.slaScore)}</td>
            <td className="text-right tabular-nums">{pct(r.refundScore)}{r.overdueRefunds > 0 && <span className="block text-xs text-red-700">{r.overdueRefunds} overdue</span>}</td>
            <td className="text-right tabular-nums">{r.rating != null ? `${r.rating.toFixed(1)}★ (${r.ratingCount})` : '—'}</td>
            <td className="max-w-56 text-xs">{r.holdReason ? <span className="text-red-700">Held: {r.holdReason}{r.heldListings ? ` (${r.heldListings})` : ''}</span> : <span className="text-emerald-700">Open</span>}</td>
            <td className="text-right"><Button size="sm" variant={r.status === 'Pending' ? 'accent' : 'outline'} onClick={() => setOpen(r.userId)}>{r.status === 'Pending' ? 'Review' : 'Open'}</Button></td>
          </tr>
        ))}</tbody>
      </table>
      {open != null && <SellerModal id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function SellerModal({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'trust', 'seller', id], queryFn: () => api.get<TrustCard>(`/admin/trust/sellers/${id}`) })
  const [note, setNote] = useState('')
  const decide = useMutation({
    mutationFn: (approve: boolean) => api.post(`/admin/trust/sellers/${id}/decide`, { approve, note: note || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'trust'] }); onClose() },
  })
  const d = q.data
  return (
    <Modal open onClose={onClose} title="Supplier trust" size="lg">
      {!d ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid gap-2 rounded-lg bg-paper p-3 text-sm sm:grid-cols-2">
            <p><span className="text-muted">Legal name:</span> <b>{d.legalName ?? '—'}</b></p>
            <p><span className="text-muted">Registration:</span> {d.registrationType ?? '—'} {d.registrationNumber ?? ''}</p>
            <p><span className="text-muted">Memberships:</span> {d.memberships ?? '—'}</p>
            <p><span className="text-muted">Promises:</span> answer {d.turnaroundHours} h · ticket {d.ticketHours} h · refund {d.refundDays} d</p>
          </div>
          <div>
            <p className="label">Documents</p>
            {!d.documents.length ? <p className="text-sm text-muted">None uploaded.</p> : (
              <ul className="space-y-1 text-sm">{d.documents.map((x) => (
                <li key={x.id}><button type="button" className="inline-flex items-center gap-1 text-brand underline" onClick={() => void openPrivate(`/trust/documents/${x.id}/file`)}><FileText className="size-3.5" />{x.docType}</button> <span className="text-xs text-muted">{x.fileName} · {date(x.uploadedAt)}</span></li>
              ))}</ul>
            )}
          </div>
          <CheckList checks={d.checks} />
          {d.status !== 'Verified' || true ? (
            <div className="space-y-2 border-t border-line pt-3">
              <Textarea label="Note to the supplier (required to reject)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              <ErrorNote error={decide.error} />
              <div className="flex justify-end gap-2">
                <Button variant="outline" loading={decide.isPending} onClick={() => decide.mutate(false)}>Reject</Button>
                <Button variant="success" loading={decide.isPending} onClick={() => decide.mutate(true)}>{d.status === 'Verified' ? 'Keep verified' : 'Approve: verified'}</Button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  )
}

function Disputes() {
  const q = useQuery({ queryKey: ['admin', 'trust', 'disputes'], queryFn: () => api.get<RefundDue[]>('/admin/trust/disputes') })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No refund disputes" />
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Booking</th><th>Buyer</th><th className="text-right">Amount</th><th>Dispute</th><th>Refund</th></tr></thead>
        <tbody>{q.data.map((r) => (
          <tr key={r.bookingId}><td><span className="font-mono text-xs font-semibold">{r.reference}</span><span className="block text-xs">{r.title}</span></td><td>{r.buyer}</td>
            <td className="text-right tabular-nums">{money(r.amount, r.currency)}</td><td className="text-xs">{r.disputedAt ? date(r.disputedAt) : ''}: {r.disputeNote}</td>
            <td>{r.refundedAt ? <Badge tone="green">Marked refunded{r.refundReference ? ` · ${r.refundReference}` : ''}</Badge> : r.overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone="amber">Due {date(r.dueAt)}</Badge>}</td></tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function SettingsForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'trust', 'settings'], queryFn: () => api.get<Settings>('/admin/trust/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [docs, setDocs] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) { setS(q.data); setDocs(Object.entries(q.data.requiredDocuments).map(([m, l]) => `${m}: ${l.join(', ')}`).join('\n')) } }, [q.data])
  const save = useMutation({
    mutationFn: (v: Settings) => api.put<Settings>('/admin/trust/settings', v),
    onSuccess: (r) => { setS(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'trust'] }) },
  })
  if (!s) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const set = (p: Partial<Settings>) => { setSaved(false); setS({ ...s, ...p }) }
  const n = (v: string) => Math.max(0, Number(v) || 0)
  const T = ({ k, label, hint }: { k: keyof Settings; label: string; hint?: string }) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={s[k] as boolean} onChange={(e) => set({ [k]: e.target.checked } as Partial<Settings>)} /><span><b>{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>
  )
  const parseDocs = (): Record<string, string[]> => Object.fromEntries(docs.split('\n').map((l) => l.split(':')).filter((p) => p.length === 2 && p[0].trim()).map(([m, l]) => [m.trim().toUpperCase(), l.split(',').map((x) => x.trim()).filter(Boolean)]))
  return (
    <form className="max-w-4xl space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...s, requiredDocuments: parseDocs() }) }}>
      <Card><T k="enabled" label="Switch the trust gate on" hint="Holds listings off the open network when a gate below isn't met, and expires unanswered requests. Handshake buyers still see held listings." /></Card>
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Gates (keep off the open network)">
          <div className="space-y-3">
            <T k="gateVerification" label="Background: company not verified" />
            <T k="gateContent" label="Content: listing below the completeness level" />
            <T k="gateSla" label="SLA / agility: service level below the minimum" />
            <T k="gateRefunds" label="Refunds: any refund overdue" />
          </div>
        </Card>
        <Card title="Levels">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Listing completeness (%)" type="number" min={0} max={100} value={s.contentMin} onChange={(e) => set({ contentMin: n(e.target.value) })} />
            <Input label="Service level (%)" type="number" min={0} max={100} value={s.slaMin} onChange={(e) => set({ slaMin: n(e.target.value) })} />
            <Input label="Measured after (requests)" type="number" min={1} value={s.slaMinEvents} onChange={(e) => set({ slaMinEvents: n(e.target.value) })} />
            <Input label="Window (days)" type="number" min={7} max={365} value={s.windowDays} onChange={(e) => set({ windowDays: n(e.target.value) })} />
          </div>
        </Card>
        <Card title="Requests and promises">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Default answer time (h)" type="number" min={1} value={s.defaultTurnaroundHours} onChange={(e) => set({ defaultTurnaroundHours: n(e.target.value) })} />
            <Input label="Longest a seller can choose (h)" type="number" min={1} max={168} value={s.maxTurnaroundHours} onChange={(e) => set({ maxTurnaroundHours: n(e.target.value) })} />
            <Input label="Reminder at (% of the time)" type="number" min={10} max={95} value={s.remindAtPercent} onChange={(e) => set({ remindAtPercent: n(e.target.value) })} />
            <Input label="Default ticket time (h)" type="number" min={1} value={s.defaultTicketHours} onChange={(e) => set({ defaultTicketHours: n(e.target.value) })} hint="Offline / request bookings, after confirming" />
            <Input label="Instant booking ticket time (h)" type="number" min={1} max={72} value={s.instantTicketHours} onChange={(e) => set({ instantTicketHours: n(e.target.value) })} hint="Online bookings confirmed with no supplier action" />
          </div>
          <div className="mt-3"><T k="autoExpire" label="Expire requests that aren't answered in time" hint="Stock and credit are released and the buyer is told." /></div>
        </Card>
        <Card title="Refunds and ratings">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Default refund time (days)" type="number" min={1} value={s.defaultRefundDays} onChange={(e) => set({ defaultRefundDays: n(e.target.value) })} />
            <Input label="Grace before overdue (days)" type="number" min={0} value={s.refundGraceDays} onChange={(e) => set({ refundGraceDays: n(e.target.value) })} />
          </div>
          <div className="mt-3"><T k="ratings" label="Buyers rate suppliers after the event" /></div>
          <div className="mt-3"><T k="reviewRequests" label="Ask buyers to rate (alert + WhatsApp after the event)" hint="So reviews are collected, not just allowed." /></div>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Input label="Ask after the event (days)" type="number" min={0} max={30} value={s.reviewAfterDays} onChange={(e) => set({ reviewAfterDays: n(e.target.value) })} />
            <Input label="Remind after (days, 0 = no)" type="number" min={0} max={30} value={s.reviewReminderDays} onChange={(e) => set({ reviewReminderDays: n(e.target.value) })} />
          </div>
          <div className="mt-3"><T k="travellerReviews" label="Guests who booked on an agency portal review too" hint="They get a private review link by email / WhatsApp after the event." /></div>
        </Card>
      </div>
      <Card title="Documents needed for verification (per market)">
        <Textarea rows={4} value={docs} onChange={(e) => { setSaved(false); setDocs(e.target.value) }} hint="One line per market, e.g. IN: GST certificate, PAN card" />
      </Card>
      <ErrorNote error={save.error} />
      {saved && <Notice tone="green">Saved. Every supplier was re-checked.</Notice>}
      <Button type="submit" loading={save.isPending}>Save settings</Button>
    </form>
  )
}
