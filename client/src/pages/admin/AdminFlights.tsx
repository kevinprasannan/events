import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Select, Spinner, Tabs } from '../../components/ui'
import { REQUEST_LABEL, REQUEST_TONE, type FlightRequestRow } from '../portal/Flights'

type ApiMode = 'Off' | 'Simulated' | 'Custom'
interface Settings {
  enabled: boolean; roundTripFares: boolean; separateLegs: boolean; multiCity: boolean; portalSearch: boolean
  publicMode: 'Off' | 'LoginToSee' | 'Prices'; maxPassengers: number
  apiMode: ApiMode; apiLabel: string; apiUrl?: string | null; apiKeyHeader?: string | null; apiKeySet: boolean; apiKey?: string | null
  listPath?: string | null; fieldPaths: Record<string, string>; apiMarkupPercent: number; apiForPublic: boolean
}
const FIELD_LABELS: Record<string, string> = {
  airline: 'Airline name', flightNumber: 'Flight number', aircraft: 'Aircraft', departTime: 'Departure time', arriveTime: 'Arrival time',
  duration: 'Duration', stops: 'Stops', price: 'Price (required)', currency: 'Currency', baggage: 'Baggage', refundable: 'Refund policy',
}

export default function AdminFlights() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'requests' ? 'requests' : 'settings'
  return (
    <>
      <PageHeader title="Flight search" subtitle="Search across every seller's airline fares, plus an optional live airline API. Choose who can search and how return trips work." />
      <div className="mb-5"><Tabs value={tab} onChange={(v) => setParams(v === 'requests' ? { tab: 'requests' } : {})} tabs={[{ value: 'settings', label: 'Settings' }, { value: 'requests', label: 'Airline fare requests' }]} /></div>
      {tab === 'requests' ? <Requests /> : <SettingsForm />}
    </>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-semibold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  )
}

function SettingsForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-flight-settings'], queryFn: () => api.get<Settings>('/admin/flights/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) setS({ ...q.data, apiKey: null }) }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put<Settings>('/admin/flights/settings', s),
    onSuccess: (d) => { setS({ ...d, apiKey: null }); setSaved(true); void qc.invalidateQueries({ queryKey: ['flight-options'] }); setTimeout(() => setSaved(false), 2500) },
  })
  const [test, setTest] = useState({ from: 'DEL', to: 'DXB', date: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10) })
  const run = useMutation({ mutationFn: () => api.post<{ count: number; sample: unknown[] }>('/admin/flights/test', test) })
  if (q.isLoading || !s) return <Spinner />
  const set = (p: Partial<Settings>) => setS({ ...s, ...p })

  return (
    <div className="space-y-5">
      <Card title="Who can search">
        <div className="grid gap-4 md:grid-cols-2">
          <Toggle label="Flight search is on" hint="For agents on the platform (Search & book → Search → Flights)." checked={s.enabled} onChange={(v) => set({ enabled: v })} />
          <Toggle label="On agents' own portals" hint="Portal visitors search the owner's own and suppliers' fares, at the portal's markup." checked={s.portalSearch} onChange={(v) => set({ portalSearch: v })} />
          <Select label="Public search (home page)" value={s.publicMode} onChange={(e) => set({ publicMode: e.target.value as Settings['publicMode'] })}
            hint="Public results always use the Open price. Booking always needs an agent login.">
            <option value="Prices">Show results with Open prices</option>
            <option value="LoginToSee">Show results, prices after login</option>
            <option value="Off">Off (logged-in agents only)</option>
          </Select>
          <Input label="Max passengers per search" type="number" min={1} max={20} value={s.maxPassengers} onChange={(e) => set({ maxPassengers: Number(e.target.value) })} hint="Bigger groups use group requests." />
        </div>
      </Card>

      <Card title="Trip types">
        <div className="grid gap-4 md:grid-cols-3">
          <Toggle label="Return: pick onward + return" hint="Buyer chooses each way separately, even from different sellers." checked={s.separateLegs} onChange={(v) => set({ separateLegs: v })} />
          <Toggle label="Return: round-trip fares" hint="Listings the seller marked as Round trip (one price for both ways)." checked={s.roundTripFares} onChange={(v) => set({ roundTripFares: v })} />
          <Toggle label="Multi-city" hint="Up to 6 flights in one search." checked={s.multiCity} onChange={(v) => set({ multiCity: v })} />
        </div>
        {!s.separateLegs && !s.roundTripFares && <div className="mt-3"><Notice tone="amber">With both return options off, return searches find nothing.</Notice></div>}
      </Card>

      <Card title="Live airline API (optional)">
        <div className="space-y-4">
          <p className="text-sm text-muted">Hidden for now: booking these fares would need the MP4 team to handle the booking, and MP4 is only the technology provider. Agencies connect their own airline / consolidator accounts in Supplier APIs instead, and their fares show in flight search.</p>
          <div className="grid gap-4 md:grid-cols-3">
            <Select label="Source" value={s.apiMode} onChange={(e) => set({ apiMode: e.target.value as ApiMode })}>
              <option value="Off">Off</option>
              <option value="Simulated">Simulated (development PC only)</option>
              <option value="Custom">Custom JSON API</option>
            </Select>
            <Input label="Label shown to buyers" value={s.apiLabel} onChange={(e) => set({ apiLabel: e.target.value })} placeholder="Direct airline NDC" />
            <Input label="Platform markup on API fares (%)" type="number" min={0} max={50} step="0.5" value={s.apiMarkupPercent} onChange={(e) => set({ apiMarkupPercent: Number(e.target.value) })} />
          </div>
          <Toggle label="Show API fares on the public search" checked={s.apiForPublic} onChange={(v) => set({ apiForPublic: v })} />
          {s.apiMode === 'Custom' && (
            <div className="space-y-4 rounded-xl border border-line p-4">
              <Input label="API address" value={s.apiUrl ?? ''} onChange={(e) => set({ apiUrl: e.target.value })}
                placeholder="https://api.example.com/flights?origin={from}&destination={to}&date={date}&adults={adults}&cabin={cabin}&key={key}"
                hint="Placeholders: {from} {to} {date} (yyyy-mm-dd) {adults} {children} {infants} {cabin} {key}" />
              <div className="grid gap-4 md:grid-cols-3">
                <Input label="Send key in header (optional)" value={s.apiKeyHeader ?? ''} onChange={(e) => set({ apiKeyHeader: e.target.value })} placeholder="X-Api-Key" />
                <Input label="API key" type="password" autoComplete="new-password" value={s.apiKey ?? ''} onChange={(e) => set({ apiKey: e.target.value })} placeholder={s.apiKeySet ? 'Stored (type to replace)' : 'Not set'} hint="Stored encrypted." />
                <Input label="Results list path" value={s.listPath ?? ''} onChange={(e) => set({ listPath: e.target.value })} placeholder="data.offers[]" hint="Where the list of flights is in the answer." />
              </div>
              <div>
                <p className="label">Fields inside each result (path from one result)</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.keys(FIELD_LABELS).map((f) => (
                    <Input key={f} label={FIELD_LABELS[f]} value={s.fieldPaths[f] ?? ''} onChange={(e) => set({ fieldPaths: { ...s.fieldPaths, [f]: e.target.value } })} placeholder={f === 'price' ? 'price.total' : ''} />
                  ))}
                </div>
              </div>
            </div>
          )}
          {s.apiMode !== 'Off' && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl bg-paper p-3">
              <Input label="Test from" value={test.from} onChange={(e) => setTest({ ...test, from: e.target.value.toUpperCase() })} className="w-24" />
              <Input label="To" value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value.toUpperCase() })} className="w-24" />
              <Input label="Date" type="date" value={test.date} onChange={(e) => setTest({ ...test, date: e.target.value })} />
              <Button variant="outline" loading={run.isPending} onClick={() => run.mutate()}>Test saved settings</Button>
              {run.data && <span className="text-sm text-emerald-700">{plural(run.data.count, 'flight')} found</span>}
            </div>
          )}
          <ErrorNote error={run.error} />
          {run.data && run.data.count > 0 && <pre className="max-h-60 overflow-auto rounded-lg bg-ink p-3 text-xs text-white">{JSON.stringify(run.data.sample, null, 2)}</pre>}
        </div>
      </Card>

      <ErrorNote error={save.error} />
      <div className="flex items-center justify-end gap-3">
        {saved && <span className="text-sm text-emerald-700">Saved</span>}
        <Button loading={save.isPending} onClick={() => save.mutate()}>Save settings</Button>
      </div>
    </div>
  )
}

function Requests() {
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['admin-flight-requests', status], queryFn: () => api.get<FlightRequestRow[]>(`/admin/flights/requests${status ? `?status=${status}` : ''}`) })
  const [edit, setEdit] = useState<Record<number, { status: string; note: string }>>({})
  const save = useMutation({
    mutationFn: (r: FlightRequestRow) => api.post(`/admin/flights/requests/${r.id}`, { status: edit[r.id]?.status ?? r.status, note: edit[r.id]?.note ?? null }),
    onSuccess: () => { setEdit({}); void qc.invalidateQueries({ queryKey: ['admin-flight-requests'] }) },
  })
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="w-48">
          <option value="">All requests</option>{Object.entries(REQUEST_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
      <ErrorNote error={q.error || save.error} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No fare requests">Requests appear when an agent books a fare from the airline API.</Empty> : (
        <div className="space-y-3">
          {q.data.map((r) => {
            const e = edit[r.id] ?? { status: r.status, note: '' }
            return (
              <div key={r.id} className="card p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p><span className="font-mono font-bold text-brand">{r.reference}</span> <Badge tone={REQUEST_TONE[r.status]}>{REQUEST_LABEL[r.status]}</Badge></p>
                    <p className="mt-1 font-semibold">{r.flight} · {date(r.travelDate)}</p>
                    <p className="text-muted">{r.source} · quoted {money(r.quotedTotal, r.currency)} · {r.adults} adult{r.adults > 1 ? 's' : ''}{r.children ? `, ${r.children} child` : ''}{r.infants ? `, ${r.infants} infant` : ''}</p>
                    <p className="text-muted">Agent: <b className="text-ink">{r.agent?.agencyName ?? 'Visitor'}</b>{r.agent ? ` (${r.agent.contactName}, ${r.agent.city})` : ''}{r.agentPhone ? ` · ${r.agentPhone}` : ''}{r.agentEmail ? ` · ${r.agentEmail}` : ''}</p>
                    <p className="text-muted">Passengers: {r.travellers.map((t) => t.name).join(', ')}{r.customerPhone ? ` · customer ${r.customerPhone}` : ''}</p>
                    {r.notes && <p className="text-muted">Notes: {r.notes}</p>}
                    {r.adminNote && <p className="text-muted">Last note: {r.adminNote}</p>}
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <Select value={e.status} onChange={(x) => setEdit({ ...edit, [r.id]: { ...e, status: x.target.value } })} aria-label="Status" className="w-36">
                      {Object.entries(REQUEST_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                    <input className="input w-56" placeholder="Note to the agent (PNR, new fare…)" value={e.note} onChange={(x) => setEdit({ ...edit, [r.id]: { ...e, note: x.target.value } })} />
                    <Button size="sm" loading={save.isPending && save.variables?.id === r.id} onClick={() => save.mutate(r)}>Update</Button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
