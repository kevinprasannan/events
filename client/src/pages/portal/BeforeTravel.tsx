// My bookings → Before travel (owner, 3 Dec 2026: "before travel day we need some confirmation check list..or webcheck alert..hotel confirm
// no before 2 or 3 days..flights group upload d-3..holiday voucher copy..some level duty care"). Trips coming up with their checklist: late
// first, then those with items for this agency. Each row opens the booking (where the items are ticked). Second tab: traveller messages.
// Server: Infrastructure/TripChecks.cs (GET /api/trip-checks, PUT /api/trip-checks/settings).
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ClipboardCheck, Send } from 'lucide-react'
import { api } from '../../lib/api'
import { date, dateTime } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Notice, PageHeader, Spinner, Tabs, cx } from '../../components/ui'
import { ReadyBar } from '../../components/TripChecklist'
import { brandName } from '../../lib/brand'

interface Row {
  bookingId: number; reference: string; title: string; category: string; travelDate?: string | null; side: 'Selling' | 'Buying' | 'In-house'; other: string; customer?: string | null
  done: number; total: number; late: number; myOpen: number; nextDue?: string | null; nextLabel?: string | null; link: string
}
interface Settings { traveller: boolean; webCheckinHours: number; email: boolean; whatsApp: boolean }
interface ListDto { enabled: boolean; rows: Row[]; late: number; notReady: number; ready: number; settings: Settings; canEdit: boolean; zone: string }

type Filter = 'all' | 'late' | 'mine' | 'selling' | 'buying' | 'ready'
const SIDE_TONE: Record<Row['side'], 'green' | 'blue' | 'brand'> = { Selling: 'green', Buying: 'blue', 'In-house': 'brand' }

/** side: Sell → Duty of care opens on the agency's sales, My bookings → Before travel on its purchases (owner, 3 Dec 2026). */
export default function BeforeTravel({ side }: { side?: 'selling' | 'buying' }) {
  const [sp, setSp] = useSearchParams()
  const tab = (sp.get('tab') ?? 'trips') as 'trips' | 'traveller'
  const [days, setDays] = useState(14)
  const [filter, setFilter] = useState<Filter>(side ?? 'all')
  useEffect(() => setFilter(side ?? 'all'), [side])
  const q = useQuery({ queryKey: ['trip-checks', days], queryFn: () => api.get<ListDto>(`/trip-checks?days=${days}`), refetchInterval: 120_000 })
  const d = q.data
  const rows = useMemo(() => (d?.rows ?? []).filter((r) =>
    filter === 'all' ? true : filter === 'late' ? r.late > 0 : filter === 'mine' ? r.myOpen > 0 : filter === 'ready' ? r.done === r.total
      : filter === 'selling' ? r.side !== 'Buying' : r.side !== 'Selling'), [d, filter])
  const mine = (d?.rows ?? []).filter((r) => r.myOpen > 0).length
  return (
    <div data-before-travel>
      <PageHeader title={side === 'selling' ? 'Duty of care' : 'Before travel'}
        subtitle={side === 'selling'
          ? 'Every traveller you sell to deserves a ready trip: hotel confirmation numbers, airline name lists and vouchers confirmed before they leave. Late items first; open a trip to tick them off.'
          : 'Your travellers, ready before they go: what your suppliers have confirmed, your own checks, and the web check-in and voucher messages to your customers.'} />
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" data-duty-care>
        <span className="text-xl leading-none">🛡️</span>
        <p><b>No surprises at check-in.</b> {side === 'selling' ? 'Confirm each item by its day (D-3, D-2 …) and the agency you sold to sees it at once.' : 'See what each supplier has confirmed for your travellers; you are told when something is late.'} Reminders come a day before each item is due.</p>
      </div>
      <Tabs value={tab} onChange={(v) => setSp(v === 'trips' ? {} : { tab: v }, { replace: true })}
        tabs={[{ value: 'trips', label: <span className="flex items-center gap-1.5"><ClipboardCheck className="size-4" /> Trips</span> }, { value: 'traveller', label: <span className="flex items-center gap-1.5"><Send className="size-4" /> Traveller messages</span> }]} />
      {q.error ? <ErrorNote error={q.error} /> : !d ? <Spinner /> : !d.enabled ? <Notice tone="amber">The before-travel checklist is switched off by {brandName()}.</Notice>
        : tab === 'traveller' ? <TravellerSettings initial={d.settings} canEdit={d.canEdit} onSaved={() => void q.refetch()} /> : (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-bt-tiles>
            {([['late', 'Late items', d.late, 'text-red-700'], ['mine', 'Your items to do', mine, 'text-amber-800'], ['all', 'Not ready yet', d.notReady, 'text-ink'], ['ready', 'Ready to travel', d.ready, 'text-emerald-700']] as const).map(([k, l, n, c]) => (
              <button key={k} type="button" onClick={() => setFilter(k as Filter)} className={cx('card hx-lift p-4 text-left', filter === k && 'ring-2 ring-brand')} data-bt-tile={k}>
                <p className="text-xs font-semibold text-muted">{l}</p><p className={cx('text-2xl font-bold', c)}>{n}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {(['all', 'late', 'mine', 'selling', 'buying', 'ready'] as Filter[]).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)} className={cx('rounded-full border px-3 py-1', filter === f ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')} data-bt-filter={f}>
                {{ all: 'All', late: 'Late', mine: 'My items', selling: 'Sales', buying: 'Purchases', ready: 'Ready' }[f]}
              </button>
            ))}
            <span className="ml-auto text-muted">Travelling in the next</span>
            <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} data-bt-days>
              {[3, 7, 14, 30, 60].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </div>
          {rows.length === 0 ? <Empty title="Nothing here">No confirmed trips with a checklist in this view.</Empty> : (
            <div className="space-y-2" data-bt-rows>
              {rows.map((r) => (
                <Link key={r.bookingId} to={r.link} className={cx('card hx-lift flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap', r.late > 0 && 'border-red-200')} data-bt-row={r.reference}>
                  <div className="w-20 shrink-0 text-center">
                    <p className="text-xs text-muted">Travel</p>
                    <p className="font-bold leading-tight">{r.travelDate ? date(r.travelDate) : '-'}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.title}</p>
                    <p className="truncate text-xs text-muted">{r.reference} · {r.other}{r.customer ? ` · ${r.customer}` : ''}</p>
                    {r.nextLabel && r.done < r.total && (
                      <p className={cx('truncate text-xs', r.late ? 'font-semibold text-red-700' : 'text-amber-800')}>
                        Next: {r.nextLabel}{r.nextDue ? ` by ${dateTime(r.nextDue)}` : ''}
                      </p>
                    )}
                  </div>
                  <Badge tone={SIDE_TONE[r.side]}>{r.side}</Badge>
                  {r.myOpen > 0 && <Badge tone="amber">{r.myOpen} for you</Badge>}
                  <ReadyBar done={r.done} total={r.total} late={r.late} />
                </Link>
              ))}
            </div>
          )}
          <p className="text-xs text-muted">Times are on your clock ({d.zone}). Admin sets the items per product; you can set your own on each listing (Edit listing → Before travel checklist).</p>
        </div>
      )}
    </div>
  )
}

function TravellerSettings({ initial, canEdit, onSaved }: { initial: Settings; canEdit: boolean; onSaved: () => void }) {
  const [s, setS] = useState(initial)
  useEffect(() => setS(initial), [initial])
  const save = useMutation({ mutationFn: () => api.put('/trip-checks/settings', s), onSuccess: onSaved })
  return (
    <div className="mt-4 max-w-2xl space-y-4" data-bt-traveller>
      <Card title="Messages to your travellers">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <fieldset disabled={!canEdit} className="space-y-3">
            {!canEdit && <Notice tone="amber">Only the owner or a Manager can change this.</Notice>}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={s.traveller} onChange={(e) => setS({ ...s, traveller: e.target.checked })} data-bt-traveller-on />
              <span><b>Send the traveller items for me</b><br /><span className="text-muted">On the trips you buy: the web check-in reminder for flights and the voucher link (holidays, hotels, transfers …) go to the customer on the booking, and the item is ticked. Needs the customer's mobile or email on the booking.</span></span></label>
            <label className="block text-sm"><span className="label">Web check-in reminder: hours before departure</span>
              <input type="number" min={2} max={96} className="input w-28" value={s.webCheckinHours} onChange={(e) => setS({ ...s, webCheckinHours: Number(e.target.value) || 48 })} data-bt-hours /></label>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.email} onChange={(e) => setS({ ...s, email: e.target.checked })} /> By email (from your own email when set up)</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.whatsApp} onChange={(e) => setS({ ...s, whatsApp: e.target.checked })} /> By WhatsApp (your WhatsApp alerts add-on, {brandName()}'s number)</label>
            </div>
            <p className="text-xs text-muted">Messages go between 07:00 and 22:00 on your clock. WhatsApp counts like your other WhatsApp alerts (free per plan, then the Wallet & Services wallet). Prices are never shown to the traveller.</p>
            <Button type="submit" disabled={save.isPending} data-bt-save>Save</Button>
          </fieldset>
        </form>
      </Card>
    </div>
  )
}
