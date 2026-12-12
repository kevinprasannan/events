// Travel insurance and rail passes (owner, 25 Nov 2026): the seller's price tables (insurance: trip length × age; rail: pass options ×
// traveller type), the buyer's view at their own level, the booking pickers, "Add travel insurance" at booking, and the agency's licence.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, Select, cx } from './ui'

export type InsRates = { dayBands: number[]; ageBands: number[]; prices: number[][] }
export type InsTable = { dayBands: number[]; ageBands: number[]; prices: (number | null)[][] }
export type RailOpt = { id: string; name: string; class?: string | null; adult: number; youth?: number | null; senior?: number | null; child?: number | null }
export type RailView = { id: string; name: string; class?: string | null; adult: number | null; youth?: number | null; senior?: number | null; child?: number | null }
export type RailPick = { optionId: string; adults: number; youths: number; seniors: number; children: number }

const parse = <T,>(v: unknown): T | null => { try { return v == null || v === '' ? null : typeof v === 'string' ? JSON.parse(v) as T : v as T } catch { return null } }
export const readRates = (v: unknown) => parse<InsRates>(v)
export const readTable = (v: unknown) => parse<InsTable>(v)
export const readRail = <T = RailView,>(v: unknown) => parse<T[]>(v)
const ageLabel = (bands: number[], i: number) => `${i === 0 ? 0 : bands[i - 1] + 1}–${bands[i]} yrs`
const dayLabel = (bands: number[], i: number) => `${i === 0 ? 1 : bands[i - 1] + 1}–${bands[i]} days`

export const DEFAULT_RATES: InsRates = { dayBands: [7, 15, 30, 60, 90, 180], ageBands: [40, 60, 70, 80], prices: Array.from({ length: 6 }, () => [0, 0, 0, 0]) }

/** Seller: the price per traveller by trip length (rows) and age (columns); 0 = not covered. */
export function InsuranceRatesEditor({ value, onChange, currency }: { value: InsRates | null; onChange: (v: InsRates) => void; currency: string }) {
  const r = value ?? DEFAULT_RATES
  const set = (p: Partial<InsRates>) => onChange({ ...r, ...p })
  const num = (s: string) => Math.max(0, Number(s) || 0)
  return (
    <div className="space-y-2 rounded-xl border border-line p-3" data-ins-editor>
      <p className="text-sm font-semibold">Price per traveller ({currency}) by trip length and age <span className="font-normal text-muted">· 0 = not covered</span></p>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead><tr><th className="p-1 text-left text-xs text-muted">Trip up to (days) \ age up to</th>
            {r.ageBands.map((a, j) => <th key={j} className="p-1"><input className="input h-8 w-20 py-1 text-xs" type="number" min={0} max={120} value={a} aria-label={`Age band ${j + 1}`} onChange={(e) => set({ ageBands: r.ageBands.map((x, k) => (k === j ? num(e.target.value) : x)) })} /></th>)}
            <th className="p-1"><button type="button" className="text-xs font-semibold text-brand" disabled={r.ageBands.length >= 10} onClick={() => set({ ageBands: [...r.ageBands, (r.ageBands.at(-1) ?? 60) + 10], prices: r.prices.map((row) => [...row, 0]) })}>+ age</button></th></tr></thead>
          <tbody>{r.dayBands.map((d, i) => (
            <tr key={i}>
              <td className="p-1"><input className="input h-8 w-20 py-1 text-xs" type="number" min={1} max={400} value={d} aria-label={`Trip length ${i + 1}`} onChange={(e) => set({ dayBands: r.dayBands.map((x, k) => (k === i ? num(e.target.value) : x)) })} /></td>
              {r.ageBands.map((_, j) => <td key={j} className="p-1"><input className="input h-8 w-24 py-1 text-xs" type="number" min={0} step="0.01" value={r.prices[i]?.[j] ?? 0} aria-label={`Price ${i + 1}-${j + 1}`}
                onChange={(e) => set({ prices: r.prices.map((row, k) => (k === i ? row.map((p, m) => (m === j ? num(e.target.value) : p)) : row)) })} /></td>)}
              <td className="p-1">{r.dayBands.length > 1 && <button type="button" aria-label="Remove row" onClick={() => set({ dayBands: r.dayBands.filter((_, k) => k !== i), prices: r.prices.filter((_, k) => k !== i) })}><Trash2 className="size-3.5 text-muted" /></button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="text-xs font-semibold text-brand" disabled={r.dayBands.length >= 20} onClick={() => set({ dayBands: [...r.dayBands, (r.dayBands.at(-1) ?? 30) + 30], prices: [...r.prices, r.ageBands.map(() => 0)] })}>+ trip length</button>
        {r.ageBands.length > 1 && <button type="button" className="text-xs text-muted" onClick={() => set({ ageBands: r.ageBands.slice(0, -1), prices: r.prices.map((row) => row.slice(0, -1)) })}>− last age band</button>}
      </div>
      <p className="text-xs text-muted">This is your own price; each agent gets it with their markup, like every listing. The lowest price becomes the "from" price.</p>
    </div>
  )
}

/** Seller: rail pass options with a price per traveller type (youth / senior empty = adult price; child empty = no child fare, 0 = free). */
export function RailOptionsEditor({ value, onChange, currency }: { value: RailOpt[] | null; onChange: (v: RailOpt[]) => void; currency: string }) {
  const list = value ?? []
  const set = (i: number, p: Partial<RailOpt>) => onChange(list.map((o, k) => (k === i ? { ...o, ...p } : o)))
  const opt = (s: string) => (s === '' ? null : Math.max(0, Number(s) || 0))
  return (
    <div className="space-y-2 rounded-xl border border-line p-3" data-rail-editor>
      <p className="text-sm font-semibold">Pass options ({currency} per traveller) <span className="font-normal text-muted">· optional: without options the listing has one price per pass</span></p>
      {list.map((o, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 rounded-lg bg-paper p-2 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_auto]">
          <Input label={i === 0 ? 'Option' : undefined} placeholder="4 travel days in 1 month" value={o.name} onChange={(e) => set(i, { name: e.target.value })} required />
          <Input label={i === 0 ? 'Class' : undefined} placeholder="2nd class" value={o.class ?? ''} onChange={(e) => set(i, { class: e.target.value })} />
          <Input label={i === 0 ? 'Adult' : undefined} type="number" min={0} value={o.adult || ''} onChange={(e) => set(i, { adult: Number(e.target.value) || 0 })} required />
          <Input label={i === 0 ? 'Youth' : undefined} type="number" min={0} value={o.youth ?? ''} onChange={(e) => set(i, { youth: opt(e.target.value) })} />
          <Input label={i === 0 ? 'Senior' : undefined} type="number" min={0} value={o.senior ?? ''} onChange={(e) => set(i, { senior: opt(e.target.value) })} />
          <Input label={i === 0 ? 'Child' : undefined} type="number" min={0} value={o.child ?? ''} onChange={(e) => set(i, { child: opt(e.target.value) })} />
          <div className={cx('flex items-end', i === 0 && 'sm:pt-6')}><button type="button" aria-label="Remove option" onClick={() => onChange(list.filter((_, k) => k !== i))}><Trash2 className="size-4 text-muted" /></button></div>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" onClick={() => onChange([...list, { id: '', name: '', class: '', adult: 0, youth: null, senior: null, child: null }])}><Plus className="size-3.5" /> Add a pass option</Button>
    </div>
  )
}

/** Buyer, listing page: the insurance price table at the buyer's level. */
export function InsuranceTableView({ t, currency }: { t: InsTable; currency: string }) {
  return (
    <div className="overflow-x-auto" data-ins-table>
      <table className="table text-sm">
        <thead><tr><th>Trip length</th>{t.ageBands.map((_, j) => <th key={j} className="text-right">{ageLabel(t.ageBands, j)}</th>)}</tr></thead>
        <tbody>{t.dayBands.map((_, i) => <tr key={i}><td>{dayLabel(t.dayBands, i)}</td>{t.prices[i].map((p, j) => <td key={j} className="text-right tabular-nums">{p == null ? <span className="text-muted">—</span> : money(p, currency)}</td>)}</tr>)}</tbody>
      </table>
      <p className="mt-1 text-xs text-muted">Price per traveller. — = not covered. Log in / connect to see prices if they are hidden.</p>
    </div>
  )
}

/** Buyer, listing page: rail pass options at the buyer's level. */
export function RailPricesView({ list, currency }: { list: RailView[]; currency: string }) {
  const m = (v?: number | null) => (v == null ? '—' : v === 0 ? 'Free' : money(v, currency))
  return (
    <div className="overflow-x-auto" data-rail-table>
      <table className="table text-sm">
        <thead><tr><th>Pass</th><th>Class</th><th className="text-right">Adult</th><th className="text-right">Youth</th><th className="text-right">Senior</th><th className="text-right">Child</th></tr></thead>
        <tbody>{list.map((o) => <tr key={o.id}><td>{o.name}</td><td>{o.class}</td><td className="text-right">{m(o.adult)}</td><td className="text-right">{m(o.youth ?? o.adult)}</td><td className="text-right">{m(o.senior ?? o.adult)}</td><td className="text-right">{m(o.child)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

/** Booking form, insurance: the trip length; the ages come from the travellers' rows. */
export function InsurancePicker({ days, onDays, count, onCount, from, to }: { days: number; onDays: (d: number) => void; count: number; onCount: (n: number) => void; from?: string; to?: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 rounded-xl bg-paper p-3" data-ins-picker>
      <Input label="Trip length (days)" type="number" min={1} max={400} value={days} onChange={(e) => onDays(Math.max(1, Number(e.target.value) || 1))} hint={from && to ? `${date(from)} – ${date(to)}` : 'From the first to the last day of the trip'} />
      <Input label="Travellers" type="number" min={1} max={30} value={count} onChange={(e) => onCount(Math.min(30, Math.max(1, Number(e.target.value) || 1)))} hint="Enter each traveller's age below" />
    </div>
  )
}

/** Booking form, rail: the pass option and travellers by type. */
export function RailPicker({ list, value, onChange, currency }: { list: RailView[]; value: RailPick; onChange: (v: RailPick) => void; currency: string }) {
  const o = list.find((x) => x.id === value.optionId)
  const n = (k: keyof RailPick, label: string, hide?: boolean) => hide ? null : (
    <Input label={label} type="number" min={0} max={30} value={value[k] as number} onChange={(e) => onChange({ ...value, [k]: Math.max(0, Number(e.target.value) || 0) })} />
  )
  return (
    <div className="space-y-2 rounded-xl bg-paper p-3" data-rail-picker>
      <Select label="Pass" value={value.optionId} onChange={(e) => onChange({ ...value, optionId: e.target.value })}>
        {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.class ? ` · ${x.class}` : ''}{x.adult != null ? ` · adult ${money(x.adult, currency)}` : ''}</option>)}
      </Select>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{n('adults', 'Adults')}{n('youths', 'Youths')}{n('seniors', 'Seniors')}{n('children', 'Children', o?.child == null)}</div>
    </div>
  )
}

type Quote = { inventoryId: number; title: string; seller: string; insurer?: string | null; planType?: string | null; region?: string | null; sumInsured?: string | null; total: number; currency: string; access: string }
export type InsuranceAddOnValue = { plan: Quote; days: number; ages: number[] } | null

/** "Add travel insurance" in the booking form of holidays, flights, visas and cruises: plans this agent can book, priced for the trip. */
export function InsuranceAddOn({ ages, defaultDays, value, onChange }: { ages: (number | null)[]; defaultDays: number; value: InsuranceAddOnValue; onChange: (v: InsuranceAddOnValue) => void }) {
  const [on, setOn] = useState(!!value)
  const [days, setDays] = useState(defaultDays)
  useEffect(() => setDays(defaultDays), [defaultDays])
  const known = ages.filter((a): a is number => a != null && a >= 0)
  const ready = on && known.length > 0 && known.length === ages.length
  const q = useQuery({ queryKey: ['ins-quotes', days, known.join(',')], queryFn: () => api.get<Quote[]>(`/insurance/quotes?days=${days}&ages=${known.join(',')}`), enabled: ready, retry: false })
  useEffect(() => { if (!on) onChange(null) }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (value && (value.days !== days || value.ages.join(',') !== known.join(','))) onChange(null) }, [days, known.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="rounded-xl border border-line p-3" data-ins-addon>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={on} onChange={(e) => setOn(e.target.checked)} /><ShieldCheck className="size-4 text-brand" /> Add travel insurance</label>
      {on && (
        <div className="mt-2 space-y-2">
          <Input label="Trip length (days)" type="number" min={1} max={400} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} className="max-w-40" />
          {!ready ? <p className="text-xs text-muted">Enter every traveller's age below to see the plans.</p> : q.isLoading ? <p className="text-xs text-muted">Looking for plans…</p> : !q.data?.length ? <p className="text-xs text-muted">No plan covers this trip and these ages.</p> : (
            <div className="space-y-1.5">{q.data.map((p) => (
              <label key={p.inventoryId} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm', value?.plan.inventoryId === p.inventoryId ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="radio" name="ins-plan" className="mt-1 accent-brand" checked={value?.plan.inventoryId === p.inventoryId} onChange={() => onChange({ plan: p, days, ages: known })} />
                <span className="flex-1"><b>{p.title}</b><span className="block text-xs text-muted">{[p.insurer, p.planType, p.region, p.sumInsured && `cover ${p.sumInsured}`, p.seller].filter(Boolean).join(' · ')}</span></span>
                <b className="tabular-nums">{money(p.total, p.currency)}</b>
              </label>
            ))}</div>
          )}
          <ErrorNote error={q.error} />
          {value && <p className="text-xs text-muted">Booked with {value.plan.seller} right after this booking (its own booking and policy).</p>}
        </div>
      )}
    </div>
  )
}

/** My Profile: the agency's insurance licence (IRDAI / POSP), verified by MP4 before other agents see its insurance plans. */
export function InsuranceLicenceCard() {
  const q = useQuery({ queryKey: ['insurance-licence'], queryFn: () => api.get<{ number: string | null; type: string | null; insurer: string | null; verifiedAt: string | null }>('/account/insurance-licence') })
  const [f, setF] = useState<{ number: string; type: string; insurer: string } | null>(null)
  const d = q.data
  const v = f ?? { number: d?.number ?? '', type: d?.type ?? 'IRDAI corporate agent', insurer: d?.insurer ?? '' }
  const save = useMutation({ mutationFn: () => api.put('/account/insurance-licence', v), onSuccess: () => { setF(null); void q.refetch() } })
  const status = useMemo(() => !d?.number ? null : d.verifiedAt ? <Badge tone="green">Verified {date(d.verifiedAt)}</Badge> : <Badge tone="amber">Waiting for MP4 to verify</Badge>, [d])
  return (
    <Card title={<span className="flex items-center gap-2" data-ins-licence><ShieldCheck className="size-4 text-brand" /> Insurance licence {status}</span>}>
      <p className="mb-3 text-sm text-muted">Only agencies licensed to sell insurance (IRDAI corporate agent, broker or POSP) can list travel insurance. MP4 checks the licence before other agents see your plans.</p>
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="Licence / POSP number" value={v.number} onChange={(e) => setF({ ...v, number: e.target.value })} required />
        <Select label="Type" value={v.type} onChange={(e) => setF({ ...v, type: e.target.value })}>{['IRDAI corporate agent', 'IRDAI broker', 'POSP', 'Insurer (direct)', 'Other licence'].map((t) => <option key={t}>{t}</option>)}</Select>
        <Input label="Insurer(s) you work with" value={v.insurer} onChange={(e) => setF({ ...v, insurer: e.target.value })} />
        <div className="sm:col-span-3 flex items-center gap-3"><Button type="submit" size="sm" loading={save.isPending}>Save</Button>{d?.number && v.number !== d.number && <span className="text-xs text-muted">A new number is checked again by MP4.</span>}</div>
        <div className="sm:col-span-3"><ErrorNote error={save.error} /></div>
      </form>
    </Card>
  )
}

/** Admin → Marketplace → Insurance licences: verify agencies' licences (or refuse with a reason). */
export function AdminInsuranceLicences() {
  const q = useQuery({ queryKey: ['admin', 'insurance-licences'], queryFn: () => api.get<{ userId: number; agency: string; city: string; plan: string; number: string | null; type: string | null; insurer: string | null; verifiedAt: string | null; plans: number }[]>('/admin/insurance-licences') })
  const act = useMutation({ mutationFn: (x: { id: number; verify: boolean; note?: string | null }) => api.post(`/admin/insurance-licences/${x.id}`, { verify: x.verify, note: x.note ?? null }), onSuccess: () => void q.refetch() })
  return (
    <Card title="Insurance licences">
      <Notice>Agencies list travel insurance only with an IRDAI licence / POSP number. Their plans are hidden from other agents until you verify the licence here. Check the number on the IRDAI website or the insurer's letter.</Notice>
      {!q.data?.length ? <p className="mt-3 text-sm text-muted">No agency has entered a licence yet.</p> : (
        <div className="table-wrap mt-3"><table className="table" data-admin-ins>
          <thead><tr><th>Agency</th><th>Licence</th><th>Insurer</th><th>Plans</th><th>Status</th><th /></tr></thead>
          <tbody>{q.data.map((r) => (
            <tr key={r.userId}><td>{r.agency}<span className="block text-xs text-muted">{r.city} · {r.plan}</span></td><td className="text-sm">{r.number}<span className="block text-xs text-muted">{r.type}</span></td><td className="text-sm">{r.insurer}</td><td>{r.plans}</td>
              <td>{r.verifiedAt ? <Badge tone="green">Verified {date(r.verifiedAt)}</Badge> : <Badge tone="amber">To verify</Badge>}</td>
              <td className="whitespace-nowrap">{!r.verifiedAt ? <Button size="sm" onClick={() => act.mutate({ id: r.userId, verify: true })}>Verify</Button>
                : <Button size="sm" variant="outline" onClick={async () => { const { promptBox } = await import('./Dialogs'); const note = await promptBox('Why is the licence not accepted? The agency is told.', ''); if (note?.trim()) act.mutate({ id: r.userId, verify: false, note }) }}>Withdraw</Button>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      <ErrorNote error={act.error} />
    </Card>
  )
}
