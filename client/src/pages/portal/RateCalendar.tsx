import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { api, qs } from '../../lib/api'
import { CATEGORY_MAP } from '../../lib/categories'
import { money } from '../../lib/format'
import type { Inventory, Rate } from '../../lib/types'
import { Button, Card, ErrorNote, Input, Notice, Spinner, cx } from '../../components/ui'
import { InvHero, InvTabs, heroBtn } from '../../components/InventoryChrome'
import { SeatsModal } from '../../components/Seats'
import { confirmBox } from '../../components/Dialogs'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
/** Short price for small calendar cells: 8900 → 8.9k, 125000 → 1.3L */
const compact = (n: number) => (n >= 100000 ? `${(n / 100000).toFixed(1).replace(/\.0$/, '')}L` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n))
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Seller screen: set price and stock per date (series fares, hotel night rates). */
export default function RateCalendar() {
  const { id } = useParams()
  const qc = useQueryClient()
  const today = new Date()
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1))
  const monthStart = month
  const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0)

  const inv = useQuery({ queryKey: ['inventory', 'one', id], queryFn: () => api.get<Inventory>(`/inventory/${id}`) })
  const rates = useQuery({
    queryKey: ['rates', id, iso(monthStart)],
    queryFn: () => api.get<Rate[]>(`/inventory/${id}/rates${qs({ from: iso(monthStart), to: iso(monthEnd) })}`),
  })
  const byDate = useMemo(() => new Map((rates.data ?? []).map((r) => [r.date.slice(0, 10), r])), [rates.data])

  const [seats, setSeats] = useState(false)
  const [form, setForm] = useState({ from: iso(today), to: iso(new Date(today.getFullYear(), today.getMonth() + 2, 0)), price: '', quantity: '', weekdays: [] as number[] })
  const [msg, setMsg] = useState<string | null>(null)
  // Buying cost and the fare buckets' PNR / cost for these dates (private; 25 Nov 2026: profit and break-even per date).
  const [cost, setCost] = useState('')
  const [rows, setRows] = useState<Record<string, { pnr: string; cost: string }>>({})

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['rates', id] })
    void qc.invalidateQueries({ queryKey: ['inventory'] })
  }
  const bulk = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ message: string }>(`/inventory/${id}/rates/bulk`, body),
    onSuccess: (r) => { setMsg(r.message); invalidate() },
  })
  const del = useMutation({
    mutationFn: () => api.post<{ message: string }>(`/inventory/${id}/rates/delete`, { from: form.from, to: form.to }),
    onSuccess: (r) => { setMsg(r.message); invalidate() },
  })

  if (inv.isLoading) return <Spinner />
  if (!inv.data) return <ErrorNote error={inv.error} />
  const item = inv.data
  // Calendar flight with fare buckets (25 Nov 2026): every date has the buckets' seats; the price is the cheapest bucket's fare.
  const buckets = item?.fareBuckets?.length ? item.fareBuckets : null
  const bucketSeats = buckets?.reduce((n, b) => n + b.seats, 0) ?? 0
  const def = CATEGORY_MAP[item.category]

  const pickDay = (d: string) => {
    const r = byDate.get(d)
    setForm((f) => ({ ...f, from: d, to: d, price: r ? String(r.netPrice) : f.price, quantity: r ? String(r.totalQuantity) : f.quantity, weekdays: [] }))
    setCost(r?.purchaseCost != null ? String(r.purchaseCost) : '')
    setRows(Object.fromEntries((r?.buckets ?? []).map((b) => [b.id, { pnr: b.pnr ?? '', cost: b.cost != null ? String(b.cost) : '' }])))
    setMsg(null)
  }

  const submit = (extra: Record<string, unknown> = {}) => {
    setMsg(null)
    bulk.mutate({
      from: form.from, to: form.to,
      weekdays: form.weekdays.length ? form.weekdays.map((w) => WEEKDAYS[w]) : null,
      netPrice: form.price === '' ? null : Number(form.price),
      quantity: form.quantity === '' ? null : Number(form.quantity),
      purchaseCost: cost === '' ? null : Number(cost),
      buckets: buckets && Object.values(rows).some((x) => x.pnr || x.cost) ? buckets.map((b) => ({ id: b.id, pnr: rows[b.id]?.pnr || null, cost: rows[b.id]?.cost ? Number(rows[b.id].cost) : null })) : null,
      ...extra,
    })
  }

  // Build the month grid (weeks start on Monday)
  const firstWeekday = (monthStart.getDay() + 6) % 7
  const cells: (Date | null)[] = [...Array(firstWeekday).fill(null), ...Array.from({ length: monthEnd.getDate() }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))]
  while (cells.length % 7) cells.push(null)

  return (
    <>
      <InvHero eyebrow={`${def.label} · price per ${item.unit}${item.isPerNight ? ' per night' : ''}`} title="Rate calendar" subtitle={item.title} Icon={def.icon}
        right={<button type="button" className={heroBtn} onClick={() => setSeats(true)} data-seats-open-cal>Seats: add / reduce / block</button>} />
      <InvTabs listingId={Number(id)} rates />
      {seats && <SeatsModal inventoryId={Number(id)} from={form.from} to={form.to} onClose={() => { setSeats(false); void qc.invalidateQueries() }} />}

      {!item.useRateCalendar && <div className="mb-4"><Notice tone="amber">Date-wise rates are off for this listing. Turn on "Date-wise rates" on the edit screen to use the calendar.</Notice></div>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Previous month"><ChevronLeft className="size-4" /></Button>
            <h2 className="font-semibold">{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2>
            <Button variant="ghost" size="sm" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Next month"><ChevronRight className="size-4" /></Button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted uppercase">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          {rates.isLoading ? <Spinner /> : (
            <div className="grid grid-cols-7 gap-1">
              {cells.map((d, i) => {
                if (!d) return <div key={i} />
                const key = iso(d)
                const r = byDate.get(key)
                const past = key < iso(today)
                const sold = r ? r.totalQuantity - r.availableQuantity : 0
                const selected = key >= form.from && key <= form.to
                return (
                  <button
                    key={key}
                    onClick={() => pickDay(key)}
                    disabled={past}
                    className={cx(
                      'flex min-h-16 flex-col rounded-lg border p-1.5 text-left text-xs transition-colors disabled:opacity-40 sm:min-h-20',
                      selected ? 'border-brand ring-2 ring-brand/30' : 'border-line',
                      r?.isClosed ? 'bg-gray-100' : r ? (r.availableQuantity === 0 ? 'bg-red-50' : 'bg-emerald-50/60') : 'bg-white hover:bg-paper',
                    )}
                  >
                    <span className="font-semibold">{d.getDate()}</span>
                    {r && (
                      <>
                        <span className="mt-auto truncate font-semibold text-brand">
                          <span className="sm:hidden">{compact(r.netPrice)}</span>
                          <span className="hidden sm:inline">{money(r.netPrice, item.currency)}</span>
                        </span>
                        <span className={cx('truncate', r.isClosed ? 'text-gray-500' : r.availableQuantity === 0 ? 'text-red-600' : 'text-muted')}>
                          <span className="sm:hidden">{r.isClosed ? 'Off' : r.availableQuantity}</span>
                          <span className="hidden sm:inline">{r.isClosed ? 'Closed' : `${r.availableQuantity}/${r.totalQuantity} left`}{sold > 0 && !r.isClosed ? ` · ${sold} sold` : ''}</span>
                        </span>
                      </>
                    )}
                  </button>
                )
              })}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
            <span className="flex items-center gap-1"><span className="size-3 rounded bg-emerald-100" /> Open</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded bg-red-100" /> Sold out</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded bg-gray-200" /> Closed</span>
            <span>Click a date to edit it, or set a range in the Set rates panel.</span>
          </div>
        </Card>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card title="Set rates">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <Input label="From" type="date" min={iso(today)} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
                <Input label="To" type="date" min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
              </div>
              <div>
                <span className="label">Only on (optional)</span>
                <div className="flex flex-wrap gap-1">
                  {[1, 2, 3, 4, 5, 6, 0].map((w) => (
                    <button key={w} type="button" onClick={() => setForm((f) => ({ ...f, weekdays: f.weekdays.includes(w) ? f.weekdays.filter((x) => x !== w) : [...f.weekdays, w] }))}
                      className={cx('rounded-md border px-2 py-1 text-xs font-semibold', form.weekdays.includes(w) ? 'border-brand bg-brand text-on-brand' : 'border-line')}>
                      {WEEKDAYS[w].slice(0, 3)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input label={`Base price, Mine (${item.currency})`} type="number" min={0} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                {buckets ? (
                  <div data-bucket-seats><span className="label">{item.unit}s per date</span><p className="rounded-lg border border-line bg-paper px-3 py-2 text-sm"><b>{bucketSeats}</b> from the fare buckets</p></div>
                ) : <Input label={`${item.unit}s per date`} type="number" min={0} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />}
              </div>
              {buckets && (
                <p className="rounded-lg bg-brand-light/50 p-2 text-xs" data-bucket-steps>
                  Fare buckets: the price here is the date's fare for the cheapest bucket; the others add their step:{' '}
                  {buckets.map((b) => `${b.seats} ${b.name} ${b.price > 0 ? `+${money(b.price, item.currency)}` : b.price < 0 ? `−${money(-b.price, item.currency)}` : '(date fare)'}`).join(' · ')}.
                  {form.price !== '' && <> On this date: {buckets.map((b) => `${b.name} ${money(Number(form.price) + b.price, item.currency)}`).join(', ')}.</>}
                </p>
              )}
              {form.price !== '' && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-paper p-2 text-xs">
                  {([['Mine', 'Own'], ['My agent', 'MyAgent'], ['Handshake', 'Handshake'], ['Open', 'Open']] as const).map(([l, t]) => {
                    const b = Number(form.price)
                    const rule = t === 'MyAgent' ? [item.agentMarkupType, item.agentMarkup] : t === 'Handshake' ? [item.handshakeMarkupType, item.handshakeMarkup] : t === 'Open' ? [item.openMarkupType, item.openMarkup] : null
                    const p = !rule ? b : rule[0] === 'Percent' ? b + Math.round(b * Number(rule[1])) / 100 : b + Number(rule[1])
                    return <span key={t}>{l}: <b>{money(Math.max(0, p), item.currency)}</b></span>
                  })}
                </div>
              )}
              <div className="space-y-2 rounded-lg border border-dashed border-line p-2" data-date-costs>
                <p className="text-xs font-semibold">Your buying cost{buckets ? ' and PNR per fare bucket' : ''} <span className="font-normal text-muted">· private, for profit and break-even</span></p>
                {buckets ? buckets.map((b) => (
                  <div key={b.id} className="grid grid-cols-[70px_1fr_1fr] items-center gap-1.5">
                    <span className="truncate text-xs font-semibold" title={b.name}>{b.name}</span>
                    <input className="input py-1 text-xs" placeholder={b.pnr ? `PNR (${b.pnr})` : 'PNR'} value={rows[b.id]?.pnr ?? ''} onChange={(e) => setRows((x) => ({ ...x, [b.id]: { pnr: e.target.value, cost: x[b.id]?.cost ?? '' } }))} aria-label={`${b.name} PNR`} />
                    <input className="input py-1 text-xs" type="number" min={0} step="0.01" placeholder={b.cost != null ? money(b.cost, item.currency) : 'Cost / seat'} title="Buying cost per seat on these dates (empty = the bucket default)" value={rows[b.id]?.cost ?? ''} onChange={(e) => setRows((x) => ({ ...x, [b.id]: { pnr: x[b.id]?.pnr ?? '', cost: e.target.value } }))} aria-label={`${b.name} buying cost`} />
                  </div>
                )) : (
                  <Input label={`Buying cost per ${item.unit} (${item.currency})`} type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder={item.purchaseCost != null ? `Default ${money(item.purchaseCost, item.currency)}` : 'Optional'} />
                )}
                <p className="text-[11px] text-muted">Empty = the listing's default. Saved with Save rates for the dates above.{' '}
                  <button type="button" className="font-semibold text-brand underline" onClick={() => submit({ netPrice: null, quantity: null, purchaseCost: null, buckets: null, clearCosts: true })}>Clear for these dates</button></p>
              </div>
              <p className="text-xs text-muted">{buckets ? 'New dates need a price. ' : 'New dates need both price and quantity. '}Leave a field empty to keep the current value on existing dates. Stock already sold is never reduced.</p>
              {msg && <Notice tone="green">{msg}</Notice>}
              <ErrorNote error={bulk.error || del.error} />
              <Button className="w-full" onClick={() => submit()} loading={bulk.isPending} disabled={!item.useRateCalendar}>Save rates</Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" onClick={() => submit({ netPrice: null, quantity: null, closed: true })} disabled={!item.useRateCalendar}>Close dates</Button>
                <Button variant="outline" size="sm" onClick={() => submit({ netPrice: null, quantity: null, closed: false })} disabled={!item.useRateCalendar}>Reopen dates</Button>
              </div>
              <button className="flex w-full items-center justify-center gap-1 text-xs text-red-600 hover:underline" onClick={async () => await confirmBox('Remove unsold dates in this range?') && del.mutate()}>
                <Trash2 className="size-3.5" /> Remove unsold dates in range
              </button>
            </div>
          </Card>
        </aside>
      </div>
    </>
  )
}
