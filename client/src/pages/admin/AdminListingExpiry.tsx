// Listing expiry + stop sale before travel (owner, 27 Nov 2026: "if its expired date or near to expiry need alert ..need restrict some date
// or time before sale..after that alert and remove"; chose admin default per product + seller per listing, alerts N days before (7 and 1),
// expired = off sale until the dates are extended, date-wise listings close each date on its own). Server: Infrastructure/ListingExpiry.cs.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { date, dateTime } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { CATEGORIES } from '../../lib/categories'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Spinner } from '../../components/ui'
import { CUTOFF_CHOICES, hoursLabel } from '../../components/ListingExpiry'

type Settings = { enabled: boolean; autoExpire: boolean; alertDays: number[] | null; cutoffHours: Record<string, number> | null; sellerMaySet: boolean; maxSellerHours: number }
type Row = { id: number; title: string; category: string; sellerId: number; seller: string; status: string; lastDate: string | null; closesAt: string | null; cutoffHours: number; available: number; state: string }
type View = { settings: Settings; configOff: boolean; expiring: Row[]; expired: Row[] }

export default function AdminListingExpiry() {
  const { user } = useAuth()
  const isSuper = !!user && user.role === 'Admin' && (!user.adminRole || user.adminRole === 'SuperAdmin')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'listing-expiry'], queryFn: () => api.get<View>('/admin/listing-expiry') })
  const [f, setF] = useState<Settings | null>(null)
  const [days, setDays] = useState('')
  useEffect(() => { if (q.data) { setF(q.data.settings); setDays((q.data.settings.alertDays ?? [7, 1]).join(', ')) } }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put<{ settings: Settings }>('/admin/listing-expiry', {
      ...f, alertDays: days.split(/[ ,;]+/).map(Number).filter((n) => n > 0 && n <= 90),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'listing-expiry'] }); void qc.invalidateQueries({ queryKey: ['expiry-defaults'] }) },
  })
  const run = useMutation({ mutationFn: () => api.post('/admin/listing-expiry/run'), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'listing-expiry'] }) })
  const v = q.data
  if (!v || !f) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const cut = f.cutoffHours ?? {}
  const setCut = (k: string, h: number) => setF({ ...f, cutoffHours: { ...cut, [k]: h } })

  return (
    <div className="space-y-4" data-admin-expiry>
      <PageHeader title="Listing expiry & stop sale" subtitle="How long before travel bookings close, per product (sellers may set their own on each listing); sellers are alerted before their listing's last sale time, then it goes off sale until they extend the dates." />
      {v.configOff && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Switched off on this server by the setting <code>ListingExpiry:Enabled=false</code>.</p>}

      <Card title="Settings">
        <fieldset disabled={!isSuper} className="space-y-4" data-expiry-settings>
          {!isSuper && <p className="text-xs text-muted">Only a Super admin can change these.</p>}
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} data-expiry-on /> Stop sale + expiry on</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.autoExpire} onChange={(e) => setF({ ...f, autoExpire: e.target.checked })} /> Take expired listings off sale automatically</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.sellerMaySet} onChange={(e) => setF({ ...f, sellerMaySet: e.target.checked })} /> Sellers may set their own cut-off per listing</label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Alert the seller this many days before the last sale time" value={days} onChange={(e) => setDays(e.target.value)} hint="e.g. 7, 1 (up to 5 values, 1–90 days)" data-expiry-days />
            <Input label="Longest cut-off a seller may set (hours)" type="number" min={0} max={2160} value={f.maxSellerHours} onChange={(e) => setF({ ...f, maxSellerHours: Number(e.target.value) })} hint={hoursLabel(f.maxSellerHours)} />
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold">Stop sale before travel, per product (default for every listing)</h3>
            <p className="mb-2 text-xs text-muted">Counted back from the travel date's departure time (flights, buses), check-in time (hotels), else 00:00 of the travel date, on the seller's clock. "No cut-off" = bookable until the date has passed.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CATEGORIES.map((c) => (
                <label key={c.key} className="block text-sm"><span className="label">{c.label}</span>
                  <select className="input" value={cut[c.key] ?? 0} onChange={(e) => setCut(c.key, Number(e.target.value))} data-expiry-cut={c.key}>
                    {CUTOFF_CHOICES.map((h) => <option key={h} value={h}>{hoursLabel(h)}</option>)}
                    {cut[c.key] && !CUTOFF_CHOICES.includes(cut[c.key]) ? <option value={cut[c.key]}>{hoursLabel(cut[c.key])}</option> : null}
                  </select></label>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save.mutate()} disabled={save.isPending} data-expiry-save>Save</Button>
            <Button variant="outline" onClick={() => run.mutate()} disabled={run.isPending}>Check and alert now</Button>
          </div>
        </fieldset>
      </Card>

      <Card title={`Stopping sale soon or closed (${v.expiring.length})`}>
        <Rows rows={v.expiring} empty="No listing stops selling in the alert window." />
      </Card>
      <Card title={`Expired in the last 30 days (${v.expired.length})`}>
        <Rows rows={v.expired} empty="No listing expired in the last 30 days." />
      </Card>
    </div>
  )
}

function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>
  return (
    <div className="divide-y divide-line" data-expiry-rows>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium">{r.title}</p>
            <p className="text-xs text-muted">{r.seller} · {r.category} · last date {r.lastDate ? date(r.lastDate) : '—'} · cut-off {hoursLabel(r.cutoffHours)}</p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {r.closesAt && <span>{r.state === 'Expiring' ? 'Stops selling' : 'Stopped'} {dateTime(r.closesAt)}</span>}
            <Badge tone={r.state === 'Expiring' ? 'amber' : r.state === 'Expired' ? 'gray' : 'red'}>{r.state === 'Closed' ? 'Closed, not expired yet' : r.state}</Badge>
          </div>
        </div>
      ))}
    </div>
  )
}
