// Before-travel checklist (owner, 3 Dec 2026: "before travel day we need some confirmation check list..or webcheck alert..hotel confirm no before
// 2 or 3 days..flights group upload d-3..holiday voucher copy..some level duty care"). Server: Infrastructure/TripChecks.cs.
// - BookingChecklist: the card in the booking window (the supplier ticks its items, the buying agency sees them and ticks its own).
// - TripCheckEditor: the listing form ("Before travel checklist": product default, own items, or none).
// - ItemsEditor: shared row editor (admin defaults per product, the seller's own items).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, CheckCircle2, ClipboardCheck, Clock, Plus, Send, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { date, dateTime } from '../lib/format'
import { Badge, Button, cx } from './ui'

export interface TripCheckItem { key: string; label: string; side: 'seller' | 'buyer'; days: number; value: boolean; auto?: string | null; traveller?: string | null; hint?: string | null }
export interface TripCheckRow {
  key: string; label: string; side: 'seller' | 'buyer'; days: number; needsValue: boolean; hint?: string | null; traveller?: string | null; due: string
  state: 'done' | 'open' | 'soon' | 'late'; doneAt?: string | null; value?: string | null; by?: string | null; note?: string | null; auto: boolean; canTick: boolean; mine: boolean
}
export interface TripChecklist { bookingId: number; reference: string; travelDate?: string | null; active: boolean; done: number; total: number; late: number; items: TripCheckRow[]; message?: string | null; travellerOn: boolean }

const ms = (s: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`).getTime()
export const TRAVELLER_LABEL: Record<string, string> = { webcheckin: 'Web check-in reminder to the traveller', voucher: 'Voucher link to the traveller' }

export function CheckState({ state }: { state: TripCheckRow['state'] }) {
  if (state === 'done') return <Badge tone="green"><Check className="size-3" /> Done</Badge>
  if (state === 'late') return <Badge tone="red"><AlertTriangle className="size-3" /> Late</Badge>
  if (state === 'soon') return <Badge tone="amber"><Clock className="size-3" /> Due soon</Badge>
  return <Badge tone="gray">To do</Badge>
}

/** Progress bar "4 of 6 ready". */
export function ReadyBar({ done, total, late }: { done: number; total: number; late: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="min-w-[8rem]" data-ready-bar>
      <div className="flex items-center justify-between text-xs font-semibold"><span className={cx(late ? 'text-red-700' : done === total ? 'text-emerald-700' : 'text-ink')}>{done} of {total} ready</span>{late > 0 && <span className="text-red-700">{late} late</span>}</div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line"><div className={cx('h-full rounded-full', late ? 'bg-red-500' : done === total ? 'bg-emerald-500' : 'bg-amber-500')} style={{ width: `${pct}%` }} /></div>
    </div>
  )
}

/** The booking window card. stamp: refetch when the booking changes. */
export function BookingChecklist({ bookingId, stamp }: { bookingId: number; stamp?: string }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['booking-checklist', bookingId, stamp], queryFn: () => api.get<TripChecklist>(`/bookings/${bookingId}/checklist`), refetchInterval: 120_000 })
  const [edit, setEdit] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const tick = useMutation({
    mutationFn: (b: { key: string; done: boolean; value?: string; note?: string }) => api.post<TripChecklist>(`/bookings/${bookingId}/checklist`, b),
    onSuccess: (d) => { qc.setQueryData(['booking-checklist', bookingId, stamp], d); setEdit(null); qc.invalidateQueries({ queryKey: ['booking-timeline', bookingId] }); qc.invalidateQueries({ queryKey: ['todo'] }) },
  })
  const c = q.data
  if (!c || c.items.length === 0) return null
  const now = Date.now()
  const groups: { side: 'seller' | 'buyer'; title: string }[] = [{ side: 'seller', title: 'Supplier' }, { side: 'buyer', title: 'Buying agency' }]
  return (
    <section className="rounded-xl border border-line p-4" data-booking-checklist>
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="label mb-0 flex items-center gap-1.5"><ClipboardCheck className="size-4" /> Before travel</h4>
        <ReadyBar done={c.done} total={c.total} late={c.late} />
        {c.travellerOn && <Badge tone="blue"><Send className="size-3" /> Traveller messages on</Badge>}
      </div>
      {c.message && <p className="mt-2 text-xs text-muted">{c.message}</p>}
      {groups.map((g) => {
        const rows = c.items.filter((i) => i.side === g.side)
        if (rows.length === 0) return null
        return (
          <div key={g.side} className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{g.title}{rows.some((r) => r.mine) ? ' (you)' : ''}</p>
            <ul className="mt-1 divide-y divide-line" data-check-side={g.side}>
              {rows.map((r) => {
                const due = ms(r.due)
                const open = edit === r.key
                return (
                  <li key={r.key} className="py-2" data-check-item={r.key} data-check-state={r.state}>
                    <div className="flex items-start gap-2">
                      <button type="button" disabled={!r.canTick || tick.isPending || (r.state === 'done' && r.auto)}
                        title={r.canTick ? (r.state === 'done' ? 'Untick' : 'Mark done') : r.side === 'seller' ? 'The supplier ticks this' : 'The buying agency ticks this'}
                        onClick={() => {
                          if (r.state === 'done') tick.mutate({ key: r.key, done: false })
                          else if (r.needsValue) { setEdit(open ? null : r.key); setValue(r.value ?? ''); setNote('') }
                          else tick.mutate({ key: r.key, done: true })
                        }}
                        className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded border', r.state === 'done' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-line bg-white', r.canTick && 'hover:border-brand')}
                        data-check-toggle>
                        {r.state === 'done' && <Check className="size-3.5" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={cx('text-sm font-semibold', r.state === 'done' && 'text-muted')}>{r.label}</span>
                          <span className="text-xs text-muted">D-{r.days}</span>
                          <CheckState state={r.state} />
                        </div>
                        {r.state === 'done' ? (
                          <p className="text-xs text-muted">
                            {r.value && <b className="text-ink" data-check-value>{r.value} · </b>}{r.by ?? 'Done'}{r.doneAt ? `, ${dateTime(r.doneAt)}` : ''}{r.note ? ` · ${r.note}` : ''}
                          </p>
                        ) : (
                          <p className={cx('text-xs', r.state === 'late' ? 'font-semibold text-red-700' : r.state === 'soon' ? 'text-amber-800' : 'text-muted')}>
                            Due by {dateTime(r.due)}{r.state === 'late' ? ` · late` : due - now < 86_400_000 ? ' · less than a day left' : ''}
                            {r.traveller && c.travellerOn && r.mine ? ' · sent to the traveller automatically when it is time' : ''}
                          </p>
                        )}
                        {r.hint && r.state !== 'done' && <p className="text-xs text-muted">{r.hint}</p>}
                        {open && r.canTick && (
                          <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); tick.mutate({ key: r.key, done: true, value, note }) }} data-check-form>
                            <label className="block min-w-[12rem] flex-1 text-sm">
                              <span className="label">{r.needsValue ? r.label : 'Detail (optional)'}</span>
                              <input className="input" value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} autoFocus data-check-input />
                            </label>
                            <label className="block min-w-[10rem] flex-1 text-sm"><span className="label">Note (optional)</span>
                              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
                            <Button type="submit" size="sm" disabled={tick.isPending || (r.needsValue && !value.trim())} data-check-save>Mark done</Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
                          </form>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

/** Rows of checklist items. sides: show the side picker (admin defaults); traveller: allow traveller messages on buyer items. */
export function ItemsEditor({ items, onChange, sides, disabled }: { items: TripCheckItem[]; onChange: (v: TripCheckItem[]) => void; sides?: boolean; disabled?: boolean }) {
  const set = (i: number, patch: Partial<TripCheckItem>) => onChange(items.map((x, k) => (k === i ? { ...x, ...patch } : x)))
  return (
    <div className="space-y-2" data-items-editor>
      {items.map((it, i) => (
        <div key={i} className="grid gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end" data-items-row>
          <label className="block text-sm"><span className="label">Item</span>
            <input className="input" value={it.label} disabled={disabled} maxLength={120} onChange={(e) => set(i, { label: e.target.value })} placeholder="e.g. Hotel confirmation number" /></label>
          <label className="block text-sm"><span className="label">Due (days before travel)</span>
            <input type="number" min={0} max={60} className="input w-24" value={it.days} disabled={disabled} onChange={(e) => set(i, { days: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} data-items-days /></label>
          {sides ? (
            <label className="block text-sm"><span className="label">Who</span>
              <select className="input" value={it.side} disabled={disabled} onChange={(e) => set(i, { side: e.target.value as 'seller' | 'buyer', value: e.target.value === 'buyer' ? false : it.value, auto: e.target.value === 'buyer' ? null : it.auto, traveller: e.target.value === 'seller' ? null : it.traveller })}>
                <option value="seller">Supplier</option><option value="buyer">Buying agency</option>
              </select></label>
          ) : <span />}
          <button type="button" className="hx-btn grid size-10 place-items-center rounded-lg text-muted hover:text-red-600" disabled={disabled} onClick={() => onChange(items.filter((_, k) => k !== i))} title="Remove" data-tip="Remove"><Trash2 className="size-4" /></button>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs sm:col-span-4">
            {it.side === 'seller' && <>
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={it.value} disabled={disabled} onChange={(e) => set(i, { value: e.target.checked })} /> Asks for a number / detail</label>
              <label className="flex items-center gap-1.5">Ticks itself when
                <select className="rounded border border-line bg-white px-1 py-0.5" value={it.auto ?? ''} disabled={disabled} onChange={(e) => set(i, { auto: e.target.value || null })}>
                  <option value="">never (by hand)</option><option value="pnr">a PNR / confirmation no. is on the booking</option><option value="ticket">the ticket / voucher is issued</option>
                </select></label>
            </>}
            {it.side === 'buyer' && sides && (
              <label className="flex items-center gap-1.5">Traveller message
                <select className="rounded border border-line bg-white px-1 py-0.5" value={it.traveller ?? ''} disabled={disabled} onChange={(e) => set(i, { traveller: e.target.value || null })}>
                  <option value="">none (ticked by hand)</option><option value="webcheckin">web check-in reminder</option><option value="voucher">voucher link</option>
                </select></label>
            )}
          </div>
        </div>
      ))}
      {items.length < 12 && !disabled && (
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...items, { key: '', label: '', side: 'seller', days: 2, value: false }])} data-items-add><Plus className="size-4" /> Add an item</Button>
      )}
    </div>
  )
}

interface Defaults { enabled: boolean; sellerMaySet: boolean; seller: TripCheckItem[]; buyer: TripCheckItem[]; dueHour: number }

/** Listing form: product default / own items / none (attribute tripChecks: JSON list, "none", or empty = default). */
export function TripCheckEditor({ category, value, onChange }: { category: string; value?: string | null; onChange: (v: string) => void }) {
  const d = useQuery({ queryKey: ['trip-check-defaults', category], queryFn: () => api.get<Defaults>(`/trip-checks/defaults?category=${category}`), staleTime: 60_000 })
  const mode: 'default' | 'own' | 'none' = !value ? 'default' : value === 'none' ? 'none' : 'own'
  const [own, setOwn] = useState<TripCheckItem[]>(() => { try { return mode === 'own' ? JSON.parse(value!) : [] } catch { return [] } })
  useEffect(() => { if (mode === 'own') { try { setOwn(JSON.parse(value!)) } catch { /* keep */ } } }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const def = d.data
  if (!def || !def.enabled || category === 'Visa') return null
  const pick = (m: typeof mode) => {
    if (m === 'default') onChange('')
    else if (m === 'none') onChange('none')
    else { const start = own.length ? own : def.seller; setOwn(start); onChange(JSON.stringify(start)) }
  }
  return (
    <div className="space-y-2" data-trip-check-editor>
      <p className="label mb-0">Before travel checklist</p>
      <p className="text-xs text-muted">What you confirm before each traveller's trip (e.g. hotel confirmation no. 3 days before). Due at {String(def.dueHour).padStart(2, '0')}:00 on that day; you get a reminder and the buying agency sees what is done.</p>
      {!def.sellerMaySet ? <List items={def.seller} /> : <>
        <div className="flex flex-wrap gap-2 text-sm">
          {([['default', 'Product default'], ['own', 'My own items'], ['none', 'No checklist']] as const).map(([k, l]) => (
            <label key={k} className={cx('flex items-center gap-1.5 rounded-lg border px-3 py-1.5', mode === k ? 'border-brand bg-brand-light' : 'border-line')}>
              <input type="radio" className="accent-brand" checked={mode === k} onChange={() => pick(k)} data-trip-mode={k} /> {l}
            </label>
          ))}
        </div>
        {mode === 'default' && <List items={def.seller} />}
        {mode === 'own' && <ItemsEditor items={own} onChange={(v) => { setOwn(v); onChange(v.length ? JSON.stringify(v.map((x) => ({ ...x, side: 'seller' }))) : 'none') }} />}
      </>}
      {def.buyer.length > 0 && <p className="text-xs text-muted">The buying agency also has: {def.buyer.map((b) => `${b.label} (D-${b.days})`).join(', ')}.</p>}
    </div>
  )
}

function List({ items }: { items: TripCheckItem[] }) {
  if (items.length === 0) return <p className="text-xs text-muted">No items for this product.</p>
  return (
    <ul className="space-y-1 text-sm" data-trip-default-list>
      {items.map((i) => <li key={i.key} className="flex items-center gap-2"><CheckCircle2 className="size-4 text-muted" /> {i.label} <span className="text-xs text-muted">D-{i.days}{i.value ? ' · asks for the number' : ''}{i.auto ? ' · ticks itself' : ''}</span></li>)}
    </ul>
  )
}

export const travelDay = (d?: string | null) => (d ? date(d) : '')
