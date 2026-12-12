import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime, money } from '../../lib/format'
import type { FeePayer, TicketListing, TicketListingStatus, TicketReport, TicketSale, TicketSettings } from '../../lib/types'
import { useSearchParams } from 'react-router-dom'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea } from '../../components/ui'
import { TICKET_STATUS } from '../../components/TicketInvoice'
import { KindIcon, openPrivateFile } from '../portal/Tickets'

type Tab = 'review' | 'listings' | 'sales' | 'reports' | 'settings'

/** Admin: ticket resale rules, review queue, held/disputed sales and seller payouts. */
export default function AdminTickets() {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) ?? 'review'
  const setTab = (t: Tab) => setParams({ tab: t })
  return (
    <>
      <PageHeader title="Ticket resale" subtitle="Movie and event tickets resold between agents and to travellers. Never above the printed price; money is held until the buyer confirms." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'review', label: 'To review' }, { value: 'sales', label: 'Sales & payouts' }, { value: 'listings', label: 'All listings' }, { value: 'reports', label: 'Reports' }, { value: 'settings', label: 'Rules' }]} />
      <div className="mt-5">
        {tab === 'review' && <ListingTable status="PendingReview" />}
        {tab === 'listings' && <ListingTable />}
        {tab === 'sales' && <Sales />}
        {tab === 'reports' && <Reports />}
        {tab === 'settings' && <Rules />}
      </div>
    </>
  )
}

function ListingTable({ status }: { status?: TicketListingStatus }) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'tickets', 'listings', status], queryFn: () => api.get<TicketListing[]>(`/admin/tickets/listings${status ? `?status=${status}` : ''}`) })
  const [note, setNote] = useState('')
  const review = useMutation({ mutationFn: ({ id, approve }: { id: number; approve: boolean }) => api.post(`/admin/tickets/listings/${id}/review`, { approve, note }), onSuccess: () => { setNote(''); void qc.invalidateQueries({ queryKey: ['admin', 'tickets'] }) } })
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title={status ? 'Nothing to review' : 'No listings yet'} />
  return (
    <Card className="overflow-hidden">
      {status && <Input className="mb-3 max-w-md" label="Note to seller (optional, used for reject)" value={note} onChange={(e) => setNote(e.target.value)} />}
      <ErrorNote error={review.error} />
      <div className="-mx-5 -mb-5 overflow-x-auto">
        <table className="table">
          <thead><tr><th>Ticket</th><th>Seller</th><th>Show</th><th className="text-right">Printed</th><th className="text-right">Buyer pays</th><th>Status</th><th></th></tr></thead>
          <tbody>{data.map((l) => (
            <tr key={l.id}>
              <td><span className="flex items-center gap-1.5 font-semibold"><KindIcon kind={l.kind} className="size-4 text-accent" /> {l.title}</span><span className="text-xs text-muted">{l.quantity} × · {l.venue}, {l.city}{l.seatInfo ? ` · ${l.seatInfo}` : ''}</span></td>
              <td className="text-sm">{l.sellerName}{l.sellerId && <span className="block text-[11px] text-muted">{l.sellerId}</span>}{l.declaredTransferable && <span className="block text-[11px] text-emerald-700">Declared transferable</span>}</td>
              <td className="text-sm whitespace-nowrap">{dateTime(l.showAt)}</td>
              <td className="text-right tabular-nums">{money(l.facePrice, l.currency)}</td>
              <td className="text-right font-semibold tabular-nums">{money(l.buyerTotal, l.currency)}</td>
              <td><Badge tone={l.status === 'Live' ? 'green' : l.status === 'PendingReview' ? 'amber' : 'gray'}>{l.status}</Badge></td>
              <td className="text-right whitespace-nowrap">
                {l.fileDeleted ? <span className="text-[11px] text-muted">File deleted</span> : <Button size="sm" variant="ghost" title="View ticket / invoice" onClick={() => void openPrivateFile(`/admin/tickets/listings/${l.id}/file`)}><FileText className="size-4" /></Button>}
                {l.status === 'PendingReview' && <Button size="sm" variant="success" onClick={() => review.mutate({ id: l.id, approve: true })}>Approve</Button>}
                {(l.status === 'PendingReview' || l.status === 'Live') && <Button size="sm" variant="ghost" onClick={() => review.mutate({ id: l.id, approve: false })}>{l.status === 'PendingReview' ? 'Reject' : 'Remove'}</Button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>
  )
}

function Sales() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'tickets', 'sales'], queryFn: () => api.get<TicketSale[]>('/admin/tickets/sales') })
  const [open, setOpen] = useState<TicketSale | null>(null)
  const [text, setText] = useState('')
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin', 'tickets'] }); setOpen(null); setText('') }
  const resolve = useMutation({ mutationFn: (refund: boolean) => api.post(`/admin/tickets/sales/${open!.id}/resolve`, { refund, note: text }), onSuccess: refresh })
  const payout = useMutation({ mutationFn: () => api.post(`/admin/tickets/sales/${open!.id}/payout`, { reference: text }), onSuccess: refresh })
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title="No sales yet" />
  const held = data.filter((x) => x.status === 'Paid').reduce((t, x) => t + x.total, 0)
  const due = data.filter((x) => x.payoutStatus === 'Pending').reduce((t, x) => t + x.sellerPayout, 0)
  const fees = data.filter((x) => x.status === 'Completed').reduce((t, x) => t + x.buyerFee + x.sellerFee, 0)
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-4 text-sm"><span>Held: <b>{money(held)}</b></span><span>Payouts due: <b>{money(due)}</b></span><span>Fees earned: <b className="text-emerald-700">{money(fees)}</b></span></div>
      <Card className="overflow-hidden">
        <div className="-mx-5 -my-5 overflow-x-auto">
          <table className="table">
            <thead><tr><th>Sale</th><th>Ticket</th><th>Buyer → seller</th><th className="text-right">Paid</th><th className="text-right">To seller</th><th>Status</th><th>Payout</th></tr></thead>
            <tbody>{data.map((x) => (
              <tr key={x.id} className="cursor-pointer hover:bg-paper/60" onClick={() => setOpen(x)}>
                <td><span className="font-mono text-xs font-semibold text-brand">{x.reference}</span><br /><span className="text-[11px] text-muted">{dateTime(x.paidAt)}</span></td>
                <td className="text-sm">{x.title}<br /><span className="text-xs text-muted">{dateTime(x.showAt)}</span></td>
                <td className="text-xs">{x.buyerName}<br />→ {x.sellerName}</td>
                <td className="text-right tabular-nums">{money(x.total, x.currency)}</td>
                <td className="text-right tabular-nums">{money(x.sellerPayout, x.currency)}</td>
                <td><Badge tone={TICKET_STATUS[x.status].tone}>{TICKET_STATUS[x.status].label}</Badge>{x.disputeReason && <p className="max-w-48 text-[11px] text-amber-700">{x.disputeReason}</p>}</td>
                <td className="text-xs">{x.payoutStatus === 'Pending' ? <Badge tone="amber">Due</Badge> : x.payoutStatus === 'Settled' ? <Badge tone="green">Paid</Badge> : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {open && (
        <Modal open onClose={() => setOpen(null)} title={`Sale ${open.reference}`}>
          <div className="space-y-1 text-sm">
            <p><b>{open.title}</b> · {open.quantity} × · {dateTime(open.showAt)}</p>
            <p>Buyer {open.buyerName} {open.buyerEmail} {open.buyerPhone} · seller {open.sellerName}</p>
            <p>Paid {money(open.total, open.currency)} (printed {money(open.facePrice, open.currency)}) · seller gets {money(open.sellerPayout, open.currency)}</p>
            {open.disputeReason && <p className="text-amber-800">Problem: {open.disputeReason}</p>}
            <Badge tone={TICKET_STATUS[open.status].tone}>{TICKET_STATUS[open.status].label}</Badge>
          </div>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => void openPrivateFile(`/admin/tickets/listings/${open.listingId}/file`)}><FileText className="size-4" /> View ticket</Button>
          {(open.status === 'Paid' || open.status === 'Disputed') && (
            <div className="mt-4 space-y-2">
              <Input label="Note" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2">
                <Button variant="success" onClick={() => resolve.mutate(false)} loading={resolve.isPending && !resolve.variables}>Release to seller</Button>
                <Button variant="danger" onClick={() => resolve.mutate(true)} loading={resolve.isPending && !!resolve.variables}>Refund buyer</Button>
              </div>
              <p className="text-xs text-muted">Refunds are marked here; send the money back through the payment gateway dashboard.</p>
            </div>
          )}
          {open.payoutStatus === 'Pending' && (
            <div className="mt-4 space-y-2">
              <Input label="Transfer reference" value={text} onChange={(e) => setText(e.target.value)} placeholder="NEFT / UPI ref" />
              <Button onClick={() => payout.mutate()} loading={payout.isPending}>Mark payout sent</Button>
            </div>
          )}
          <ErrorNote error={resolve.error || payout.error} />
        </Modal>
      )}
    </>
  )
}

function Rules() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['admin', 'tickets', 'settings'], queryFn: () => api.get<TicketSettings>('/admin/tickets/settings') })
  const [s, setS] = useState<TicketSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (data && !s) setS(data) }, [data, s])
  const save = useMutation({ mutationFn: () => api.put<{ message: string }>('/admin/tickets/settings', s), onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['tickets'] }) } })
  if (!s) return <Spinner />
  const set = <K extends keyof TicketSettings>(k: K, v: TicketSettings[K]) => { setMsg(null); setS({ ...s, [k]: v }) }
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="grid max-w-4xl gap-5 md:grid-cols-2">
      <Card title="Access">
        <div className="space-y-3 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Ticket resale on</label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.autoPublish} onChange={(e) => set('autoPublish', e.target.checked)} /><span>Publish automatically <span className="text-xs text-muted">(price cap, duplicate check and limits still apply). Off = admin reviews every ticket first.</span></span></label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.allowTravellers} onChange={(e) => set('allowTravellers', e.target.checked)} /><span>Travellers can buy on agents' portals (B2C)</span></label>
        </div>
      </Card>
      <Card title="Platform fee">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Fee %" type="number" min={0} max={50} step="0.1" value={s.feePercent} onChange={(e) => set('feePercent', Number(e.target.value))} />
          <Select label="Paid by" value={s.feePayer} onChange={(e) => set('feePayer', e.target.value as FeePayer)}>
            <option value="Seller">Seller</option><option value="Buyer">Buyer</option><option value="Split">Split 50/50</option>
          </Select>
        </div>
        <p className="mt-2 text-xs text-muted">Whoever pays it, the buyer's total never goes above the printed ticket price.</p>
      </Card>
      <Card title="Anti-black-market limits">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Max tickets per show (per agent)" type="number" min={1} value={s.maxPerShow} onChange={(e) => set('maxPerShow', Number(e.target.value))} />
          <Input label="Max listings per month" type="number" min={1} value={s.maxListingsPerMonth} onChange={(e) => set('maxListingsPerMonth', Number(e.target.value))} />
        </div>
      </Card>
      <Card title="Safety (organisers' rules)">
        <div className="space-y-3 text-sm">
          <Textarea label="Events that can't be resold (one per line)" rows={6} value={s.blockedEvents ?? ''} onChange={(e) => set('blockedEvents', e.target.value)}
            hint="A word or name found in the ticket's title, venue, seats or note blocks it (whole words, any case). Saving takes down unsold listings that match." />
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.requireDeclaration} onChange={(e) => set('requireDeclaration', e.target.checked)} /><span>Sellers declare the ticket is transferable (no name / ID check at entry)</span></label>
        </div>
      </Card>
      <Card title="Sellers and markets">
        <div className="grid gap-3">
          <Select label="Seller check" value={s.sellerCheck} onChange={(e) => set('sellerCheck', e.target.value as TicketSettings['sellerCheck'])}>
            <option value="IdNumber">PAN (India) / ID number on each listing</option><option value="Verified">Only verified agencies (Trust &amp; verification)</option><option value="None">No check</option>
          </Select>
          <Input label="Printed value a seller may list a month (0 = no cap)" type="number" min={0} value={s.maxValuePerMonth} onChange={(e) => set('maxValuePerMonth', Number(e.target.value))} />
          <div>
            <p className="label">Open in markets</p>
            <div className="flex gap-4 text-sm">{['IN', 'AE', 'US'].map((m) => {
              const list = s.markets.split(',').filter(Boolean)
              return <label key={m} className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand" checked={list.includes(m)} onChange={(e) => set('markets', (e.target.checked ? [...list, m] : list.filter((x) => x !== m)).join(','))} /> {m === 'IN' ? 'India' : m === 'AE' ? 'UAE' : 'United States'}</label>
            })}</div>
            <p className="mt-1 text-xs text-muted">Check the local rules before opening a market (UAE events sell through licensed ticketing partners; US rules differ by state).</p>
          </div>
          <Input label="Delete ticket files after the show (days)" type="number" min={1} max={365} value={s.deleteFilesAfterDays} onChange={(e) => set('deleteFilesAfterDays', Number(e.target.value))} hint="Tickets carry names and phone numbers. Files on a held or disputed sale are kept until it is decided." />
        </div>
      </Card>
      <Card title="Timing">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Stop sales before show (min)" type="number" min={0} value={s.stopSalesMinutesBeforeShow} onChange={(e) => set('stopSalesMinutesBeforeShow', Number(e.target.value))} />
          <Input label="Hold money after show (hours)" type="number" min={0} value={s.holdHoursAfterShow} onChange={(e) => set('holdHoursAfterShow', Number(e.target.value))} hint="Then released if no problem reported" />
        </div>
      </Card>
      <div className="flex items-center gap-3 md:col-span-2"><Button type="submit" loading={save.isPending}>Save rules</Button>{msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}<ErrorNote error={save.error} /></div>
    </form>
  )
}

/** Reports from organisers / rights holders / anyone: remove the listing (a held sale is refunded), block the event, or dismiss. */
function Reports() {
  const qc = useQueryClient()
  const [status, setStatus] = useState('Open')
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'tickets', 'reports', status], queryFn: () => api.get<TicketReport[]>(`/admin/tickets/reports?status=${status}`) })
  const [open, setOpen] = useState<TicketReport | null>(null)
  const [note, setNote] = useState('')
  const [word, setWord] = useState('')
  const decide = useMutation({
    mutationFn: (action: string) => api.post(`/admin/tickets/reports/${open!.id}/decide`, { action, note, blockWord: word || null }),
    onSuccess: () => { setOpen(null); setNote(''); setWord(''); void qc.invalidateQueries({ queryKey: ['admin', 'tickets'] }) },
  })
  return (
    <>
      <div className="mb-3 flex gap-2">{['Open', 'Removed', 'Dismissed', 'all'].map((x) => <Button key={x} size="sm" variant={status === x ? 'primary' : 'ghost'} onClick={() => setStatus(x)}>{x === 'all' ? 'All' : x}</Button>)}</div>
      <p className="mb-3 text-xs text-muted">Anyone can report a resale ticket from the listing or from <a className="font-semibold text-brand underline" href="/report-ticket" target="_blank" rel="noreferrer">/report-ticket</a> (linked from the Terms). The reporter gets your decision by email.</p>
      {isLoading ? <Spinner /> : !data?.length ? <Empty title="No reports" /> : (
        <Card className="overflow-hidden">
          <div className="-mx-5 -my-5 overflow-x-auto">
            <table className="table" data-ticket-reports>
              <thead><tr><th>Report</th><th>Event</th><th>Reason</th><th>From</th><th>Status</th></tr></thead>
              <tbody>{data.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-paper/60" onClick={() => { setOpen(r); setWord(r.eventName) }}>
                  <td><span className="font-mono text-xs font-semibold text-brand">{r.reference}</span><br /><span className="text-[11px] text-muted">{dateTime(r.createdAt)}</span></td>
                  <td className="text-sm">{r.eventName}{r.sellerName && <span className="block text-xs text-muted">by {r.sellerName} · {r.listingStatus}</span>}</td>
                  <td className="text-sm">{r.reason}{r.details && <span className="block max-w-64 text-xs text-muted">{r.details}</span>}</td>
                  <td className="text-xs">{r.reporterName}<br />{r.organisation ?? r.reporterEmail}</td>
                  <td><Badge tone={r.status === 'Open' ? 'amber' : r.status === 'Removed' ? 'red' : 'gray'}>{r.status}</Badge>{r.adminNote && <p className="text-[11px] text-muted">{r.adminNote}</p>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={`Report ${open.reference}`}>
          <div className="space-y-1 text-sm">
            <p><b>{open.eventName}</b>{open.sellerName ? ` · seller ${open.sellerName} (${open.listingStatus})` : ' · no listing linked'}</p>
            <p>{open.reason}</p>
            {open.details && <p className="whitespace-pre-line text-muted">{open.details}</p>}
            <p className="text-xs">From {open.reporterName} · {open.reporterEmail}{open.organisation ? ` · ${open.organisation}` : ''}</p>
          </div>
          {open.listingId && <Button size="sm" variant="ghost" className="mt-2" onClick={() => void openPrivateFile(`/admin/tickets/listings/${open.listingId}/file`)}><FileText className="size-4" /> View ticket</Button>}
          {open.status === 'Open' ? (
            <div className="mt-4 space-y-3" data-decide-report>
              <Input label="Note (sent to the seller and the reporter; required to dismiss)" value={note} onChange={(e) => setNote(e.target.value)} />
              <Input label="Event name to block (for Remove + block)" value={word} onChange={(e) => setWord(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => decide.mutate('remove')} loading={decide.isPending && decide.variables === 'remove'}>Remove listing</Button>
                <Button variant="danger" onClick={() => decide.mutate('block')} loading={decide.isPending && decide.variables === 'block'}>Remove + block event</Button>
                <Button variant="ghost" onClick={() => decide.mutate('dismiss')} loading={decide.isPending && decide.variables === 'dismiss'}>Dismiss</Button>
              </div>
              <p className="text-xs text-muted">Removing a sold ticket whose money is still held refunds the buyer (send the money back through the gateway).</p>
            </div>
          ) : <p className="mt-3 text-sm">{open.status} by {open.decidedBy} · {dateTime(open.decidedAt)}{open.adminNote ? ` · ${open.adminNote}` : ''}</p>}
          <ErrorNote error={decide.error} />
        </Modal>
      )}
    </>
  )
}
