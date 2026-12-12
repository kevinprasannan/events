// Seats button (owner, 26 Nov 2026: "after opening inventory I want to add or reduce or block seats possible?"; chose a quick Seats button,
// per date too, per fare bucket, and a history log). Server: Infrastructure/Seats.cs (/api/inventory/{id}/seats).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, History, Minus, Plus, Unlock } from 'lucide-react'
import { api } from '../lib/api'
import { date, dateTime, todayIso } from '../lib/format'
import { Button, ErrorNote, Input, Modal, Notice, Select, Spinner, cx } from './ui'

interface BucketRow { id: string; name: string; seats: number; sold: number; left: number; blocked: number; price: number }
interface DateRow { date: string; forSale: number; sold: number; blocked: number; available: number; closed: boolean; buckets?: { id: string; left: number; blocked: number }[] | null }
interface Change { id: number; action: string; quantity: number; dateFrom?: string | null; dateTo?: string | null; dates: number; bucketName?: string | null; note?: string | null; byName: string; after: string; createdAt: string }
interface View { id: number; title: string; unit: string; supported: boolean; notSupported?: string | null; calendar: boolean; forSale: number; sold: number; blocked: number; available: number; buckets?: BucketRow[] | null; dates: DateRow[]; history: Change[] }
type Action = 'add' | 'reduce' | 'block' | 'release'

const ACTIONS: { key: Action; label: string; icon: typeof Plus; text: string }[] = [
  { key: 'add', label: 'Add', icon: Plus, text: 'More for sale' },
  { key: 'reduce', label: 'Reduce', icon: Minus, text: 'Take away unsold' },
  { key: 'block', label: 'Block', icon: Ban, text: 'Hold back, not for sale' },
  { key: 'release', label: 'Release', icon: Unlock, text: 'Put blocked back on sale' },
]
const VERB: Record<string, string> = { add: 'Added', reduce: 'Reduced', block: 'Blocked', release: 'Released' }

export function SeatsModal({ inventoryId, onClose, from: from0, to: to0 }: { inventoryId: number; onClose: () => void; from?: string; to?: string }) {
  const qc = useQueryClient()
  const { data: v, error } = useQuery({ queryKey: ['seats', inventoryId], queryFn: () => api.get<View>(`/inventory/${inventoryId}/seats`) })
  const [action, setAction] = useState<Action>('add')
  const [qty, setQty] = useState('1')
  const [bucket, setBucket] = useState('')
  const [from, setFrom] = useState(from0 ?? todayIso())
  const [to, setTo] = useState(to0 ?? from0 ?? todayIso())
  const [allDates, setAllDates] = useState(false)
  const [note, setNote] = useState('')
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => { if (v?.buckets?.length && !bucket) setBucket(v.buckets[0].id) }, [v, bucket])
  // Series fares: adding / taking away seats in a bucket is for every date; blocking is for chosen dates.
  const series = !!v?.calendar && !!v.buckets?.length
  const everyDate = series && (action === 'add' || action === 'reduce') && allDates
  useEffect(() => { if (series) setAllDates(action === 'add' || action === 'reduce') }, [series, action])
  const apply = useMutation({
    mutationFn: () => api.post<{ message: string; view: View }>(`/inventory/${inventoryId}/seats`, {
      action, quantity: Number(qty), bucketId: bucket || null, note: note || null,
      ...(v?.calendar && !everyDate ? { from, to } : {}),
    }),
    onSuccess: (r) => { setDone(r.message); setNote(''); qc.setQueryData(['seats', inventoryId], r.view); void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['rates'] }) },
  })
  const unit = v?.unit ?? 'seat'
  const inRange = (v?.dates ?? []).filter((d) => d.date.slice(0, 10) >= from && d.date.slice(0, 10) <= to)
  return (
    <Modal open onClose={onClose} title={<span>Seats · {v?.title ?? ''}</span>} size="lg">
      {error ? <ErrorNote error={error} /> : !v ? <Spinner /> : (
        <div className="space-y-4" data-seats-modal>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-seats-totals>
            {[['For sale', v.forSale, ''], ['Sold', v.sold, ''], ['Blocked', v.blocked, 'text-amber-700'], ['Left to sell', v.available, 'text-emerald-700']].map(([l, n, c]) => (
              <div key={l as string} className="rounded-lg bg-paper p-2.5"><p className="text-xs text-muted">{l}{v.calendar ? ' (upcoming dates)' : ''}</p><p className={cx('text-xl font-bold tabular-nums', c as string)} data-seats-total={l}>{n}</p></div>
            ))}
          </div>

          {!v.supported ? <Notice tone="amber">{v.notSupported}</Notice> : (
            <section className="rounded-xl border border-line p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="What to do">
                {ACTIONS.map((a) => (
                  <button key={a.key} type="button" role="radio" aria-checked={action === a.key} onClick={() => setAction(a.key)} data-seats-action={a.key}
                    className={cx('rounded-lg border p-2 text-left', action === a.key ? 'border-brand bg-brand-light' : 'border-line')}>
                    <span className="flex items-center gap-1 text-sm font-semibold"><a.icon className="size-4" /> {a.label}</span>
                    <span className="text-[11px] text-muted">{a.text}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Input label={`How many ${unit}s`} type="number" min={1} max={10000} value={qty} onChange={(e) => setQty(e.target.value)} data-seats-qty />
                {!!v.buckets?.length && (
                  <Select label="Fare bucket" value={bucket} onChange={(e) => setBucket(e.target.value)} data-seats-bucket>
                    {v.buckets.map((b) => <option key={b.id} value={b.id}>{b.name}{v.calendar ? '' : ` · ${b.left} left${b.blocked ? `, ${b.blocked} blocked` : ''}`}</option>)}
                  </Select>
                )}
                <Input label="Note (why)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={action === 'block' ? 'e.g. kept for our walk-in customers' : 'Optional'} />
              </div>
              {v.calendar && (
                <div className="mt-3 space-y-2">
                  {series && (action === 'add' || action === 'reduce') && (
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allDates} onChange={(e) => setAllDates(e.target.checked)} data-seats-alldates /> Every upcoming date (changes the bucket's seats)</label>
                  )}
                  {!everyDate && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input label="From date" type="date" min={todayIso()} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} data-seats-from />
                      <Input label="To date" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} data-seats-to />
                    </div>
                  )}
                </div>
              )}
              <ErrorNote error={apply.error} />
              {done && <p className="mt-2 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800" data-seats-done>{done}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button onClick={() => { setDone(null); apply.mutate() }} loading={apply.isPending} disabled={!(Number(qty) >= 1)} data-seats-apply>
                  {ACTIONS.find((a) => a.key === action)!.label} {qty || 0} {unit}{Number(qty) === 1 ? '' : 's'}
                </Button>
                <span className="text-xs text-muted">Seats already booked are never touched. Blocked {unit}s stay yours: release them any time.</span>
              </div>
            </section>
          )}

          {!!v.buckets?.length && !v.calendar && (
            <div className="overflow-x-auto">
              <table className="table text-sm" data-seats-buckets>
                <thead><tr><th>Fare bucket</th><th className="text-right">For sale</th><th className="text-right">Sold</th><th className="text-right">Left</th><th className="text-right">Blocked</th></tr></thead>
                <tbody>{v.buckets.map((b) => <tr key={b.id}><td className="font-semibold">{b.name}</td><td className="text-right">{b.seats}</td><td className="text-right">{b.sold}</td><td className="text-right text-emerald-700">{b.left}</td><td className="text-right text-amber-700">{b.blocked || '—'}</td></tr>)}</tbody>
              </table>
            </div>
          )}

          {v.calendar && (
            <div>
              <p className="label">Dates {inRange.length ? `${date(from)} – ${date(to)}` : '(upcoming)'}</p>
              <div className="max-h-64 overflow-auto">
                <table className="table text-sm" data-seats-dates>
                  <thead><tr><th>Date</th><th className="text-right">For sale</th><th className="text-right">Sold</th><th className="text-right">Blocked</th><th className="text-right">Left</th>{series && <th>Per bucket (left / blocked)</th>}</tr></thead>
                  <tbody>{(inRange.length ? inRange : v.dates.slice(0, 30)).map((d) => (
                    <tr key={d.date} className={cx('cursor-pointer hover:bg-paper', d.closed && 'opacity-50')} onClick={() => { setFrom(d.date.slice(0, 10)); setTo(d.date.slice(0, 10)) }} title="Pick this date">
                      <td className="whitespace-nowrap">{date(d.date)}{d.closed && ' (closed)'}</td><td className="text-right">{d.forSale}</td><td className="text-right">{d.sold}</td>
                      <td className="text-right text-amber-700">{d.blocked || '—'}</td><td className="text-right text-emerald-700">{d.available}</td>
                      {series && <td className="text-xs">{d.buckets?.map((b) => `${v.buckets!.find((x) => x.id === b.id)?.name ?? b.id} ${b.left}${b.blocked ? `/${b.blocked}` : ''}`).join(' · ')}</td>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          )}

          <div>
            <p className="label flex items-center gap-1"><History className="size-3.5" /> History</p>
            {!v.history.length ? <p className="text-sm text-muted">No changes yet.</p> : (
              <ul className="max-h-56 space-y-1.5 overflow-auto text-sm" data-seats-history>
                {v.history.map((h) => (
                  <li key={h.id} className="rounded-lg border border-line-soft p-2">
                    <p><b>{VERB[h.action] ?? h.action} {h.quantity} {unit}{h.quantity === 1 ? '' : 's'}</b>{h.bucketName && ` in ${h.bucketName}`}
                      {h.dateFrom && (h.dates === 1 ? ` on ${date(h.dateFrom)}` : ` on ${h.dates} dates (${date(h.dateFrom)} – ${date(h.dateTo)})`)}
                      {!h.dateFrom && h.dates > 0 && ` on all ${h.dates} upcoming dates`}
                      <span className="text-xs text-muted"> · {h.byName} · {dateTime(h.createdAt)}</span></p>
                    {h.note && <p className="text-xs">“{h.note}”</p>}
                    <p className="text-xs text-muted">{h.after}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
