import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../../lib/categories'
import { dateTime, money } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Select, Spinner, Tabs } from '../../components/ui'

interface Settings { enabled: boolean; fee: number; feeByCategory: Record<string, number>; expiryHours: number; maxExpiryHours: number; maxInTalks: number; dailyCap: number
  maxOpenByPlan: Record<string, number>; minSupplierPlan: string; maxQuoteHours: number; blockedAgencyIds: number[] }
interface Row { id: number; reference: string; category: string; title: string; origin?: string | null; destination?: string | null; status: string; expiresAt: string; sentTo: number
  feeAmount: number; feeStatus: string; bookingReference?: string | null; createdAt: string; buyer?: string | null; offers: { id: number; supplier: string; status: string; price: number; currency: string }[] }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

/** Admin → Marketplace → Product requests: the rules (fee, expiry, limits, who receives) and every request. */
export default function AdminProductRequests() {
  const [tab, setTab] = useState('list')
  return (
    <div>
      <PageHeader title="Product requests" subtitle="Buyers ask opted-in suppliers for any (customised) product; the chosen offer becomes a booking. The buyer's small fee is held and charged only when the booking is confirmed." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'list', label: 'Requests' }, { value: 'settings', label: 'Rules & fee' }]} />
      {tab === 'list' ? <List /> : <SettingsCard />}
    </div>
  )
}

function List() {
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['admin', 'preq', status], queryFn: () => api.get<Row[]>(`/admin/product-requests${status ? `?status=${status}` : ''}`) })
  return (
    <div>
      <div className="mb-3 w-48"><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All</option>{['Open', 'Deal', 'Expired', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No product requests yet" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Request</th><th>Buyer</th><th>Sent to</th><th>Offers</th><th>Status</th><th>Fee</th><th>Raised</th></tr></thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.id}>
                  <td><p className="font-semibold">{r.reference} · {r.title}</p><p className="text-xs text-muted">{CATEGORY_MAP[r.category as keyof typeof CATEGORY_MAP]?.label} · {[r.origin, r.destination].filter(Boolean).join(' → ')}</p></td>
                  <td>{r.buyer}</td>
                  <td>{r.sentTo}</td>
                  <td className="text-sm">{r.offers.length === 0 ? '-' : r.offers.map((o) => <div key={o.id}>{o.supplier}: {o.status === 'Declined' ? 'declined' : `${money(o.price, o.currency)} (${o.status})`}</div>)}</td>
                  <td><Badge tone={r.status === 'Deal' ? 'green' : r.status === 'Open' ? 'brand' : 'gray'}>{r.status}</Badge>{r.bookingReference && <p className="text-xs text-muted">{r.bookingReference}</p>}</td>
                  <td className="text-sm">{r.feeAmount > 0 ? `${money(r.feeAmount, 'INR')} ${r.feeStatus.toLowerCase()}` : '-'}</td>
                  <td className="text-sm whitespace-nowrap">{dateTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function SettingsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'preq-settings'], queryFn: () => api.get<Settings>('/admin/product-requests/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [blocked, setBlocked] = useState('')
  useEffect(() => { if (q.data && !s) { setS(q.data); setBlocked(q.data.blockedAgencyIds.join(', ')) } }, [q.data, s])
  const save = useMutation({
    mutationFn: () => api.put<Settings>('/admin/product-requests/settings', { ...s, blockedAgencyIds: blocked.split(/[,\s]+/).map(Number).filter((n) => n > 0) }),
    onSuccess: (d) => { setS(d); void qc.invalidateQueries({ queryKey: ['admin', 'preq-settings'] }) },
  })
  if (!s) return <Spinner />
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) })
  return (
    <div className="space-y-4">
      <Card title="Requests" action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Save className="size-4" /> Save</Button>}>
        <label className="mb-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Agencies can raise product requests</label>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Input label="Fee (₹, 0 = free)" type="number" min={0} value={s.fee} onChange={num('fee')} hint="Held from the wallet; charged only when the booking is confirmed." />
          <Input label="Requests run for (h)" type="number" min={1} value={s.expiryHours} onChange={num('expiryHours')} />
          <Input label="Buyer may choose up to (h)" type="number" min={1} value={s.maxExpiryHours} onChange={num('maxExpiryHours')} />
          <Input label="Suppliers in talks at once" type="number" min={1} value={s.maxInTalks} onChange={num('maxInTalks')} />
          <Input label="Requests per 24 h (0 = no cap)" type="number" min={0} value={s.dailyCap} onChange={num('dailyCap')} />
          <Input label="Offer valid up to (h)" type="number" min={1} value={s.maxQuoteHours} onChange={num('maxQuoteHours')} />
        </div>
      </Card>
      <Card title="Open requests per plan (0 = can't raise)">
        <div className="grid gap-3 sm:grid-cols-5">
          {PLANS.map(([k, l]) => <Input key={k} label={l} type="number" min={0} value={s.maxOpenByPlan[k] ?? 0} onChange={(e) => setS({ ...s, maxOpenByPlan: { ...s.maxOpenByPlan, [k]: Number(e.target.value) } })} />)}
        </div>
      </Card>
      <Card title="Fee per product (empty = the fee above)">
        <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {CATEGORIES.map((c) => (
            <Input key={c.key} label={c.label} type="number" min={0} value={s.feeByCategory[c.key] ?? ''} placeholder={String(s.fee)}
              onChange={(e) => { const v = e.target.value; const next = { ...s.feeByCategory }; if (v === '') delete next[c.key]; else next[c.key] = Number(v); setS({ ...s, feeByCategory: next }) }} />
          ))}
        </div>
      </Card>
      <Card title="Who receives requests">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Suppliers from plan" value={s.minSupplierPlan} onChange={(e) => setS({ ...s, minSupplierPlan: e.target.value })}>{PLANS.map(([k, l]) => <option key={k} value={k}>{l} and higher</option>)}</Select>
          <Input label="Blocked agencies (IDs, comma separated)" value={blocked} onChange={(e) => setBlocked(e.target.value)} hint="Blocked agencies can neither raise nor receive requests." />
        </div>
        <Notice>Suppliers opt in themselves (Product requests → Requests for me) and choose their products and places.</Notice>
      </Card>
      <ErrorNote error={save.error} />
    </div>
  )
}
