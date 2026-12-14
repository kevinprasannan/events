import { PULSE_ON, TARGETS_ON, featureOn } from '../../lib/products'
import { AdminBookingData } from '../../components/BookingCorrections'
import { CashFlowView } from '../../components/CashFlow'
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Crown, Handshake, Headphones, IndianRupee, Package, Search, Store, Users } from 'lucide-react'
import { api, qs } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../../lib/categories'
import { PLAN_NAMES, VISIBILITY_LABELS, date, money, parseServerDate, planName } from '../../lib/format'
import {
  PLAN_ORDER, type AgentSummary, type Booking, type BookingMode, type BookingStatus, type InventoryCategory,
  type InventoryStatus, type Payment, type PayoutStatus, type PlanRequest, type PlanTier, type Ticket, type Visibility,
} from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, Stat, StatusBadge, Tabs, Textarea } from '../../components/ui'
import { useSearchParams } from 'react-router-dom'
import { PayFollowSettings } from '../../components/PayFollowSettings'
import { SalesPulse } from '../../components/SalesPulse'
import { TargetCards } from '../../components/Targets'
import { ManualPayList, ManualPaySettings } from '../../components/ManualPayAdmin'
import { promptBox } from '../../components/Dialogs'
import { PremiumBadge } from '../../components/PremiumBadge'
import { brandName } from '../../lib/brand'

interface AdminStats {
  agents: number; pendingAgents: number; inventory: number; marketplaceInventory: number; bookings: number
  networkBookingValue: number; connections: number; pendingPlanRequests: number; openTickets: number
  plans: { plan: PlanTier; count: number }[]
  categories: { category: InventoryCategory; count: number }[]
}

export function AdminDashboard() {
  const [params, setParams] = useSearchParams()
  const tab = PULSE_ON && params.get('tab') === 'pulse' ? 'pulse' : 'overview'
  const tabs = !PULSE_ON ? null : <Tabs value={tab} onChange={(v) => setParams(v === 'pulse' ? { tab: 'pulse' } : {}, { replace: true })} tabs={[{ value: 'overview', label: 'Platform' }, { value: 'pulse', label: 'Sales pulse' }]} />
  if (tab === 'pulse') return <><PageHeader title="Admin overview" subtitle="Platform sales against yesterday, the record, the averages and the usual by this hour." />{tabs}<SalesPulse scope="admin" /></>
  return <AdminStatsView tabs={tabs} />
}

function AdminStatsView({ tabs }: { tabs: ReactNode }) {
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'stats'], queryFn: () => api.get<AdminStats>('/admin/stats') })
  if (isLoading || !data) return <Spinner />
  const maxCat = Math.max(1, ...data.categories.map((c) => c.count))
  const maxPlan = Math.max(1, ...data.plans.map((p) => p.count))
  return (
    <>
      <PageHeader title="Admin overview" subtitle="Platform health at a glance." />
      {tabs}
      {/* Account managers see their own monthly target first (26 Nov 2026). */}
      {TARGETS_ON && <div className="mb-6 empty:hidden"><TargetCards scope="admin" mine hideEmpty title="My target" /></div>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Agents" value={data.agents} hint={`${data.pendingAgents} awaiting approval`} icon={<Users className="size-5" />} to="/admin/agents" />
        <Stat label="Events" value={data.inventory} hint={`${data.marketplaceInventory} live on the network`} icon={<Package className="size-5" />} to="/admin/inventory" />
        <Stat label="Bookings" value={data.bookings} hint={`Network value ${money(data.networkBookingValue)}`} icon={<BookOpen className="size-5" />} to="/admin/bookings" />
        <Stat label="Handshakes" value={data.connections} hint="Accepted buyer–seller links" icon={<Handshake className="size-5" />} />
        {featureOn('/admin/plan-requests') && <Stat label="Plan requests" value={data.pendingPlanRequests} hint="Pending approval" icon={<Crown className="size-5" />} to="/admin/plan-requests" />}
        <Stat label="Open tickets" value={data.openTickets} icon={<Headphones className="size-5" />} to="/admin/support" />
        <Stat label="Booking value" value={money(data.networkBookingValue)} icon={<IndianRupee className="size-5" />} />
        <Stat label="Live on the network" value={data.marketplaceInventory} icon={<Store className="size-5" />} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Agents by plan">
          <ul className="space-y-3">
            {PLAN_ORDER.map((p) => {
              const count = data.plans.find((x) => x.plan === p)?.count ?? 0
              return (
                <li key={p} className="grid grid-cols-[130px_1fr_40px] items-center gap-3 text-sm">
                  <span>{PLAN_NAMES[p]}</span>
                  <div className="h-2.5 rounded-full bg-paper"><div className="h-full rounded-full bg-brand" style={{ width: `${(count / maxPlan) * 100}%` }} /></div>
                  <span className="text-right font-semibold tabular-nums">{count}</span>
                </li>
              )
            })}
          </ul>
        </Card>
        <Card title="Inventory by category">
          <ul className="space-y-3">
            {CATEGORIES.map((c) => {
              const count = data.categories.find((x) => x.category === c.key)?.count ?? 0
              return (
                <li key={c.key} className="grid grid-cols-[130px_1fr_40px] items-center gap-3 text-sm">
                  <span className="flex items-center gap-2"><c.icon className="size-4 text-muted" /> {c.label}</span>
                  <div className="h-2.5 rounded-full bg-paper"><div className="h-full rounded-full bg-accent" style={{ width: `${(count / maxCat) * 100}%` }} /></div>
                  <span className="text-right font-semibold tabular-nums">{count}</span>
                </li>
              )
            })}
          </ul>
        </Card>
      </div>
    </>
  )
}

export { AdminAgents } from './AdminAgents'

export function AdminPlanRequests() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'Pending' | 'all'>('Pending')
  const [decide, setDecide] = useState<{ r: PlanRequest; approve: boolean } | null>(null)
  const [note, setNote] = useState('')
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'plan-requests', tab],
    queryFn: () => api.get<PlanRequest[]>(`/admin/plan-requests${qs({ status: tab === 'Pending' ? 'Pending' : undefined })}`),
  })
  const m = useMutation({
    mutationFn: () => api.post(`/admin/plan-requests/${decide!.r.id}/decide`, { approve: decide!.approve, note }),
    onSuccess: () => { setDecide(null); setNote(''); void qc.invalidateQueries({ queryKey: ['admin'] }) },
  })
  return (
    <>
      <PageHeader title="Plan requests" subtitle="Approve upgrades after checking the payment." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'Pending', label: 'Pending' }, { value: 'all', label: 'All' }]} />
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.length ? <Empty title="No requests" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Agency</th><th>Change</th><th>Payment</th><th>Note</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td className="text-xs whitespace-nowrap">{date(r.createdAt, true)}</td>
                  <td><AgencyCell a={r.user} /></td>
                  <td className="whitespace-nowrap">{PLAN_NAMES[r.currentPlan]} → <b>{PLAN_NAMES[r.requestedPlan]}</b>{r.requestedPlan !== 'Basic' && <Badge tone={r.cycle === 'Monthly' ? 'blue' : 'gray'} className="ml-1">{r.cycle === 'Monthly' ? 'Monthly' : 'Yearly'}</Badge>}</td>
                  <td>{r.paymentMode}{r.paymentReference && <span className="block font-mono text-xs">{r.paymentReference}</span>}</td>
                  <td className="max-w-48 text-xs">{r.note}{r.adminNote && <span className="block text-muted">Admin: {r.adminNote}</span>}</td>
                  <td><StatusBadge status={r.status} /></td>
                  <td>
                    {r.status === 'Pending' && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="success" onClick={() => setDecide({ r, approve: true })}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => setDecide({ r, approve: false })}>Reject</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {decide && (
        <Modal open onClose={() => setDecide(null)} title={`${decide.approve ? 'Approve' : 'Reject'} request: ${decide.r.user.agencyName}`} size="sm">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
            <p className="text-sm">{PLAN_NAMES[decide.r.currentPlan]} → <b>{PLAN_NAMES[decide.r.requestedPlan]}</b>{decide.approve && `, valid for 1 ${decide.r.cycle === 'Monthly' ? 'month' : 'year'}.`}</p>
            <Textarea label="Note to agent" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            <ErrorNote error={m.error} />
            <Button type="submit" className="w-full" variant={decide.approve ? 'success' : 'danger'} loading={m.isPending}>{decide.approve ? 'Approve' : 'Reject'}</Button>
          </form>
        </Modal>
      )}
    </>
  )
}

interface AdminInventoryRow {
  id: number; category: InventoryCategory; title: string; origin?: string; destination?: string; startDate?: string
  netPrice: number; currency: string; totalQuantity: number; availableQuantity: number; visibility: Visibility
  bookingMode: BookingMode; status: InventoryStatus; createdAt: string; seller: AgentSummary
}

export function AdminInventory() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<InventoryCategory | ''>('')
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'inventory', q, category],
    queryFn: () => api.get<AdminInventoryRow[]>(`/admin/inventory${qs({ q, category })}`),
  })
  const setStatus = useMutation({
    mutationFn: ({ id, status, reason }: { id: number; status: InventoryStatus; reason?: string }) => api.patch(`/admin/inventory/${id}/status`, { status, reason }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'inventory'] }),
  })
  return (
    <>
      <PageHeader title="Events" subtitle="All events across the platform. Pause anything that breaks the rules." />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search title or seller" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={category} onChange={(e) => setCategory(e.target.value as InventoryCategory)} aria-label="Category">
          <option value="">All categories</option>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </div>
      <ErrorNote error={error || setStatus.error} />
      {isLoading ? <Spinner /> : !data?.length ? <Empty title="No inventory" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Product</th><th>Seller</th><th className="text-right">Net</th><th className="text-right">Stock</th><th>Sharing</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.map((i) => (
                <tr key={i.id}>
                  <td className="min-w-56"><p className="font-semibold">{i.title}</p><p className="text-xs text-muted">{CATEGORY_MAP[i.category].label} · {date(i.startDate)}</p></td>
                  <td><AgencyCell a={i.seller} /></td>
                  <td className="text-right whitespace-nowrap tabular-nums">{money(i.netPrice, i.currency)}</td>
                  <td className="text-right tabular-nums">{i.availableQuantity}/{i.totalQuantity}</td>
                  <td className="text-xs">{VISIBILITY_LABELS[i.visibility]}<br /><span className="text-muted">{i.bookingMode}</span></td>
                  <td><StatusBadge status={i.status} /></td>
                  <td>
                    {i.status === 'Active'
                      ? <Button size="sm" variant="outline" onClick={async () => { const r = await promptBox(`Why pause "${i.title}"? The agency is told.`); if (r?.trim()) setStatus.mutate({ id: i.id, status: 'Paused', reason: r.trim() }) }}>Pause</Button>
                      : i.status === 'Paused' && <Button size="sm" variant="outline" onClick={() => setStatus.mutate({ id: i.id, status: 'Active', reason: `Checked by ${brandName()}` })}>Activate</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export function AdminBookings() {
  const [sp] = useSearchParams()
  const [q, setQ] = useState(sp.get('q') ?? '')
  const [status, setStatus] = useState<BookingStatus | ''>('')
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'bookings', q, status],
    queryFn: () => api.get<Booking[]>(`/admin/bookings${qs({ q, status })}`),
  })
  return (
    <>
      <PageHeader title="Bookings" subtitle="Every booking on the platform." />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search reference or product" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as BookingStatus)} aria-label="Status">
          <option value="">All statuses</option><option>Pending</option><option>Confirmed</option><option>Rejected</option><option>Cancelled</option>
        </select>
      </div>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : <AdminBookingTable bookings={data ?? []} />}
    </>
  )
}

/** Read-only view for admins: shows buyer and seller side by side. */
function AdminBookingTable({ bookings }: { bookings: Booking[] }) {
  const [edit, setEdit] = useState<number | null>(null)
  if (!bookings.length) return <Empty title="No bookings" />
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Reference</th><th>Product</th><th>Buyer</th><th>Seller</th><th className="text-right">Net + markup</th><th className="text-right">Total</th><th>Status</th><th /></tr></thead>
        <tbody>
          {bookings.map((b) => (
            <tr key={b.id}>
              <td className="font-mono text-xs font-semibold text-brand">{b.reference}<div className="font-sans font-normal text-muted">{date(b.createdAt)}</div></td>
              <td className="min-w-48">{b.inventoryTitle}<span className="block text-xs text-muted">{b.quantity} × · travel {date(b.travelDate)}</span></td>
              <td className="text-xs">{b.source === 'InHouse' ? <Badge tone="brand">In-house</Badge> : <>{b.buyer.agencyName} <PremiumBadge id={b.buyer.id} compact /></>}</td>
              <td className="text-xs">{b.seller.agencyName} <PremiumBadge id={b.seller.id} compact /></td>
              <td className="text-right text-xs whitespace-nowrap tabular-nums">{money(b.unitNet, b.currency)} + {money(b.unitMarkup, b.currency)}</td>
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{money(b.totalAmount, b.currency)}</td>
              <td><StatusBadge status={b.status} />{b.cancellationRequested && <Badge tone="red" className="mt-1">Cancel req.</Badge>}</td>
              <td className="text-right"><Button size="sm" variant="outline" onClick={() => setEdit(b.id)} aria-label={`View ${b.reference}`}>View</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && <AdminBookingData bookingId={edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

interface ContactRow { id: number; name: string; email: string; phone?: string; message: string; createdAt: string }

export function AdminSupport() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'tickets' | 'contacts'>('tickets')
  const [reply, setReply] = useState<Ticket | null>(null)
  const [text, setText] = useState('')
  const tickets = useQuery({ queryKey: ['admin', 'tickets'], queryFn: () => api.get<Ticket[]>('/admin/tickets') })
  const contacts = useQuery({ queryKey: ['admin', 'contacts'], queryFn: () => api.get<ContactRow[]>('/admin/contacts'), enabled: tab === 'contacts' })
  const m = useMutation({
    mutationFn: (close: boolean) => api.post(`/admin/tickets/${reply!.id}/reply`, { reply: text, close }),
    onSuccess: () => { setReply(null); setText(''); void qc.invalidateQueries({ queryKey: ['admin', 'tickets'] }) },
  })
  // Support answers from MP4's help (RAG, 30 Nov 2026): a draft reply from the help articles, and a good reply kept for the next agency.
  const draft = useMutation({ mutationFn: (id: number) => api.get<{ answer: string; confident: boolean; sources: { title: string }[] }>(`/admin/knowledge/draft?ticketId=${id}`),
    onSuccess: (d) => setText(d.answer + (d.sources.length ? `\n\nFrom our help: ${d.sources.map((x) => x.title).join(' · ')}` : '')) })
  const keep = useMutation({ mutationFn: (id: number) => api.post(`/admin/knowledge/from-ticket/${id}`) })
  return (
    <>
      <PageHeader title="Support & contact" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'tickets', label: 'Agent tickets' }, { value: 'contacts', label: 'Website enquiries' }]} />
      {tab === 'tickets' ? (
        tickets.isLoading ? <Spinner /> : !tickets.data?.length ? <Empty title="No tickets" /> : (
          <div className="space-y-3">
            {tickets.data.map((t) => (
              <div key={t.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><p className="font-semibold">{t.subject}</p><p className="text-xs text-muted">#{t.id} · {t.user.agencyName} <PremiumBadge id={t.user.id} /> · {date(t.createdAt, true)}{t.bookingReference && ` · ${t.bookingReference}`}</p></div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={t.status === 'Approved' ? 'Closed' : 'Open'} />
                    <Button size="sm" variant="outline" onClick={() => { setReply(t); setText(t.reply ?? '') }}>Reply</Button>
                  </div>
                </div>
                <p className="mt-2 text-sm whitespace-pre-line">{t.message}</p>
                {t.reply && <p className="mt-2 rounded-lg bg-brand-light p-2 text-sm whitespace-pre-line">{t.reply}</p>}
                {t.reply && <button type="button" className="mt-1 text-xs font-semibold text-brand" onClick={() => keep.mutate(t.id)} data-kb-keep={t.id}>{keep.isSuccess && keep.variables === t.id ? 'Added to the help ✓' : 'Add to the help (answers the next agency at once)'}</button>}
              </div>
            ))}
          </div>
        )
      ) : contacts.isLoading ? <Spinner /> : !contacts.data?.length ? <Empty title="No enquiries" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>From</th><th>Message</th></tr></thead>
            <tbody>
              {contacts.data.map((c) => (
                <tr key={c.id}>
                  <td className="text-xs whitespace-nowrap">{date(c.createdAt, true)}</td>
                  <td className="text-xs"><b>{c.name}</b><br /><a href={`mailto:${c.email}`} className="text-brand">{c.email}</a>{c.phone && <><br />{c.phone}</>}</td>
                  <td className="text-sm whitespace-pre-line">{c.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {reply && (
        <Modal open onClose={() => setReply(null)} title={`Reply to #${reply.id}`}>
          <div className="space-y-4">
            <p className="rounded-lg bg-paper p-3 text-sm whitespace-pre-line">{reply.message}</p>
            <Textarea label="Reply" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
            <Button size="sm" variant="outline" onClick={() => draft.mutate(reply.id)} loading={draft.isPending} data-kb-draft>✨ Draft from our help</Button>
            {draft.data && !draft.data.confident && <p className="text-xs text-amber-700">The help doesn't fully cover this: check the draft before sending.</p>}
            <ErrorNote error={m.error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => m.mutate(false)} loading={m.isPending} disabled={!text.trim()}>Save reply</Button>
              <Button onClick={() => m.mutate(true)} loading={m.isPending} disabled={!text.trim()}>Reply & close</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function AgencyCell({ a }: { a: AgentSummary }) {
  return <div className="text-xs"><p className="font-semibold text-ink">{a.agencyName}</p><p className="text-muted">{a.city} · {PLAN_NAMES[a.plan]}</p></div>
}


interface PlanPriceRow { tier: PlanTier; name: string; amountPerYear: number; amountPerMonth: number }

export function AdminPlanPricing() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'plan-prices'], queryFn: () => api.get<PlanPriceRow[]>('/admin/plan-prices') })
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const save = useMutation({
    mutationFn: () => api.put('/admin/plan-prices', { prices: (data ?? []).map((p) => ({ tier: p.tier, name: p.name, amountPerYear: Number(edits[p.tier] ?? p.amountPerYear), amountPerMonth: Number(edits[`m.${p.tier}`] ?? p.amountPerMonth) })) }),
    onSuccess: () => { setSaved(true); setEdits({}); void qc.invalidateQueries({ queryKey: ['admin', 'plan-prices'] }); void qc.invalidateQueries({ queryKey: ['plans'] }) },
  })
  if (isLoading || !data) return <Spinner />
  return (
    <>
      <PageHeader title="Plan pricing" subtitle="Monthly and yearly price for each plan. Agents pay this online; 0 means that option can't be bought online (yearly 0 = price on request, monthly 0 = yearly only)." />
      <Card className="max-w-2xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate() }}>
          <div className="grid grid-cols-[1fr_160px_160px] gap-3 text-xs font-semibold text-muted uppercase"><span>Plan</span><span>Monthly (₹)</span><span>Yearly (₹)</span></div>
          {data.map((p, i) => (
            <div key={p.tier} className="grid grid-cols-[1fr_160px_160px] items-center gap-3">
              <div><span className="text-xs font-semibold text-accent">Level {i + 1}</span><p className="font-semibold">{p.name}</p></div>
              <Input type="number" min={0} step="1" aria-label={`${p.name} monthly price`} value={edits[`m.${p.tier}`] ?? String(p.amountPerMonth)} onChange={(e) => setEdits({ ...edits, [`m.${p.tier}`]: e.target.value })} hint="per month" />
              <Input type="number" min={0} step="1" aria-label={`${p.name} price`} value={edits[p.tier] ?? String(p.amountPerYear)} onChange={(e) => setEdits({ ...edits, [p.tier]: e.target.value })} hint="per year" />
            </div>
          ))}
          <ErrorNote error={save.error} />
          {saved && <Notice tone="green">Prices saved.</Notice>}
          <Button type="submit" loading={save.isPending}>Save prices</Button>
        </form>
      </Card>
      <PlanNamesCard />
      <GraceSettings />
    </>
  )
}

/** Plan names (EventGaruda, 12 Dec 2026: "one ladder, event wording"): the 5 levels keep their rules, admin picks the names people see. */
function PlanNamesCard() {
  const qc = useQueryClient()
  type Row = { tier: PlanTier; name: string; default: string }
  const q = useQuery({ queryKey: ['admin', 'plan-names'], queryFn: () => api.get<Row[]>('/admin/plan-prices/names') })
  const [edits, setEdits] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: () => api.put<{ rows: Row[] }>('/admin/plan-prices/names', Object.fromEntries((q.data ?? []).map((r) => [r.tier, edits[r.tier] ?? r.name]))),
    onSuccess: (v) => { qc.setQueryData(['admin', 'plan-names'], v.rows); setEdits({}); void qc.invalidateQueries({ queryKey: ['brand'] }); void qc.invalidateQueries({ queryKey: ['admin', 'plan-prices'] }); void qc.invalidateQueries({ queryKey: ['plans'] }) },
  })
  if (!q.data) return <Spinner />
  return (
    <Card className="max-w-2xl" title="Plan names">
      <form className="space-y-3" data-plan-names onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <p className="text-sm text-muted">The names agencies see on every screen, email and help page. Each level still includes everything below it; only the name changes.</p>
        {q.data.map((r, i) => (
          <div key={r.tier} className="grid grid-cols-[6rem_1fr] items-center gap-3">
            <span className="text-xs font-semibold text-accent">Level {i + 1}{i === 0 ? ' (free)' : ''}</span>
            <Input aria-label={`Level ${i + 1} name`} maxLength={30} placeholder={r.default} value={edits[r.tier] ?? r.name} onChange={(e) => setEdits({ ...edits, [r.tier]: e.target.value })} data-plan-name={r.tier} />
          </div>
        ))}
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending} disabled={Object.keys(edits).length === 0}>Save names</Button>
      </form>
    </Card>
  )
}

/** Payments & payouts (owner, 28 Nov 2026: "screen difficult, if someone tried, pending also not getting information on notification, also
 * screen important goes last"): what needs action first (tiles + tabs with counts), payments started but not finished / failed in their own
 * tab, settings last in their own tab. */
interface PayMoney { currency: string; amount: number; count: number }
interface PaySummary {
  payoutsDue: number; payoutsDueAmounts: PayMoney[]; notCompleted: number; failedWeek: number; paidToday: number; paidTodayAmounts: PayMoney[]; manualNeedsMp4: number
  settings: { enabled: boolean; minutes: number; alertPayer: boolean; alertAdmins: boolean; autoCheck: boolean; autoCheckHours: number }
}
type PayTab = 'payouts' | 'attempts' | 'all' | 'manual' | 'forecast' | 'settings'
const moneyList = (l: PayMoney[]) => l.length ? l.map((x) => money(x.amount, x.currency)).join(' + ') : '—'
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - parseServerDate(iso).getTime()) / 60000)); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }

export function AdminPayments() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as PayTab) || 'payouts'
  const setTab = (t: PayTab) => setParams((p) => { p.set('tab', t); return p }, { replace: true })
  const [payout, setPayout] = useState<Payment | null>(null)
  const [ref, setRef] = useState('')
  const sum = useQuery({ queryKey: ['admin', 'payments', 'summary'], queryFn: () => api.get<PaySummary>('/admin/payments/summary'), refetchInterval: 60_000 })
  const listTab = tab === 'payouts' || tab === 'attempts' || tab === 'all'
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'payments', tab],
    enabled: listTab,
    queryFn: () => api.get<Payment[]>(`/admin/payments${qs({ payout: tab === 'payouts' ? ('Pending' as PayoutStatus) : undefined, attempts: tab === 'attempts' ? 'true' : undefined })}`),
    refetchInterval: 60_000,
  })
  const m = useMutation({
    mutationFn: () => api.post(`/admin/payments/${payout!.id}/payout`, { reference: ref }),
    onSuccess: () => { setPayout(null); setRef(''); void qc.invalidateQueries({ queryKey: ['admin', 'payments'] }) },
  })
  const [checkResult, setCheckResult] = useState<Record<number, string>>({})
  const check = useMutation({
    mutationFn: (id: number) => api.post<{ paid: boolean; status: string; message: string }>(`/admin/payments/${id}/check`),
    onSuccess: (r, id) => { setCheckResult((x) => ({ ...x, [id]: r.status })); void qc.invalidateQueries({ queryKey: ['admin', 'payments'] }) },
  })
  const CheckBtn = ({ p }: { p: Payment }) => p.status === 'Paid' || !(p.provider === 'Razorpay' || p.provider === 'Paytm') ? null : (
    <span className="mt-1 block">
      <Button size="sm" variant="outline" data-pay-check={p.id} loading={check.isPending && check.variables === p.id} onClick={() => check.mutate(p.id)}>Check with {p.provider}</Button>
      {checkResult[p.id] && <span className="mt-1 block max-w-56 text-xs text-muted" data-pay-check-result={p.id}>{checkResult[p.id]}</span>}
    </span>
  )
  const s = sum.data
  const Tile =({ t, label, value, sub, tone }: { t: PayTab; label: string; value: ReactNode; sub?: ReactNode; tone: 'red' | 'amber' | 'green' | 'gray' }) => (
    <button type="button" onClick={() => setTab(t)} data-pay-tile={t}
      className={`card hx-lift p-4 text-left transition ${tab === t ? 'ring-2 ring-brand' : ''} ${tone === 'red' ? 'border-l-4 border-l-red-500' : tone === 'amber' ? 'border-l-4 border-l-amber-500' : tone === 'green' ? 'border-l-4 border-l-emerald-500' : ''}`}>
      <p className="text-xs font-semibold text-muted uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </button>
  )
  return (
    <>
      <PageHeader title="Payments & payouts" subtitle="What needs action first: money to pass on to sellers, payments that didn't go through, then all payments. Settings are on the last tab." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" data-pay-summary>
        <Tile t="payouts" label="Payouts due" value={s?.payoutsDue ?? '…'} sub={s ? moneyList(s.payoutsDueAmounts) : undefined} tone={s?.payoutsDue ? 'red' : 'gray'} />
        <Tile t="attempts" label="Didn't go through (7 days)" value={s ? s.notCompleted + s.failedWeek : '…'} sub={s ? `${s.notCompleted} not finished · ${s.failedWeek} failed` : undefined} tone={s && s.notCompleted + s.failedWeek ? 'amber' : 'gray'} />
        <Tile t="all" label="Paid today" value={s?.paidToday ?? '…'} sub={s ? moneyList(s.paidTodayAmounts) : undefined} tone="green" />
        <Tile t="manual" label="Manual payments disputed / late" value={s?.manualNeedsMp4 ?? '…'} sub={`Between the agencies; ${brandName()} follows`} tone={s?.manualNeedsMp4 ? 'amber' : 'gray'} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'payouts', label: `Payouts due${s?.payoutsDue ? ` (${s.payoutsDue})` : ''}` },
        { value: 'attempts', label: `Didn't go through${s && s.notCompleted + s.failedWeek ? ` (${s.notCompleted + s.failedWeek})` : ''}` },
        { value: 'all', label: 'All payments' },
        { value: 'manual', label: 'Manual payments' },
        { value: 'forecast', label: `${brandName()} cash forecast` },
        { value: 'settings', label: 'Settings' },
      ]} />
      <div className="mt-4">
        {tab === 'attempts' && s && (
          <p className="mb-3 text-sm text-muted" data-pay-attempt-note>
            Payments started on {brandName()}'s gateway and not finished after {s.settings.minutes} minutes, or failed.{' '}
            {s.settings.enabled ? <>Each one is told once: {s.settings.alertPayer ? 'the agency (how to try again)' : ''}{s.settings.alertPayer && s.settings.alertAdmins ? ' and ' : ''}{s.settings.alertAdmins ? `${brandName()} admins (bell)` : ''}. Change it on Settings.</> : 'Alerts are switched off on Settings.'}{' '}
            {s.settings.autoCheck ? <>Unfinished payments of the last {s.settings.autoCheckHours} h are also <b>checked with the gateway every 5 minutes</b> and completed when paid.</> : 'The automatic gateway check is off.'} Use <b>Check with Razorpay</b> on a row to ask now.
          </p>
        )}
        {listTab && (<>
          <ErrorNote error={error} />
          {isLoading ? <Spinner /> : !data?.length ? <Empty title={tab === 'payouts' ? 'No payouts due' : tab === 'attempts' ? 'Every payment went through' : 'No payments yet'} /> : (<>
            <div className="card divide-y divide-line overflow-hidden md:hidden" data-pay-cards>
              {data.map((p) => (
                <div key={p.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="font-semibold">{p.payer.agencyName}</p><p className="text-xs text-muted">{p.what ?? p.purpose}{p.payee ? ` → ${p.payee.agencyName}` : ''}</p></div>
                    <p className="font-semibold tabular-nums">{money(p.amount, p.currency)}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><PayState p={p} /><span className="text-muted">{date(p.paidAt ?? p.createdAt, true)}</span></div>
                  <CheckBtn p={p} />
                  {p.payoutStatus === 'Pending' && <Button size="sm" className="mt-2" onClick={() => setPayout(p)}>Mark paid out</Button>}
                </div>
              ))}
            </div>
            <div className="table-wrap max-md:hidden">
              <table className="table" data-pay-table>
                <thead><tr><th>Date</th><th>Paid by</th><th>For</th><th className="text-right">Amount</th><th>Gateway ref</th><th>Status</th><th>Payout</th></tr></thead>
                <tbody>
                  {data.map((p) => (
                    <tr key={p.id}>
                      <td className="text-xs whitespace-nowrap">{date(p.paidAt ?? p.createdAt, true)}{p.status !== 'Paid' && <span className="block text-muted">{ago(p.createdAt)}</span>}</td>
                      <td><AgencyCell a={p.payer} /></td>
                      <td className="text-sm">{p.purpose === 'PlanUpgrade' ? `${PLAN_NAMES[p.planTier!]} plan` : p.purpose === 'WalletTopUp' ? 'Price-service wallet top-up' : p.purpose === 'ServiceBill' ? 'Price-service bill' : p.purpose === 'BookingPayment' ? <>Booking <span className="font-mono">{p.bookingReference}</span> to <b>{p.payee?.agencyName}</b></> : p.purpose === 'CreditSettlement' ? <>Credit settlement to <b>{p.payee?.agencyName}</b></> : (p.what ?? p.purpose)}</td>
                      <td className="text-right font-semibold tabular-nums">{money(p.amount, p.currency)}</td>
                      <td className="font-mono text-xs">{p.gatewayPaymentId ?? p.gatewayOrderId}<span className="block font-sans text-muted">{p.provider}</span></td>
                      <td><PayState p={p} /><CheckBtn p={p} /></td>
                      <td>
                        {p.payoutStatus === 'Pending' && <Button size="sm" onClick={() => setPayout(p)}>Mark paid out</Button>}
                        {p.payoutStatus === 'Settled' && <span className="text-xs"><Badge tone="green">Settled</Badge><span className="block font-mono text-muted">{p.payoutReference}</span></span>}
                        {p.payoutStatus === 'NotApplicable' && <span className="text-xs text-muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>)}
        </>)}
        {tab === 'manual' && <ManualPayList />}
        {tab === 'forecast' && <CashFlowView admin />}
        {tab === 'settings' && (<>
          {s && <AttemptSettings s={s.settings} />}
          <PayFollowSettings />
          <ManualPaySettings />
          <div className="mt-6"><CollectionCard /></div>
          <OcrCard />
        </>)}
      </div>
      {payout && (
        <Modal open onClose={() => setPayout(null)} title={`Payout to ${payout.payee?.agencyName}`} size="sm">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
            <Notice>Transfer <b>{money(payout.amount, payout.currency)}</b> to {payout.payee?.agencyName}, then record the bank reference here. The seller is notified.</Notice>
            <Input label="Bank transfer reference" value={ref} onChange={(e) => setRef(e.target.value)} required />
            <ErrorNote error={m.error} />
            <Button type="submit" className="w-full" loading={m.isPending}>Mark as paid out</Button>
          </form>
        </Modal>
      )}
    </>
  )
}

function PayState({ p }: { p: Payment }) {
  if (p.status === 'Paid') return <StatusBadge status="Confirmed" />
  if (p.status === 'Failed') return <span className="text-xs"><Badge tone="red">Failed</Badge>{p.failureReason && <span className="block text-muted">{p.failureReason}</span>}</span>
  return <Badge tone="amber">Not finished</Badge>
}

/** Who is told about a payment that didn't go through, and after how long. */
function AttemptSettings({ s }: { s: PaySummary['settings'] }) {
  const qc = useQueryClient()
  const [v, setV] = useState(s)
  const save = useMutation({ mutationFn: () => api.put('/admin/payments/attempt-settings', v), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'payments', 'summary'] }) })
  return (
    <Card title="Payments that didn't go through" className="mb-6">
      <div className="grid gap-3 p-5 md:grid-cols-2" data-attempt-settings>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} /><span><b>Tell people about them</b><span className="block text-xs text-muted">Each payment once, when it failed or wasn't finished in time.</span></span></label>
        <Input label="Not finished after (minutes)" type="number" min={5} max={1440} value={v.minutes} onChange={(e) => setV({ ...v, minutes: Math.max(5, Number(e.target.value) || 15) })} />
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={v.alertPayer} onChange={(e) => setV({ ...v, alertPayer: e.target.checked })} /><span><b>The agency that paid</b><span className="block text-xs text-muted">Bell + email: nothing is marked paid, how to try again, what to do if money was taken.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={v.alertAdmins} onChange={(e) => setV({ ...v, alertAdmins: e.target.checked })} /><span><b>{brandName()} admins</b><span className="block text-xs text-muted">Bell; by email in the admin digest (Email & alerts → Protection).</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={v.autoCheck} onChange={(e) => setV({ ...v, autoCheck: e.target.checked })} data-auto-check /><span><b>Check with the gateway by itself</b><span className="block text-xs text-muted">Every 5 minutes, unfinished payments are asked at Razorpay / Paytm; paid ones are completed (plan, bill, booking…) even when the browser was closed.</span></span></label>
        <Input label="Check payments of the last (hours)" type="number" min={1} max={72} value={v.autoCheckHours} onChange={(e) => setV({ ...v, autoCheckHours: Math.min(72, Math.max(1, Number(e.target.value) || 24)) })} />
        <div className="md:col-span-2"><Button size="sm" onClick={() => save.mutate()} loading={save.isPending}>Save</Button><ErrorNote error={save.error} /></div>
      </div>
    </Card>
  )
}

function GraceSettings() {
  const q = useQuery({ queryKey: ['admin', 'subs-settings'], queryFn: () => api.get<{ graceDays: number }>('/admin/subscriptions/settings') })
  const [days, setDays] = useState<string | null>(null)
  const save = useMutation({ mutationFn: () => api.put('/admin/subscriptions/settings', { graceDays: Number(days) }), onSuccess: () => setDays(null) })
  if (!q.data) return null
  return (
    <Card className="mt-5 max-w-xl" title="Expiry & upgrades">
      <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-muted">
        <li>Upgrades run one year from the day of the upgrade. Unused days of the old plan (and of add-ons the new plan includes) are deducted from the price.</li>
        <li>Agents are reminded 30, 7 and 1 day(s) before their plan ends; add-ons 3 and 1 day(s) before.</li>
        <li>After the grace period an unpaid account drops to {planName('Basic')} and its listings are paused (not deleted). They come back when the agent renews.</li>
      </ul>
      <div className="flex items-end gap-3">
        <Input label="Grace period after expiry (days)" type="number" min={0} max={90} className="w-48" value={days ?? String(q.data.graceDays)} onChange={(e) => setDays(e.target.value)} />
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={days == null}>Save</Button>
      </div>
      <ErrorNote error={save.error} />
    </Card>
  )
}

interface CollectionSettings { plansOnlineOnly: boolean; feesOnlineOnly: boolean; autoRenew: boolean; reminderDays: number }
interface AutoRenewRow { id: number; plan: string; cycle: string; amount: number; status: string; provider: string; startsAt: string; lastChargedAt?: string | null; charges: number; agency?: string | null }

/** How MP4 collects its own money: online only (plans, fees), auto-renew, and the plans on auto-renew. */
function CollectionCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'collection'], queryFn: () => api.get<CollectionSettings>('/admin/payments/collection') })
  const cfg = useQuery({ queryKey: ['payments', 'config'], queryFn: () => api.get<{ enabled: boolean; provider: string }>('/payments/config') })
  const ar = useQuery({ queryKey: ['admin', 'autorenewals'], queryFn: () => api.get<AutoRenewRow[]>('/admin/payments/autorenewals') })
  const save = useMutation({ mutationFn: (v: CollectionSettings) => api.put('/admin/payments/collection', v), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'collection'] }) })
  const sim = useMutation({ mutationFn: (id: number) => api.post(`/admin/payments/autorenewals/${id}/simulate-charge`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'autorenewals'] }) })
  const s = q.data
  if (!s) return null
  const T = ({ k, label, hint }: { k: 'plansOnlineOnly' | 'feesOnlineOnly' | 'autoRenew'; label: string; hint: string }) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={s[k]} onChange={(e) => save.mutate({ ...s, [k]: e.target.checked })} /><span><b>{label}</b><span className="block text-xs text-muted">{hint}</span></span></label>
  )
  return (
    <Card title={`How ${brandName()} collects its money`} className="mb-5">
      <p className="mb-3 text-sm">Gateway: <b>{cfg.data?.enabled ? cfg.data.provider : 'not set up'}</b>{!cfg.data?.enabled && <span className="text-amber-800"> · Until the gateway is set up, agencies can still pay offline.</span>}</p>
      <div className="grid gap-3 md:grid-cols-3">
        <T k="plansOnlineOnly" label="Plans: online only" hint="Upgrades and renewals are paid through the gateway. No offline requests." />
        <T k="feesOnlineOnly" label="Platform fees: online only" hint="Bills are paid through the gateway; admin cannot mark them paid offline (waive instead)." />
        <T k="autoRenew" label="Offer auto-renew" hint="Card / UPI AutoPay mandate renews plans automatically (Razorpay)." />
      </div>
      <ErrorNote error={save.error} />
      {!!ar.data?.length && (
        <div className="mt-4 overflow-x-auto">
          <p className="label">Plans on auto-renew</p>
          <table className="table">
            <thead><tr><th>Agency</th><th>Plan</th><th className="text-right">Amount</th><th>Status</th><th>Next / last</th><th /></tr></thead>
            <tbody>{ar.data.map((r) => (
              <tr key={r.id}><td>{r.agency}</td><td>{r.plan} · {r.cycle.toLowerCase()}</td><td className="text-right">{money(r.amount)}</td>
                <td><Badge tone={r.status === 'Active' ? 'green' : r.status === 'Halted' ? 'red' : 'gray'}>{r.status}</Badge></td>
                <td className="text-xs">{r.lastChargedAt ? `Last ${date(r.lastChargedAt)} (${r.charges})` : `First ${date(r.startsAt)}`}</td>
                <td className="text-right">{r.provider === 'Simulated' && r.status === 'Active' && <Button size="sm" variant="outline" loading={sim.isPending} onClick={() => sim.mutate(r.id)}>Simulate renewal</Button>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

interface OcrSettings { enabled: boolean; pricePerScan: number; freeScansPerMonth: Record<string, number>; plans: Record<string, boolean>; dailyLimit: number; monthlyLimit: number; blockedAgencies: number[]; allowOwnKey: boolean }
interface OcrUsage { id: number; agency: string; docType: string; context: string; success: boolean; amount: number; coveredBy: string; createdAt: string }
const OCR_PLANS = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi'] as const

/** Document scanner (OCR) as a paid add-on: on / off, price per scan, free scans and access per plan, limits, blocked agencies, usage. */
function OcrCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ocr'], queryFn: () => api.get<{ settings: OcrSettings; provider: string }>('/admin/ocr/settings') })
  const usage = useQuery({ queryKey: ['admin', 'ocr', 'usage'], queryFn: () => api.get<OcrUsage[]>('/admin/ocr/usage') })
  const agents = useQuery({ queryKey: ['admin', 'agents', 'ocr'], queryFn: () => api.get<{ items: { id: number; agencyName: string; role?: string }[] }>('/admin/users?pageSize=200') })
  const [s, setS] = useState<OcrSettings | null>(null)
  const [saved, setSaved] = useState(false)
  const v = s ?? q.data?.settings
  const save = useMutation({ mutationFn: (x: OcrSettings) => api.put<OcrSettings>('/admin/ocr/settings', x), onSuccess: (r) => { setS(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'ocr'] }) } })
  if (!v) return null
  const set = (p: Partial<OcrSettings>) => { setSaved(false); setS({ ...v, ...p }) }
  const list = (agents.data?.items ?? []).filter((a) => a.role !== 'Admin')
  return (
    <Card title="Document scanner (OCR) add-on" className="mb-5">
      <p className="mb-3 text-sm">Engine: <b>{q.data?.provider || 'not set up'}</b> (key in Admin → Keys & Gateways). Reads passports and PAN cards, only on visa applications and booking guests. Images are not stored. Successful scans are charged from the agency's prepaid wallet after its free scans.</p>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><b>Scanner switched on</b></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={v.allowOwnKey} onChange={(e) => set({ allowOwnKey: e.target.checked })} /><span><b>Agencies may use their own Gemini key</b><span className="block text-xs text-muted">Their scans then run on their key, not charged by {brandName()}. Limits still apply.</span></span></label>
          <Input label="Price per scan (INR)" type="number" min={0} value={v.pricePerScan} onChange={(e) => set({ pricePerScan: Number(e.target.value) || 0 })} />
          <Input label="Scans per day per agency" type="number" min={1} value={v.dailyLimit} onChange={(e) => set({ dailyLimit: Number(e.target.value) || 1 })} />
          <Input label="Scans per month per agency" type="number" min={1} value={v.monthlyLimit} onChange={(e) => set({ monthlyLimit: Number(e.target.value) || 1 })} />
        </div>
        <div className="md:col-span-2">
          <table className="table text-sm">
            <thead><tr><th>Plan</th><th>Can use</th><th>Free scans / month</th></tr></thead>
            <tbody>{OCR_PLANS.map((p) => (
              <tr key={p}><td>{PLAN_NAMES[p as keyof typeof PLAN_NAMES] ?? p}</td>
                <td><input type="checkbox" className="accent-brand" checked={!!v.plans[p]} onChange={(e) => set({ plans: { ...v.plans, [p]: e.target.checked } })} /></td>
                <td><input className="input w-24 py-1" type="number" min={0} value={v.freeScansPerMonth[p] ?? 0} onChange={(e) => set({ freeScansPerMonth: { ...v.freeScansPerMonth, [p]: Number(e.target.value) || 0 } })} /></td></tr>
            ))}</tbody>
          </table>
          <div className="mt-3"><span className="label">Blocked agencies (misuse)</span>
            <div className="flex flex-wrap items-center gap-2">
              {v.blockedAgencies.map((id) => <Badge key={id} tone="red">{list.find((a) => a.id === id)?.agencyName ?? `#${id}`} <button type="button" className="ml-1" onClick={() => set({ blockedAgencies: v.blockedAgencies.filter((x) => x !== id) })} aria-label="Unblock">×</button></Badge>)}
              <select className="input w-56 py-1 text-sm" value="" onChange={(e) => e.target.value && set({ blockedAgencies: [...v.blockedAgencies, Number(e.target.value)] })} aria-label="Block an agency">
                <option value="">Block an agency…</option>{list.filter((a) => !v.blockedAgencies.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.agencyName}</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-3"><Button size="sm" loading={save.isPending} onClick={() => save.mutate(v)}>Save</Button>{saved && <span className="text-sm text-green-700">Saved.</span>}<ErrorNote error={save.error} /></div>
      {!!usage.data?.length && (
        <div className="mt-4 overflow-x-auto"><p className="label">Recent scans</p>
          <table className="table text-sm"><thead><tr><th>When</th><th>Agency</th><th>Document</th><th>For</th><th>Result</th><th className="text-right">Charged</th></tr></thead>
            <tbody>{usage.data.slice(0, 50).map((u) => (
              <tr key={u.id}><td className="text-xs whitespace-nowrap">{date(u.createdAt, true)}</td><td>{u.agency}</td><td>{u.docType === 'PanCard' ? 'PAN card' : 'Passport'}</td><td>{u.context === 'visa' ? 'Visa application' : 'Booking'}</td>
                <td><Badge tone={u.success ? 'green' : 'gray'}>{u.success ? 'Read' : 'Failed'}</Badge></td><td className="text-right">{u.amount > 0 ? money(u.amount) : u.coveredBy}</td></tr>
            ))}</tbody></table>
        </div>
      )}
    </Card>
  )
}



