import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FlaskConical, KeyRound, Pencil, Plug, Plus, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../../lib/categories'
import { money } from '../../lib/format'
import type { InventoryCategory, PriceProvider, StsnpConfig } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'

type Kind = PriceProvider['kind']
interface Form {
  id?: number; name: string; kind: Kind; isActive: boolean; apiKey: string; clearKey: boolean; apiKeyHint?: string | null
  costPerCall: string; freeCallsPerMonth: string; label: string; categories: InventoryCategory[]
  urlTemplate: string; pricePath: string; carrierPath: string; linkPath: string; authHeader: string
  stsnp: StsnpConfig
}
const STSNP_DEFAULT: StsnpConfig = { loginUrl: 'https://otaappservice.mywebcheck.in/api/user/auth/login', username: '', loginBody: '', tokenPath: '', agentId: 'web-guest', tenantId: '', module: '', cabin: 'E' }
const blank: Form = {
  name: '', kind: 'Custom', isActive: true, apiKey: '', clearKey: false, costPerCall: '0', freeCallsPerMonth: '0', label: '', categories: ['Airline'],
  urlTemplate: '', pricePath: '', carrierPath: '', linkPath: '', authHeader: '', stsnp: { ...STSNP_DEFAULT },
}
const PLACEHOLDERS = ['from', 'to', 'date', 'return', 'currency', 'gl', 'hotel', 'city', 'destination', 'checkin', 'checkout', 'title', 'airline', 'key']

interface TestResult { listing: string; label: string; fields: Record<string, string>; url?: string | null; price?: number | null; currency: string; carrier?: string | null; link?: string | null; level?: string | null; error?: string | null; raw?: string | null }

/** Admin: plug in price APIs (SerpApi today, any JSON API tomorrow) without code changes. */
export default function AdminProviders() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'providers'], queryFn: () => api.get<PriceProvider[]>('/admin/deals/providers') })
  const [form, setForm] = useState<Form | null>(null)
  const [testing, setTesting] = useState<PriceProvider | null>(null)
  const del = useMutation({ mutationFn: (id: number) => api.del(`/admin/deals/providers/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin'] }) })

  if (isLoading || !data) return <Spinner />
  const edit = (p: PriceProvider) => setForm({
    id: p.id, name: p.name, kind: p.kind, isActive: p.isActive, apiKey: '', clearKey: false, apiKeyHint: p.apiKeyHint,
    costPerCall: String(p.costPerCall), freeCallsPerMonth: String(p.freeCallsPerMonth), label: p.label ?? '', categories: p.categories,
    urlTemplate: p.urlTemplate ?? '', pricePath: p.pricePath ?? '', carrierPath: p.carrierPath ?? '', linkPath: p.linkPath ?? '', authHeader: p.authHeader ?? '',
    stsnp: { ...STSNP_DEFAULT, ...(p.stsnp ?? {}) },
  })

  return (
    <>
      <PageHeader title="Price APIs" subtitle="Connect the services that supply market prices. Add a key, switch providers or plug in a new API at any time."
        action={<Button onClick={() => setForm({ ...blank })}><Plus className="size-4" /> Add API</Button>} />
      <Notice>
        <b>Free to start:</b> SerpApi's free plan gives about 250 Google Flights / Hotels searches a month (serpapi.com). Amadeus' free self-service API closed in July 2026.
        For any other provider (Skyscanner, Kiwi, Duffel, your own GDS feed…) add a <b>Custom API</b>: enter its URL with placeholders and where the price is in the answer, then press <b>Test</b>.
      </Notice>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {data.map((p) => {
          const freeLeft = p.freeCallsPerMonth > 0 ? Math.max(0, p.freeCallsPerMonth - p.callsMonth) : null
          return (
            <Card key={p.id} title={<span className="flex items-center gap-2"><Plug className="size-4 text-accent" /> {p.name}</span>}
              action={<div className="flex gap-1">
                <Button size="sm" variant="ghost" title="Test" onClick={() => setTesting(p)}><FlaskConical className="size-4" /></Button>
                <Button size="sm" variant="ghost" title="Edit" onClick={() => edit(p)}><Pencil className="size-4" /></Button>
                <Button size="sm" variant="ghost" title="Delete" onClick={async () => { if (await confirmBox(`Delete ${p.name}?`)) del.mutate(p.id) }}><Trash2 className="size-4 text-red-600" /></Button>
              </div>}>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={p.usable ? 'green' : p.isActive ? 'amber' : 'gray'}>{p.usable ? 'Active' : p.isActive ? 'Needs setup' : 'Off'}</Badge>
                <Badge tone="blue">{p.kind === 'SerpApi' ? 'SerpApi · Google' : p.kind === 'Simulated' ? 'Test mode' : p.kind === 'Stsnp' ? 'STSNP · flights' : p.kind === 'StsnpHotel' ? 'STSNP · hotels' : 'Custom API'}</Badge>
                {p.categories.map((c) => <Badge key={c} tone="brand">{CATEGORY_MAP[c]?.label}</Badge>)}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-xs text-muted">{p.kind === 'Stsnp' || p.kind === 'StsnpHotel' ? `Login${p.stsnp?.username ? ` (${p.stsnp.username})` : ''}` : 'API key'}</dt><dd className="flex items-center gap-1">{p.kind === 'Simulated' ? '—' : p.apiKeyHint ? <><KeyRound className="size-3.5 text-emerald-600" /> {p.apiKeyHint}</> : <span className="text-amber-700">Not set</span>}</dd></div>
                <div><dt className="text-xs text-muted">Cost per call</dt><dd>{money(p.costPerCall)}</dd></div>
                <div><dt className="text-xs text-muted">Calls today / this month</dt><dd>{p.callsToday} / {p.callsMonth}</dd></div>
                <div><dt className="text-xs text-muted">Free calls left this month</dt><dd>{freeLeft ?? '—'}</dd></div>
              </dl>
              {(p.kind === 'Custom' || p.kind === 'Stsnp' || p.kind === 'StsnpHotel') && <p className="mt-2 truncate font-mono text-[11px] text-muted" title={p.urlTemplate ?? ''}>{p.urlTemplate}</p>}
            </Card>
          )
        })}
      </div>

      {form && <ProviderModal form={form} onClose={() => setForm(null)} />}
      {testing && <TestModal provider={testing} onClose={() => setTesting(null)} />}
    </>
  )
}

function ProviderModal({ form: initial, onClose }: { form: Form; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState(initial)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((s) => ({ ...s, [k]: v }))
  const setS = (k: keyof StsnpConfig, v: string) => setF((s) => ({ ...s, stsnp: { ...s.stsnp, [k]: v } }))
  const stsnp = f.kind === 'Stsnp' || f.kind === 'StsnpHotel'
  const hotel = f.kind === 'StsnpHotel'
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, costPerCall: Number(f.costPerCall || 0), freeCallsPerMonth: Number(f.freeCallsPerMonth || 0), apiKey: f.apiKey || null,
        categories: f.kind === 'Stsnp' ? ['Airline'] : f.kind === 'StsnpHotel' ? ['Hotel'] : f.categories, stsnp: stsnp ? f.stsnp : null }
      return f.id ? api.put(`/admin/deals/providers/${f.id}`, body) : api.post('/admin/deals/providers', body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${initial.name}` : 'Add a price API'} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" value={f.name} onChange={(e) => set('name', e.target.value)} required placeholder="e.g. Skyscanner partner API" />
          <Select label="Type" value={f.kind} onChange={(e) => set('kind', e.target.value as Kind)}>
            <option value="SerpApi">SerpApi (Google Flights & Hotels)</option>
            <option value="Stsnp">STSNP (OTA flight search)</option>
            <option value="StsnpHotel">STSNP Hotels (OTA hotel search)</option>
            <option value="Custom">Custom JSON API</option>
            <option value="Simulated">Test mode (simulated, development only)</option>
          </Select>
        </div>
        {f.kind !== 'Simulated' && (
          <div className="grid gap-4 sm:grid-cols-2">
            {stsnp && <Input label="Login user name" autoComplete="off" value={f.stsnp.username ?? ''} onChange={(e) => setS('username', e.target.value)} required />}
            <Input label={stsnp ? 'Login password' : 'API key'} type="password" autoComplete="new-password" value={f.apiKey} onChange={(e) => set('apiKey', e.target.value)}
              placeholder={f.apiKeyHint ? `Saved (${f.apiKeyHint}). Type to replace` : stsnp ? 'Password' : 'Paste the key'} hint="Stored encrypted. Never shown again." />
            {f.kind === 'Custom' && <Input label="Send key in header (optional)" value={f.authHeader} onChange={(e) => set('authHeader', e.target.value)} placeholder="e.g. X-API-Key" hint="Empty = use {key} in the URL" />}
          </div>
        )}
        {f.apiKeyHint && <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-brand" checked={f.clearKey} onChange={(e) => set('clearKey', e.target.checked)} /> Remove the saved key</label>}

        {stsnp && (
          <div className="space-y-4 rounded-lg border border-line p-3">
            <p className="text-xs text-muted">{hotel
              ? 'MP4 logs in with these details (token kept, logs in again on its own), finds the listing\'s own hotel by name in the listing\'s city and takes its lowest price for one room, 2 adults, one night. Hotels only. The supplier behind the price is never shown.'
              : 'MP4 logs in with these details, keeps the token until it expires (logs in again on its own), searches the availability stream for each flight listing and takes the lowest fare. Flights only.'}</p>
            {hotel && <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">The hotel API is on the office network (192.168.0.24) for now: it works from the office PC, not from the live server, until STSNP makes it public.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Login URL" value={f.stsnp.loginUrl ?? ''} onChange={(e) => setS('loginUrl', e.target.value)} required placeholder={hotel ? 'http://192.168.0.24/TENANT_SERVICE/api/user/auth/login' : 'https://otaappservice.mywebcheck.in/api/user/auth/login'} />
              <Input label={hotel ? 'Hotel API address' : 'Search (avail stream) URL'} value={f.urlTemplate} onChange={(e) => set('urlTemplate', e.target.value)} placeholder={hotel ? 'http://192.168.0.24/OTA_HOTEL' : 'https://otasearch.mywebcheck.in/api/avail/stream'} hint="Empty = the default" />
            </div>
            {hotel ? <div className="grid gap-4 sm:grid-cols-4"><Input label="Tenant code" value={f.stsnp.tenantId ?? ''} onChange={(e) => setS('tenantId', e.target.value)} placeholder="e.g. AA01" hint="Used to log in" /></div> : <div className="grid gap-4 sm:grid-cols-4">
              <Input label="Agent ID" value={f.stsnp.agentId ?? ''} onChange={(e) => setS('agentId', e.target.value)} placeholder="web-guest" />
              <Input label="Tenant code" value={f.stsnp.tenantId ?? ''} onChange={(e) => setS('tenantId', e.target.value)} placeholder="e.g. AA01" hint="Used to log in" />
              <Input label="Module" value={f.stsnp.module ?? ''} onChange={(e) => setS('module', e.target.value)} />
              <Select label="Cabin" value={f.stsnp.cabin ?? 'E'} onChange={(e) => setS('cabin', e.target.value)}>
                <option value="E">Economy</option><option value="PE">Premium economy</option><option value="B">Business</option><option value="F">First</option>
              </Select>
            </div>}
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold text-brand">Advanced (only if the test can't log in or find fares)</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Input label="Login body" value={f.stsnp.loginBody ?? ''} onChange={(e) => setS('loginBody', e.target.value)} placeholder='{"tenantCode":"{tenant}","username":"{username}","password":"{password}"}' hint="JSON with {username} and {password} ({tenant} optional)" />
                <Input label="Token is at" value={f.stsnp.tokenPath ?? ''} onChange={(e) => setS('tokenPath', e.target.value)} placeholder="data.token" hint="Empty = found automatically" />
                <Input label="Fare is at (per event)" value={f.pricePath} onChange={(e) => set('pricePath', e.target.value)} placeholder="flights[].totalFare" hint="Empty = lowest total fare found automatically" />
                <Input label="Airline name at" value={f.carrierPath} onChange={(e) => set('carrierPath', e.target.value)} placeholder="flights[0].airlineName" />
              </div>
            </details>
            <Input label="Shown to agents as" value={f.label} onChange={(e) => set('label', e.target.value)} placeholder="STSNP" hint='Used in "12% below STSNP"' />
          </div>
        )}
        {f.kind === 'Custom' && (
          <div className="space-y-4 rounded-lg border border-line p-3">
            <div>
              <p className="label">Products this API prices</p>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => {
                  const on = f.categories.includes(c.key)
                  return <button type="button" key={c.key} onClick={() => set('categories', on ? f.categories.filter((x) => x !== c.key) : [...f.categories, c.key])}
                    className={cx('rounded-full border px-2.5 py-0.5 text-xs font-semibold', on ? 'border-brand bg-brand text-on-brand' : 'border-line text-muted')}>{c.label}</button>
                })}
              </div>
            </div>
            <Input label="Request URL" value={f.urlTemplate} onChange={(e) => set('urlTemplate', e.target.value)} required
              placeholder="https://api.example.com/prices?from={from}&to={to}&date={date}&currency={currency}&apikey={key}"
              hint={<>Placeholders: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1">{`{${p}}`}</code>)}</>} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label="Price is at" value={f.pricePath} onChange={(e) => set('pricePath', e.target.value)} required placeholder="data[].price" hint="[] = all items, lowest is used" />
              <Input label="Airline / hotel name at" value={f.carrierPath} onChange={(e) => set('carrierPath', e.target.value)} placeholder="data[0].airline" />
              <Input label="Link at" value={f.linkPath} onChange={(e) => set('linkPath', e.target.value)} placeholder="data[0].deep_link" />
            </div>
            <Input label="Shown to agents as" value={f.label} onChange={(e) => set('label', e.target.value)} placeholder="e.g. Skyscanner" hint='Used in "12% below Skyscanner"' />
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="Your cost per call (₹)" type="number" min={0} step="0.0001" value={f.costPerCall} onChange={(e) => set('costPerCall', e.target.value)} hint="For margin reports" />
          <Input label="Free calls per month" type="number" min={0} value={f.freeCallsPerMonth} onChange={(e) => set('freeCallsPerMonth', e.target.value)} hint="On the provider's plan" />
          <label className="mt-6 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-4 accent-brand" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Active</label>
        </div>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  )
}

function TestModal({ provider, onClose }: { provider: PriceProvider; onClose: () => void }) {
  const listings = useQuery({ queryKey: ['admin', 'test-listings'], queryFn: () => api.get<{ id: number; title: string; category: InventoryCategory }[]>('/admin/deals/test-listings') })
  const options = (listings.data ?? []).filter((l) => provider.categories.includes(l.category))
  const [id, setId] = useState<number | ''>('')
  const test = useMutation({ mutationFn: () => api.post<TestResult>(`/admin/deals/providers/${provider.id}/test`, { inventoryId: Number(id || options[0]?.id) }) })
  const r = test.data
  return (
    <Modal open onClose={onClose} title={`Test ${provider.name}`} size="lg">
      <div className="flex flex-wrap items-end gap-2">
        <Select label="Listing to price" value={id} onChange={(e) => setId(Number(e.target.value))} className="min-w-72 flex-1">
          {options.map((l) => <option key={l.id} value={l.id}>{CATEGORY_MAP[l.category]?.label}: {l.title}</option>)}
        </Select>
        <Button onClick={() => test.mutate()} loading={test.isPending} disabled={!options.length}><FlaskConical className="size-4" /> Run test</Button>
      </div>
      {!options.length && <p className="mt-2 text-sm text-muted">No active listings in this API's categories.</p>}
      <p className="mt-2 text-xs text-muted">Tests call the API once (it counts on the provider's side) but aren't saved or charged to anyone.</p>
      <ErrorNote error={test.error} />
      {r && (
        <div className="mt-4 space-y-3 text-sm">
          {r.price != null ? <Notice tone="green">Price found: <b>{money(r.price, r.currency)}</b>{r.carrier ? ` · ${r.carrier}` : ''}{r.level ? ` · level ${r.level}` : ''} (shown as "{r.label}")</Notice>
            : <Notice tone="amber">{r.error ?? 'No price found.'}</Notice>}
          {r.url && <div><p className="label">Request</p><p className="font-mono text-xs break-all">{r.url}</p></div>}
          <div><p className="label">Values sent for this listing</p><p className="font-mono text-xs">{Object.entries(r.fields).map(([k, v]) => `${k}=${v}`).join('  ·  ')}</p></div>
          {r.raw && <div><p className="label">Response (first 3,000 characters)</p><pre className="max-h-64 overflow-auto rounded bg-paper p-2 text-[11px]">{r.raw}</pre></div>}
        </div>
      )}
    </Modal>
  )
}
