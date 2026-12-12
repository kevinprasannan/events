import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Cable, CheckCircle2, Pencil, Plus, Search, Trash2, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime, todayIso, plural } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'

export interface SupplierApiType { code: string; name: string; product: string; enabled: boolean; liveUrl?: string | null; testUrl?: string | null; note?: string | null; canBook?: boolean }
export interface SupplierConnection {
  id: number; type: string; typeName: string; name: string; environment: 'Live' | 'Test'; login: string; hasSecret: boolean; ipAddress?: string | null
  inventoryType: number; airlines?: string | null; mode: 'Instant' | 'Request'; audience: 'Handshake' | 'Open'; active: boolean; adminSuspended: boolean
  adminNote?: string | null; status: string; agentMarkupType: string; agentMarkup: number; handshakeMarkupType: string; handshakeMarkup: number
  openMarkupType: string; openMarkup: number; lastSearchAt?: string | null; lastError?: string | null; searches: number; bookings: number; createdAt: string
  sellerId?: number | null; seller?: string | null; sellerPlan?: string | null
  /** Sports Events 365 only: the API key is saved (kept with the password). */
  hasApiKey?: boolean | null
}
interface Availability { enabled: boolean; allowed: boolean; reason?: string | null; minPlan: string; canOpen: boolean; types: SupplierApiType[] }
interface TestResult { ok: boolean; message: string; flights: number; cheapest?: number | null; currency?: string | null; sample: string[] }

export const statusTone = (s: string) => (s === 'Live' ? 'green' : s === 'Paused' ? 'gray' : 'red') as 'green' | 'gray' | 'red'

/**
 * Seller: connect your own supplier API account (JCP first). Its live fares show in flight search to your handshake buyers
 * (instant on credit or as a request) and, if you open it, to every agent at your Open price. You ticket in your own API account.
 */
export default function SupplierApis() {
  const qc = useQueryClient()
  const avail = useQuery({ queryKey: ['supplier-apis', 'availability'], queryFn: () => api.get<Availability>('/supplier-apis/availability') })
  const list = useQuery({ queryKey: ['supplier-apis'], queryFn: () => api.get<SupplierConnection[]>('/supplier-apis') })
  const [editing, setEditing] = useState<Partial<SupplierConnection> | null>(null)
  const [testing, setTesting] = useState<SupplierConnection | null>(null)
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/supplier-apis/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['supplier-apis'] }) })

  if (avail.isLoading || list.isLoading) return <Spinner />
  const a = avail.data
  return (
    <>
      <PageHeader title="Supplier APIs" subtitle="Connect your own account on a supplier API (such as JCP series fares or Airssist airport services). Your live fares show in flight search, and Airssist packages in Search → Airport services, to your handshake buyers, and to every agent if you open them."
        action={a?.allowed && a.types.length > 0 ? <Button variant="accent" onClick={() => setEditing({ type: a.types[0].code, environment: 'Test', mode: 'Request', audience: 'Handshake', active: true, inventoryType: 0 })}><Plus className="size-4" /> Connect an API</Button> : undefined} />
      <ErrorNote error={avail.error || list.error} />
      {a && !a.allowed && <div className="mb-4"><Notice tone="amber">{a.reason} {a.reason?.includes('plan') && <Link to="/app/plans" className="font-semibold underline">See plans</Link>}</Notice></div>}
      {a?.allowed && a.types.length === 0 && <div className="mb-4"><Notice tone="amber">No supplier API is switched on yet. Marketplace4Travel adds them one by one.</Notice></div>}

      <div className="mb-4"><Notice tone="brand">
        <b>How it works:</b> buyers search flights as usual and see your API fares next to other sellers' fares, priced at their level (your markups below).
        The fare is checked live with the supplier just before booking. <b>Instant</b>: handshake buyers are confirmed at once on credit and you add the PNR within your ticket hours.
        <b> Request</b>: you book it in your own account first, then confirm. Searches by agents count towards look-to-book limits.
      </Notice></div>

      {(list.data ?? []).length === 0 ? (
        <Empty title="No API connected yet.">{a?.allowed ? 'Connect your supplier account to show its live fares to your buyers.' : null}</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.data!.map((c) => (
            <Card key={c.id} title={<span className="flex flex-wrap items-center gap-2"><Cable className="size-4" /> {c.name} <Badge tone={statusTone(c.status)}>{c.status}</Badge></span>}
              action={<div className="flex gap-1">
                <button type="button" onClick={() => setTesting(c)} className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink" aria-label="Test the connection"><Search className="size-4" /></button>
                <button type="button" onClick={() => setEditing(c)} className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink" aria-label="Edit"><Pencil className="size-4" /></button>
                <button type="button" onClick={async () => { if (await confirmBox(`Remove "${c.name}"? Its fares stop showing at once. Bookings already made stay.`)) remove.mutate(c.id) }} className="rounded-lg p-2 text-muted hover:bg-red-50 hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
              </div>}>
              {c.adminSuspended && <div className="mb-3"><Notice tone="amber">Suspended by Marketplace4Travel: {c.adminNote}</Notice></div>}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted">API</dt><dd>{c.typeName} · {c.environment === 'Live' ? 'Live' : 'Test (UAT)'}</dd>
                <dt className="text-muted">Login</dt><dd className="break-all">{c.type === 'AIRSSIST' ? (c.hasSecret ? 'API key saved' : 'No API key') : c.type === 'AIRPORTZO' ? <>{c.login || '—'}{c.hasSecret && ' · password saved'}</> : <>{c.login || '—'}{c.hasSecret && ' · password saved'}{c.type === 'SPORTS365' && (c.hasApiKey ? ' · API key saved' : ' · no API key')}</>}</dd>
                <dt className="text-muted">Booking</dt><dd>{c.mode === 'Instant' ? (c.type === 'AIRSSIST' ? 'Instant on credit, booked with Airssist at once' : c.type === 'AIRPORTZO' ? 'Instant on credit, booked with Airportzo at once' : 'Instant on credit (handshake)') : c.type === 'JCP' ? 'Offline: you book it in JCP, then confirm' : c.type === 'AIRSSIST' ? 'Request: booked with Airssist when you confirm' : c.type === 'AIRPORTZO' ? 'Request: booked with Airportzo when you confirm' : c.type === 'SPORTS365' ? 'Request: ordered from Sports Events 365 when you confirm' : 'Request: you confirm'}</dd>
                <dt className="text-muted">Who sees it</dt><dd>{c.audience === 'Open' ? 'Handshake buyers + all agents' : 'Handshake buyers only'}</dd>
                <dt className="text-muted">Markups</dt><dd>My agent {mk(c.agentMarkupType, c.agentMarkup)} · Handshake {mk(c.handshakeMarkupType, c.handshakeMarkup)}{c.audience === 'Open' && ` · Open ${mk(c.openMarkupType, c.openMarkup)}`}</dd>
                {c.airlines && <><dt className="text-muted">Airlines</dt><dd>{c.airlines}</dd></>}
                <dt className="text-muted">Use</dt><dd>{plural(c.searches, 'search', 'searches')} · {plural(c.bookings, 'booking')}{c.lastSearchAt && ` · last ${dateTime(c.lastSearchAt)}`}</dd>
              </dl>
              {c.lastError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">Last error: {c.lastError}</p>}
            </Card>
          ))}
        </div>
      )}
      {editing && a && <ConnectionForm conn={editing} avail={a} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ['supplier-apis'] }) }} />}
      {testing && <TestBox conn={testing} onClose={() => { setTesting(null); qc.invalidateQueries({ queryKey: ['supplier-apis'] }) }} />}
    </>
  )
}

const mk = (type: string, v: number) => (type === 'Percent' ? `${v}%` : `₹${v}`)

function MarkupField({ label, type, value, onType, onValue, hint, unit = 'seat' }: { label: string; type: string; value: string; onType: (v: string) => void; onValue: (v: string) => void; hint?: string; unit?: string }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">{label}</span>
      <div className="flex gap-2">
        <select className="input w-24" value={type} onChange={(e) => onType(e.target.value)} aria-label={`${label} type`}><option value="Fixed">₹ per {unit}</option><option value="Percent">%</option></select>
        <input className="input min-w-0 flex-1" type="number" min={0} step="1" value={value} onChange={(e) => onValue(e.target.value)} aria-label={label} />
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

function ConnectionForm({ conn, avail, onClose, onSaved }: { conn: Partial<SupplierConnection>; avail: Availability; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    type: conn.type ?? avail.types[0]?.code ?? '', name: conn.name ?? '', environment: conn.environment ?? 'Test', login: conn.login ?? '', secret: '', apiKey: '',
    ipAddress: conn.ipAddress ?? '', inventoryType: String(conn.inventoryType ?? 0), airlines: conn.airlines ?? '', mode: conn.mode ?? 'Request',
    audience: conn.audience ?? 'Handshake', active: conn.active ?? true,
    agentMarkupType: conn.agentMarkupType ?? 'Fixed', agentMarkup: String(conn.agentMarkup ?? 0), handshakeMarkupType: conn.handshakeMarkupType ?? 'Fixed',
    handshakeMarkup: String(conn.handshakeMarkup ?? 0), openMarkupType: conn.openMarkupType ?? 'Fixed', openMarkup: String(conn.openMarkup ?? 0),
  })
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const type = avail.types.find((t) => t.code === f.type)
  const sim = f.type === 'SIMULATED'
  const airssist = f.type === 'AIRSSIST' // Airport services: only the Airssist API key
  const sports = f.type === 'SPORTS365' // Sports Events 365: username + password + API key
  const azo = f.type === 'AIRPORTZO' // Airportzo: username + password
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, inventoryType: Number(f.inventoryType) || 0, agentMarkup: Number(f.agentMarkup) || 0, handshakeMarkup: Number(f.handshakeMarkup) || 0, openMarkup: Number(f.openMarkup) || 0, secret: f.secret || null, apiKey: f.apiKey || null }
      return conn.id ? api.put(`/supplier-apis/${conn.id}`, body) : api.post('/supplier-apis', body)
    },
    onSuccess: onSaved,
  })
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }
  return (
    <Modal open onClose={onClose} title={conn.id ? `Edit ${conn.name}` : 'Connect a supplier API'} size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="API" value={f.type} onChange={(e) => set('type')(e.target.value)} disabled={!!conn.id}>
            {avail.types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
          <Input label="Name for this connection" required maxLength={80} value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder="e.g. My JCP series fares" />
        </div>
        {type?.note && <p className="text-xs text-muted">{type.note}</p>}
        {airssist && (
          <div className="grid gap-3 sm:grid-cols-2" data-airssist-form>
            <Select label="Account" value={f.environment} onChange={(e) => set('environment')(e.target.value)}>
              <option value="Test">Test</option><option value="Live" disabled={!type?.liveUrl}>Live{!type?.liveUrl ? ' (not available yet)' : ''}</option>
            </Select>
            <Input label="Airssist API key" type="password" maxLength={500} value={f.secret} onChange={(e) => set('secret')(e.target.value)} autoComplete="new-password"
              placeholder={conn.hasSecret ? 'Saved: leave empty to keep' : ''} hint="Your Airssist reseller key. Stored encrypted, never shown again. Bookings are paid from your Airssist wallet." required={!conn.hasSecret} />
          </div>
        )}
        {azo && (
          <div className="grid gap-3 sm:grid-cols-2" data-airportzo-form>
            <Select label="Account" value={f.environment} onChange={(e) => set('environment')(e.target.value)}>
              <option value="Test">Test</option><option value="Live" disabled={!type?.liveUrl}>Live{!type?.liveUrl ? ' (not available yet)' : ''}</option>
            </Select>
            <Input label="Airportzo username" required maxLength={120} value={f.login} onChange={(e) => set('login')(e.target.value)} autoComplete="off" />
            <Input label="Password" type="password" maxLength={500} value={f.secret} onChange={(e) => set('secret')(e.target.value)} autoComplete="new-password"
              placeholder={conn.hasSecret ? 'Saved: leave empty to keep' : ''} required={!conn.hasSecret} hint="Stored encrypted, never shown again. Bookings are made on your Airportzo account." />
          </div>
        )}
        {sports && (
          <div className="grid gap-3 sm:grid-cols-2" data-sports-form>
            <Select label="Account" value={f.environment} onChange={(e) => set('environment')(e.target.value)}>
              <option value="Test">Test (sandbox)</option><option value="Live" disabled={!type?.liveUrl}>Live{!type?.liveUrl ? ' (not available yet)' : ''}</option>
            </Select>
            <Input label="Sports Events 365 username" required maxLength={120} value={f.login} onChange={(e) => set('login')(e.target.value)} autoComplete="off" />
            <Input label="Password" type="password" maxLength={500} value={f.secret} onChange={(e) => set('secret')(e.target.value)} autoComplete="new-password"
              placeholder={conn.hasSecret ? 'Saved: leave empty to keep' : ''} required={!conn.hasSecret} />
            <Input label="API key" type="password" maxLength={500} value={f.apiKey} onChange={(e) => set('apiKey')(e.target.value)} autoComplete="new-password"
              placeholder={conn.hasApiKey ? 'Saved: leave empty to keep' : ''} required={!conn.hasApiKey} hint="Stored encrypted, never shown again. Tickets are bought on your Sports Events 365 account." />
          </div>
        )}
        {!sim && !airssist && !sports && !azo && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Account" value={f.environment} onChange={(e) => set('environment')(e.target.value)}>
              <option value="Test">Test (UAT)</option><option value="Live" disabled={!type?.liveUrl}>Live{!type?.liveUrl ? ' (not available yet)' : ''}</option>
            </Select>
            <Input label="User ID" required maxLength={120} value={f.login} onChange={(e) => set('login')(e.target.value)} autoComplete="off" />
            <Input label="Password" type="password" maxLength={500} value={f.secret} onChange={(e) => set('secret')(e.target.value)} autoComplete="new-password"
              placeholder={conn.hasSecret ? 'Saved: leave empty to keep' : ''} hint="Stored encrypted. Never shown again." required={!conn.hasSecret} />
            <Input label="Registered IP address" maxLength={60} value={f.ipAddress} onChange={(e) => set('ipAddress')(e.target.value)} hint="The IP address the supplier registered for your account." />
            <Input label="Inventory type" type="number" min={0} max={99} value={f.inventoryType} onChange={(e) => set('inventoryType')(e.target.value)} hint="0 = all fares. Use the supplier's code for series fares only." />
            <Input label="Only these airlines" maxLength={200} value={f.airlines} onChange={(e) => set('airlines')(e.target.value)} placeholder="e.g. 6E, AI (empty = all)" />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {type && !type.canBook ? (
            <Select label="Booking" value="Request" disabled hint={`Booking through ${type.code} is not integrated yet: every fare comes to you as an offline booking. Book it in your ${type.code} account, then confirm with the PNR.`}>
              <option value="Request">Offline: I book it, then confirm</option>
            </Select>
          ) : (
            <Select label="Booking" value={f.mode} onChange={(e) => set('mode')(e.target.value)} hint={azo
              ? (f.mode === 'Instant' ? 'Handshake buyers are confirmed at once on credit and it is booked with Airportzo straight away.' : 'You confirm each request; it is booked with Airportzo when you confirm.')
              : airssist
              ? (f.mode === 'Instant' ? 'Handshake buyers are confirmed at once on credit and it is booked with Airssist straight away.' : 'You confirm each request; it is booked with Airssist when you confirm.')
              : sports ? (f.mode === 'Instant' ? 'Handshake buyers are confirmed at once on credit and the tickets are ordered from Sports Events 365 straight away.' : 'You confirm each request; the tickets are ordered from Sports Events 365 when you confirm.')
              : f.mode === 'Instant' ? 'Handshake buyers are confirmed at once on credit; add the PNR within your ticket hours.' : 'You book it in your own account, then confirm the request.'}>
              <option value="Request">Request: I confirm each booking</option><option value="Instant">Instant on credit (handshake buyers)</option>
            </Select>
          )}
          <Select label="Who sees the fares" value={f.audience} onChange={(e) => set('audience')(e.target.value)} hint={avail.canOpen ? 'Agents without a handshake see the Open price and send a booking request.' : 'Opening to all agents needs the Premium Plus plan.'}>
            <option value="Handshake">My handshake buyers only</option><option value="Open" disabled={!avail.canOpen}>Handshake buyers + all agents</option>
          </Select>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <MarkupField label="My agent markup" unit={airssist || azo ? 'person' : sports ? 'ticket' : 'seat'} type={f.agentMarkupType} value={f.agentMarkup} onType={set('agentMarkupType')} onValue={set('agentMarkup')} />
          <MarkupField label="Handshake markup" unit={airssist || azo ? 'person' : sports ? 'ticket' : 'seat'} type={f.handshakeMarkupType} value={f.handshakeMarkup} onType={set('handshakeMarkupType')} onValue={set('handshakeMarkup')} hint="Plus each handshake's own markup." />
          {f.audience === 'Open' && <MarkupField label="Open markup" unit={airssist || azo ? 'person' : sports ? 'ticket' : 'seat'} type={f.openMarkupType} value={f.openMarkup} onType={set('openMarkupType')} onValue={set('openMarkup')} hint="Agents without a handshake." />}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set('active')(e.target.checked)} /> Show these fares now</label>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{conn.id ? 'Save' : 'Connect'}</Button>
        </div>
      </form>
    </Modal>
  )
}

function TestBox({ conn, onClose }: { conn: SupplierConnection; onClose: () => void }) {
  const d = new Date(); d.setDate(d.getDate() + 14)
  const air = conn.type === 'AIRSSIST' || conn.type === 'AIRPORTZO'
  const sports = conn.type === 'SPORTS365'
  const [from, setFrom] = useState(air ? 'DXB' : 'DEL'); const [to, setTo] = useState(air ? 'Arrival' : 'BOM'); const [date, setDate] = useState(d.toISOString().slice(0, 10))
  const run = useMutation({ mutationFn: () => api.post<TestResult>(`/supplier-apis/${conn.id}/test`, air ? { airport: from, serviceType: to, date } : { from, to, date }) })
  return (
    <Modal open onClose={onClose} title={`Test ${conn.name}`}>
      <form onSubmit={(e) => { e.preventDefault(); run.mutate() }} className="space-y-3">
        {sports ? <p className="text-sm text-muted">Checks your login (the list of sports) and the major events of the next 120 days.</p> : <div className="grid grid-cols-3 gap-2">
          <Input label={air ? 'Airport' : 'From'} maxLength={3} value={from} onChange={(e) => setFrom(e.target.value.toUpperCase())} />
          {air ? (
            <Select label="Service" value={to} onChange={(e) => setTo(e.target.value)}><option>Arrival</option><option>Departure</option><option>Transit</option></Select>
          ) : <Input label="To" maxLength={3} value={to} onChange={(e) => setTo(e.target.value.toUpperCase())} />}
          <Input label="Date" type="date" min={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>}
        <Button type="submit" loading={run.isPending}><Search className="size-4" /> Search with this account</Button>
        <ErrorNote error={run.error} />
        {run.data && (
          <div className={run.data.ok ? 'rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800' : 'rounded-lg bg-red-50 p-3 text-sm text-red-700'}>
            <p className="flex items-center gap-2 font-semibold">{run.data.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}{run.data.message}</p>
            {run.data.cheapest != null && !sports && <p className="mt-1">Cheapest: {run.data.currency} {run.data.cheapest.toLocaleString('en-IN')} (your cost, 1 adult)</p>}
            {air && run.data.ok && <p className="mt-1 text-xs">Agents see these in Search → Airport services.</p>}
            {sports && run.data.ok && <p className="mt-1 text-xs">Agents see your events in Search → Events → Sports.</p>}
            {run.data.sample.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{run.data.sample.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        )}
      </form>
    </Modal>
  )
}
