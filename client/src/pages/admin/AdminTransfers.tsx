import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money, plural } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, PageHeader, Spinner, Tabs } from '../../components/ui'
import type { TransferRequest } from '../portal/TransferRequests'

interface VehicleRate { type: string; baseFare: number; perKm: number; minFare: number; seats: number }
interface Settings {
  kmPricing: boolean; distanceMode: 'Estimate' | 'Google'; roadFactor: number; googleKeySet: boolean; googleKeyLast4?: string | null; requests: boolean; publicRequests: boolean
  quoteMinutes: number; firstAcceptMinutes: number; suggestRates: VehicleRate[]; minNoticeHours: number; showApprox?: boolean
}

/** Admin → Transfers: price by km, distance (free estimate or Google Maps), transfer requests and the suggested km rates. */
export default function AdminTransfers() {
  const [tab, setTab] = useState<'settings' | 'requests'>('settings')
  return (
    <>
      <PageHeader title="Transfers" subtitle="Pickup and drop anywhere: price by km on sellers' car rate cards, and transfer requests (quotes or first to accept) when nobody has a price." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'settings', label: 'Settings' }, { value: 'requests', label: 'Requests' }]} />
      {tab === 'settings' ? <SettingsCard /> : <Requests />}
    </>
  )
}

function SettingsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'transfers', 'settings'], queryFn: () => api.get<Settings>('/admin/transfers/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [key, setKey] = useState('')
  useEffect(() => { if (q.data && !s) setS(q.data) }, [q.data, s])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/transfers/settings', { ...s, googleKey: key || null }), onSuccess: (x) => { setS(x); setKey(''); void qc.invalidateQueries({ queryKey: ['admin', 'transfers'] }) } })
  if (!s) return <Spinner />
  const setRate = (i: number, p: Partial<VehicleRate>) => setS({ ...s, suggestRates: s.suggestRates.map((r, k) => (k === i ? { ...r, ...p } : r)) })
  const num = (v: string) => Number(v) || 0
  return (
    <div className="space-y-4">
      <Card title="Price by km and distance">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={s.kmPricing} onChange={(e) => setS({ ...s, kmPricing: e.target.checked })} /> Show sellers' price-by-km cars in transfer search</label>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(['Estimate', 'Google'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setS({ ...s, distanceMode: m })} className={`rounded-xl border p-3 text-left text-sm ${s.distanceMode === m ? 'border-brand bg-brand-light ring-2 ring-brand/20' : 'border-line'}`}>
              <b>{m === 'Estimate' ? 'Free estimate' : 'Google Maps'}</b>
              <span className="block text-xs text-muted">{m === 'Estimate' ? 'Straight-line distance between known places × the road factor. No cost; works for places in the list (about ±15%).' : 'Exact road distance and travel time, and address suggestions. Needs a Google Maps key with billing (Distance Matrix + Places APIs). Falls back to the estimate if Google fails.'}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Input label="Road factor (estimate)" type="number" step="0.05" min={1} max={3} value={String(s.roadFactor)} onChange={(e) => setS({ ...s, roadFactor: num(e.target.value) })} hint="1.3 = roads are 30% longer than the straight line" />
          <Input label={`Google Maps API key${s.googleKeySet ? ` (saved, ends ${s.googleKeyLast4})` : ''}`} type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={s.googleKeySet ? 'Leave empty to keep it' : 'AIza…'} className="sm:col-span-2" hint="Stored encrypted. Restrict the key to the Distance Matrix and Places APIs in Google Cloud." />
        </div>
      </Card>
      <Card title="Transfer requests">
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.requests} onChange={(e) => setS({ ...s, requests: e.target.checked })} /> Agencies can send transfer requests</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.publicRequests} onChange={(e) => setS({ ...s, publicRequests: e.target.checked })} /> Show "log in to send a request" on the public website</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.showApprox !== false} onChange={(e) => setS({ ...s, showApprox: e.target.checked })} /> Show approximate fares per vehicle type (from the suggested km rates) in transfer search, for agents and the public</label>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Input label="Time for quotes (minutes)" type="number" min={10} value={String(s.quoteMinutes)} onChange={(e) => setS({ ...s, quoteMinutes: num(e.target.value) })} />
          <Input label="First to accept: open for (minutes)" type="number" min={5} value={String(s.firstAcceptMinutes)} onChange={(e) => setS({ ...s, firstAcceptMinutes: num(e.target.value) })} />
          <Input label="Minimum notice (hours)" type="number" min={0} value={String(s.minNoticeHours)} onChange={(e) => setS({ ...s, minNoticeHours: num(e.target.value) })} />
        </div>
        <p className="mt-4 text-sm font-semibold">Suggested km rates (first to accept, ₹)</p>
        <p className="text-xs text-muted">The offered price = max(minimum, base + per km × km) per vehicle, × 2 for a return. Placeholder rates until you set real ones.</p>
        <div className="mt-2 space-y-2">
          {s.suggestRates.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr_1fr_auto]">
              <input className="input" value={r.type} onChange={(e) => setRate(i, { type: e.target.value })} aria-label="Vehicle" />
              <input className="input" type="number" min={1} value={r.seats} onChange={(e) => setRate(i, { seats: num(e.target.value) })} aria-label="Seats" title="Seats" />
              <input className="input" type="number" min={0} value={r.baseFare} onChange={(e) => setRate(i, { baseFare: num(e.target.value) })} aria-label="Base fare" title="Base fare" />
              <input className="input" type="number" min={0} step="0.5" value={r.perKm} onChange={(e) => setRate(i, { perKm: num(e.target.value) })} aria-label="Per km" title="Per km" />
              <input className="input" type="number" min={0} value={r.minFare} onChange={(e) => setRate(i, { minFare: num(e.target.value) })} aria-label="Minimum fare" title="Minimum fare" />
              <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => setS({ ...s, suggestRates: s.suggestRates.filter((_, k) => k !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <p className="hidden text-xs text-muted sm:grid sm:grid-cols-[1.4fr_1fr_1fr_1fr_1fr_auto] sm:gap-2"><span>Vehicle</span><span>Seats</span><span>Base fare</span><span>Per km</span><span>Minimum</span><span /></p>
          <Button size="sm" variant="outline" onClick={() => setS({ ...s, suggestRates: [...s.suggestRates, { type: 'New vehicle', seats: 4, baseFare: 100, perKm: 15, minFare: 300 }] })}><Plus className="size-4" /> Add vehicle</Button>
        </div>
      </Card>
      <ErrorNote error={save.error} />
      <Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
      <LimitsCard vehicleTypes={s.suggestRates.map((r) => r.type)} />
    </div>
  )
}

function Requests() {
  const q = useQuery({ queryKey: ['admin', 'transfers', 'requests'], queryFn: () => api.get<TransferRequest[]>('/admin/transfers/requests') })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No transfer requests yet" />
  return (
    <div className="table-wrap">
      <table className="table text-sm">
        <thead><tr><th>Request</th><th>Agency</th><th>Route</th><th>Pickup</th><th>Mode</th><th className="text-right">Quotes</th><th>Status</th></tr></thead>
        <tbody>{q.data.map((r) => (
          <tr key={r.id}>
            <td className="font-mono text-xs">{r.reference}</td><td>{r.buyer}</td>
            <td>{r.from} → {r.to}{r.km != null && <span className="block text-xs text-muted">about {Math.round(r.km)} km · {plural(r.suppliersAlerted, 'supplier')} alerted</span>}</td>
            <td className="whitespace-nowrap text-xs">{new Date(r.pickupAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
            <td>{r.mode === 'FirstAccept' ? `First to accept · ${money(r.suggestedPrice, r.currency)}` : 'Quotes'}</td>
            <td className="text-right">{r.quotes.length}{r.quotes.length > 0 && <span className="block text-xs text-muted">from {money(Math.min(...r.quotes.map((x) => x.price)), r.currency)}</span>}</td>
            <td><Badge tone={r.status === 'Booked' ? 'green' : r.status === 'Open' ? 'blue' : 'gray'}>{r.status}</Badge>{r.bookingReference && <span className="block font-mono text-xs">{r.bookingReference}</span>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

interface KmLimit { warnKm: number; blockKm: number }
interface LimitSettings { enabled: boolean; crossBorder: 'allow' | 'warn' | 'block'; allowedPairs: string[]; warnKm: number; blockKm: number; countries: Record<string, KmLimit>; vehicles: Record<string, KmLimit> }
type LimitRow = { name: string } & KmLimit
const toRows = (d: Record<string, KmLimit> | null | undefined): LimitRow[] => Object.entries(d ?? {}).map(([name, k]) => ({ name, ...k }))
const toDict = (rows: LimitRow[]) => Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), { warnKm: r.warnKm, blockKm: r.blockKm }]))

function LimitRows({ rows, set, placeholder, list }: { rows: LimitRow[]; set: (r: LimitRow[]) => void; placeholder: string; list?: string }) {
  const num = (v: string) => Math.max(0, Number(v) || 0)
  const upd = (i: number, p: Partial<LimitRow>) => set(rows.map((x, k) => (k === i ? { ...x, ...p } : x)))
  return (
    <div className="mt-2 space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1.6fr_1fr_1fr_auto] gap-2">
          <input className="input" value={r.name} list={list} placeholder={placeholder} onChange={(e) => upd(i, { name: e.target.value })} aria-label="Name" />
          <input className="input" type="number" min={0} value={r.warnKm} onChange={(e) => upd(i, { warnKm: num(e.target.value) })} aria-label="Warn above km" title="Warn above (km), 0 = none" />
          <input className="input" type="number" min={0} value={r.blockKm} onChange={(e) => upd(i, { blockKm: num(e.target.value) })} aria-label="Block above km" title="Block above (km), 0 = none" />
          <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set(rows.filter((_, k) => k !== i))} aria-label="Remove"><Trash2 className="size-4" /></button>
        </div>
      ))}
      {rows.length > 0 && <p className="grid grid-cols-[1.6fr_1fr_1fr_auto] gap-2 text-xs text-muted"><span /><span>Warn above (km)</span><span>Block above (km)</span><span className="w-8" /></p>}
      <Button size="sm" variant="outline" onClick={() => set([...rows, { name: '', warnKm: 0, blockKm: 0 }])}><Plus className="size-4" /> Add</Button>
    </div>
  )
}

/** Transfer limits (2 Dec 2026): different country and distance, warn (agent may go on) or block (refused). Super admin saves. */
function LimitsCard({ vehicleTypes }: { vehicleTypes: string[] }) {
  const q = useQuery({ queryKey: ['admin', 'transfer-limits'], queryFn: () => api.get<LimitSettings>('/admin/transfer-limits') })
  const [s, setS] = useState<LimitSettings | null>(null)
  const [countries, setCountries] = useState<LimitRow[]>([])
  const [vehicles, setVehicles] = useState<LimitRow[]>([])
  const [pairs, setPairs] = useState('')
  const load = (d: LimitSettings) => { setS(d); setCountries(toRows(d.countries)); setVehicles(toRows(d.vehicles)); setPairs((d.allowedPairs ?? []).join('\n')) }
  useEffect(() => { if (q.data && !s) load(q.data) }, [q.data, s])
  const save = useMutation({
    mutationFn: () => api.put<{ settings: LimitSettings }>('/admin/transfer-limits', { ...s, countries: toDict(countries), vehicles: toDict(vehicles), allowedPairs: pairs.split('\n').map((x) => x.trim()).filter(Boolean) }),
    onSuccess: (x) => load(x.settings),
  })
  if (!s) return <Spinner />
  const num = (v: string) => Math.max(0, Number(v) || 0)
  return (
    <div data-limits-card>
    <Card title="Limits: other country and distance">
      <p className="text-xs text-muted">Checked in transfer search (also places picked on the map), at booking, on transfer requests and when a seller saves a car rate card. <b>Warn</b> = the agent sees a note and may go on (a request asks "Send anyway?"); <b>Block</b> = refused with the reason. 0 = no limit.</p>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Transfer limits on</label>
      <p className="mt-4 text-sm font-semibold">Pickup and drop in different countries</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {(['allow', 'warn', 'block'] as const).map((m) => (
          <button key={m} type="button" onClick={() => setS({ ...s, crossBorder: m })} className={`rounded-xl border p-3 text-left text-sm ${s.crossBorder === m ? 'border-brand bg-brand-light ring-2 ring-brand/20' : 'border-line'}`}>
            <b>{m === 'allow' ? 'Allow' : m === 'warn' ? 'Warn' : 'Block'}</b>
            <span className="block text-xs text-muted">{m === 'allow' ? 'No check.' : m === 'warn' ? 'Shown as a warning (border, permits, insurance).' : 'Refused, except the pairs allowed below.'}</span>
          </button>
        ))}
      </div>
      <label className="mt-3 block text-sm">Country pairs always allowed <span className="text-xs text-muted">(one per line, e.g. India ↔ Nepal)</span>
        <textarea className="input mt-1 min-h-20" value={pairs} onChange={(e) => setPairs(e.target.value)} placeholder={'India ↔ Nepal\nUnited Arab Emirates ↔ Oman'} />
      </label>
      <p className="mt-4 text-sm font-semibold">Distance for every trip</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <Input label="Warn above (km)" type="number" min={0} value={String(s.warnKm)} onChange={(e) => setS({ ...s, warnKm: num(e.target.value) })} />
        <Input label="Block above (km)" type="number" min={0} value={String(s.blockKm)} onChange={(e) => setS({ ...s, blockKm: num(e.target.value) })} />
      </div>
      <p className="mt-4 text-sm font-semibold">Per country <span className="text-xs font-normal text-muted">(the pickup country; replaces the numbers above there)</span></p>
      <LimitRows rows={countries} set={setCountries} placeholder="Country, e.g. United Arab Emirates" />
      <p className="mt-4 text-sm font-semibold">Per vehicle type <span className="text-xs font-normal text-muted">(the lower one counts; a vehicle over its block distance is left out of results)</span></p>
      <datalist id="m4t-limit-vehicles">{vehicleTypes.map((v) => <option key={v} value={v} />)}</datalist>
      <LimitRows rows={vehicles} set={setVehicles} placeholder="Vehicle type, e.g. Sedan" list="m4t-limit-vehicles" />
      <p className="mt-3 text-xs text-muted">Sellers can also set their own longest trip on a price-by-km rate card; a value above the block distance is not accepted.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3"><Button loading={save.isPending} onClick={() => save.mutate()}>Save limits</Button><ErrorNote error={save.error} /></div>
    </Card>
    </div>
  )
}
