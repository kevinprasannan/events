// Admin → Before-travel checklist (owner, 3 Dec 2026). MP4 watches only (technical provider): trips coming up and how ready they are, read only.
// Super admin sets the checklist per product (supplier items and the buying agency's items, D-N, number asked, ticks itself, traveller
// message) and the rules (due hour, reminder hours, tell the buyer when the supplier is late, sellers may set their own). Server: TripChecks.cs.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { date, dateTime } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { CATEGORIES } from '../../lib/categories'
import { Badge, Button, Card, Empty, ErrorNote, Notice, PageHeader, Spinner, Tabs, cx } from '../../components/ui'
import { ItemsEditor, ReadyBar, type TripCheckItem } from '../../components/TripChecklist'

interface S { enabled: boolean; defaults?: Record<string, TripCheckItem[]> | null; sellerMaySet: boolean; dueHour: number; remindHours: number; tellBuyer: boolean; showDays: number }
interface Row { bookingId: number; reference: string; title: string; category: string; travelDate?: string | null; done: number; total: number; late: number; nextDue?: string | null; nextLabel?: string | null; link: string; seller?: string; buyer?: string }
interface V { settings: S; effective: Record<string, TripCheckItem[]>; rows: Row[]; late: number; notReady: number; ready: number }

export default function AdminBeforeTravel() {
  const { user } = useAuth()
  const isSuper = !!user && user.role === 'Admin' && (!user.adminRole || user.adminRole === 'SuperAdmin')
  const [tab, setTab] = useState<'trips' | 'lists' | 'rules'>('trips')
  const [days, setDays] = useState(7)
  const [onlyLate, setOnlyLate] = useState(false)
  const q = useQuery({ queryKey: ['admin', 'trip-checks', days], queryFn: () => api.get<V>(`/admin/trip-checks?days=${days}`) })
  const [s, setS] = useState<S | null>(null)
  const [lists, setLists] = useState<Record<string, TripCheckItem[]>>({})
  const [cat, setCat] = useState<string>(CATEGORIES[0]?.key ?? 'Event')
  useEffect(() => { if (q.data) { setS(q.data.settings); setLists(q.data.effective) } }, [q.data])
  const save = useMutation({ mutationFn: () => api.put('/admin/trip-checks', { ...s, defaults: lists }), onSuccess: () => void q.refetch() })
  const run = useMutation({ mutationFn: () => api.post<{ sent: number }>('/admin/trip-checks/run') })
  const d = q.data
  const rows = (d?.rows ?? []).filter((r) => !onlyLate || r.late > 0)
  return (
    <div data-admin-before-travel>
      <PageHeader title="Before-travel checklist" subtitle="Confirmations before each trip (hotel confirmation numbers, airline name lists, vouchers, web check-in). Agencies tick them; MP4 watches and sets the items per product." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'trips', label: 'Trips coming up' }, { value: 'lists', label: 'Checklists per product' }, { value: 'rules', label: 'Rules' }]} />
      {q.error ? <ErrorNote error={q.error} /> : !d || !s ? <Spinner /> : tab === 'trips' ? (
        <div className="mt-4 space-y-3">
          <Notice>MP4 is the technical provider: this is a read-only view. The supplier and the buying agency are alerted about their own late items.</Notice>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Badge tone="red">{d.late} with late items</Badge><Badge tone="amber">{d.notReady} not ready</Badge><Badge tone="green">{d.ready} ready</Badge>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} data-abt-late /> Only late</label>
            <span className="ml-auto text-muted">Next</span>
            <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} days</option>)}</select>
            {isSuper && <Button size="sm" variant="outline" onClick={() => run.mutate()} disabled={run.isPending}>Check and alert now</Button>}
          </div>
          {rows.length === 0 ? <Empty title="No trips">No confirmed trips with a checklist in this view.</Empty> : (
            <div className="space-y-2" data-abt-rows>
              {rows.map((r) => (
                <div key={r.bookingId} className={cx('card flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap', r.late > 0 && 'border-red-200')}>
                  <div className="w-20 shrink-0 text-center"><p className="text-xs text-muted">Travel</p><p className="font-bold">{r.travelDate ? date(r.travelDate) : '-'}</p></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.title}</p>
                    <p className="truncate text-xs text-muted">{r.reference} · {r.seller} → {r.buyer}</p>
                    {r.nextLabel && r.done < r.total && <p className={cx('truncate text-xs', r.late ? 'font-semibold text-red-700' : 'text-amber-800')}>Next: {r.nextLabel}{r.nextDue ? ` by ${dateTime(r.nextDue)}` : ''}</p>}
                  </div>
                  <ReadyBar done={r.done} total={r.total} late={r.late} />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'lists' ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[14rem_1fr]">
          <nav className="flex gap-1 overflow-x-auto lg:flex-col" data-abt-cats>
            {CATEGORIES.map((c) => (
              <button key={c.key} type="button" onClick={() => setCat(c.key)} className={cx('whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm', cat === c.key ? 'bg-brand text-on-brand' : 'hover:bg-paper')}>
                {c.label} <span className="opacity-70">({(lists[c.key] ?? []).length})</span>
              </button>
            ))}
          </nav>
          <Card title={`${CATEGORIES.find((c) => c.key === cat)?.label ?? cat}: checklist`}>
            {cat === 'Visa' && <p className="mb-2 text-xs text-muted">Visas have their own tracker; leave this empty unless you want extra items.</p>}
            <ItemsEditor items={lists[cat] ?? []} onChange={(v) => setLists({ ...lists, [cat]: v })} sides disabled={!isSuper} />
            <p className="mt-3 text-xs text-muted">"Supplier" items are ticked by the selling agency (sellers may replace them with their own on a listing); "Buying agency" items by the agency that bought. Each is due D-N at {String(s.dueHour).padStart(2, '0')}:00 on that agency's clock.</p>
            {isSuper && <Button className="mt-3" onClick={() => save.mutate()} disabled={save.isPending} data-abt-save>Save checklists</Button>}
          </Card>
        </div>
      ) : (
        <Card className="mt-4 max-w-2xl" title="Rules">
          <fieldset disabled={!isSuper} className="space-y-3" data-abt-rules>
            {!isSuper && <p className="text-xs text-muted">Only a Super admin can change these.</p>}
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Before-travel checklist on</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={s.sellerMaySet} onChange={(e) => setS({ ...s, sellerMaySet: e.target.checked })} /> Sellers may set their own items on a listing</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={s.tellBuyer} onChange={(e) => setS({ ...s, tellBuyer: e.target.checked })} /> Tell the buying agency when the supplier's item is late</label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm"><span className="label">Items due at (hour)</span><input type="number" min={0} max={23} className="input" value={s.dueHour} onChange={(e) => setS({ ...s, dueHour: Number(e.target.value) })} /></label>
              <label className="block text-sm"><span className="label">Reminder hours before</span><input type="number" min={0} max={168} className="input" value={s.remindHours} onChange={(e) => setS({ ...s, remindHours: Number(e.target.value) })} /></label>
              <label className="block text-sm"><span className="label">Agencies' list: days ahead</span><input type="number" min={3} max={60} className="input" value={s.showDays} onChange={(e) => setS({ ...s, showDays: Number(e.target.value) })} /></label>
            </div>
            {isSuper && <Button onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>}
          </fieldset>
        </Card>
      )}
    </div>
  )
}
