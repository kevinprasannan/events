import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Key, RotateCw, Send, Webhook } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { dateTime, money, plural, planName } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, Tabs } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { PartnerApiPanel } from './PartnerApi'
import { brandName } from '../../lib/brand'

/**
 * API & partners (owner, 26 Nov 2026: "need to enable avail, select, book and my booking and callback"; "need to add network in one tab"):
 * the agency's own API key (v1) and its partner keys (v2) on one page under Network, with the same booking calls, callbacks and a delivery log.
 */
type Tab = 'key' | 'partners' | 'log' | 'docs'

export interface CallbackDto { partnerId: number | null; partnerName: string | null; url: string; enabled: boolean; events: string[]; secretHint: string; updatedAt: string }
interface Listing { id: number; title: string; category: string; status: string; included: boolean; currency: string; price: number; available: number }
interface Overview {
  canUseOwnKey: boolean; hasKey: boolean; keyPrefix: string | null; listings: Listing[]; ownCallback: CallbackDto | null
  partners: { id: number; name: string; callback: CallbackDto | null }[]; events: string[]; v1Base: string; v2Base: string; allowHttpLocal: boolean
}
interface Delivery {
  id: number; partnerId: number | null; key: string; eventType: string; eventId: string; reference: string | null; url: string; state: string
  attempts: number; lastStatus: number | null; lastError: string | null; nextAttemptAt: string | null; deliveredAt: string | null; createdAt: string
}

export const useApiOverview = () => useQuery({ queryKey: ['my-api'], queryFn: () => api.get<Overview>('/my-api') })

export default function ApiHub() {
  const [params, setParams] = useSearchParams()
  const tab = (['key', 'partners', 'log', 'docs'].includes(params.get('tab') ?? '') ? params.get('tab') : 'key') as Tab
  return (
    <div data-api-hub>
      <PageHeader title="API & partners" subtitle="Your own API key and your partners' keys: the same calls to see availability, price, book and follow bookings, with callbacks to your systems." />
      <Tabs value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} tabs={[
        { value: 'key', label: 'Your API key' }, { value: 'partners', label: 'Partner keys' }, { value: 'log', label: 'Callbacks log' }, { value: 'docs', label: 'Docs' },
      ]} />
      {tab === 'key' && <OwnKeyTab />}
      {tab === 'partners' && <PartnerApiPanel />}
      {tab === 'log' && <CallbackLog />}
      {tab === 'docs' && <DocsTab />}
    </div>
  )
}

// ---------------- Your API key (v1) ----------------
function OwnKeyTab() {
  const { user, refresh } = useAuth()
  const qc = useQueryClient()
  const { data, isLoading } = useApiOverview()
  const [key, setKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const gen = useMutation({ mutationFn: () => api.post<{ apiKey: string }>('/account/api-key'), onSuccess: (r) => { setKey(r.apiKey); void refresh(); void qc.invalidateQueries({ queryKey: ['my-api'] }) } })
  const revoke = useMutation({ mutationFn: () => api.del('/account/api-key'), onSuccess: () => { setKey(null); void refresh(); void qc.invalidateQueries({ queryKey: ['my-api'] }) } })
  const toggle = useMutation({ mutationFn: (l: Listing) => api.put(`/my-api/listings/${l.id}`, { included: !l.included }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['my-api'] }) })
  if (isLoading || !data || !user) return <Spinner />
  if (!data.canUseOwnKey) return <Empty title={`${planName('PremiumPlusApi')} plan needed`}>Your own API key lets your website or app see your stock, book it and get callbacks. Upgrade from <Link to="/app/plans" className="underline">Plans</Link>. Partner keys are on the next tab.</Empty>
  const included = data.listings.filter((l) => l.included)
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><Key className="size-4" /> API key</span>}>
        {key ? (
          <div className="space-y-3">
            <Notice tone="amber">Copy this key now. It will not be shown again.</Notice>
            <div className="flex min-w-0 gap-2">
              <code className="input min-w-0 overflow-x-auto font-mono text-xs whitespace-nowrap" data-own-key>{key}</code>
              <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(key); setCopied(true) }}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
            </div>
          </div>
        ) : data.hasKey ? <p className="text-sm">Active key: <code className="font-mono">{data.keyPrefix}…</code></p> : <p className="text-sm text-muted">No API key yet.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button data-gen-key onClick={async () => (!data.hasKey || await confirmBox('Generate a new key? The current key stops working immediately.')) && gen.mutate()} loading={gen.isPending}>{data.hasKey ? 'Regenerate key' : 'Generate key'}</Button>
          {data.hasKey && <Button variant="outline" onClick={async () => await confirmBox('Revoke the API key?') && revoke.mutate()} loading={revoke.isPending}>Revoke</Button>}
        </div>
        <ErrorNote error={gen.error || revoke.error} />
        <p className="mt-4 text-xs text-muted">Prices are your own net prices. Bookings come in as your API orders (My Portal → Orders), confirmed at once from your own stock, and appear in Sales pulse, CRM and Accounts like other API orders.</p>
      </Card>

      <CallbackCard partnerId={null} title="Callbacks for your key" />

      <Card className="lg:col-span-2" title={`Listings in your API (${included.length})`}>
        {!data.listings.length ? <p className="text-sm text-muted">No listings yet. <Link to="/app/inventory" className="underline">Add one</Link>.</p> : (
          <div className="-mx-5 -my-5 max-h-[28rem] overflow-auto">
            <table className="table">
              <thead><tr><th>Listing</th><th className="hidden sm:table-cell">Status</th><th className="text-right">Your price</th><th className="text-right">In API</th></tr></thead>
              <tbody>{data.listings.map((l) => (
                <tr key={l.id}>
                  <td className="max-w-[14rem] truncate sm:max-w-none"><Link to={`/app/inventory/${l.id}`} className="font-semibold">{l.title}</Link><br /><span className="text-xs text-muted">#{l.id} · {l.category}</span></td>
                  <td className="hidden sm:table-cell"><Badge tone={l.status === 'Active' ? 'green' : 'gray'}>{l.status}</Badge></td>
                  <td className="text-right text-sm tabular-nums whitespace-nowrap">{money(l.price, l.currency)}</td>
                  <td className="text-right"><input type="checkbox" className="accent-brand size-4" aria-label={`Include ${l.title}`} checked={l.included} disabled={toggle.isPending} onChange={() => toggle.mutate(l)} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <ErrorNote error={toggle.error} />
      </Card>
    </div>
  )
}

// ---------------- Callback settings (own key or a partner) ----------------
export function CallbackCard({ partnerId, title }: { partnerId: number | null; title?: string }) {
  const qc = useQueryClient()
  const { data: ov } = useApiOverview()
  const q = partnerId == null ? '' : `?partnerId=${partnerId}`
  const { data: cb, isLoading } = useQuery({ queryKey: ['my-api-callback', partnerId], queryFn: () => api.get<CallbackDto | null>(`/my-api/callback${q}`) })
  const [form, setForm] = useState<{ url: string; enabled: boolean; events: string[] } | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null)
  const all = ov?.events ?? []
  const f = form ?? { url: cb?.url ?? '', enabled: cb?.enabled ?? true, events: cb?.events ?? all }
  const done = () => { void qc.invalidateQueries({ queryKey: ['my-api-callback', partnerId] }); void qc.invalidateQueries({ queryKey: ['my-api'] }); void qc.invalidateQueries({ queryKey: ['my-api-log'] }) }
  const save = useMutation({
    mutationFn: () => api.put<{ secret: string | null }>(`/my-api/callback${q}`, { url: f.url, enabled: f.enabled, events: f.events }),
    onSuccess: (r) => { if (r.secret) setSecret(r.secret); setForm(null); done() },
  })
  const regen = useMutation({ mutationFn: () => api.post<{ secret: string }>(`/my-api/callback/secret${q}`), onSuccess: (r) => { setSecret(r.secret); done() } })
  const remove = useMutation({ mutationFn: () => api.del(`/my-api/callback${q}`), onSuccess: () => { setForm(null); done() } })
  const send = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>(`/my-api/callback/test${q}`), onSuccess: (r) => { setTest(r); done() } })
  if (isLoading) return <Spinner />
  const set = (p: Partial<typeof f>) => setForm({ ...f, ...p })
  return (
    <Card title={<span className="flex items-center gap-2"><Webhook className="size-4" /> {title ?? 'Callbacks'}</span>}>
      <form className="space-y-3" data-callback-form onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="Callback address" placeholder="https://api.yourportal.com/mp4/callback" value={f.url} onChange={(e) => set({ url: e.target.value })} required
          hint={ov?.allowHttpLocal ? 'https:// (http://localhost allowed on this test server)' : 'https:// only. We POST JSON, signed with your secret.'} />
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Events to send</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {all.map((ev) => (
              <label key={ev} className="flex min-w-0 items-center gap-2 text-xs"><input type="checkbox" className="accent-brand" checked={f.events.includes(ev)}
                onChange={(e) => set({ events: e.target.checked ? [...f.events, ev] : f.events.filter((x) => x !== ev) })} /> <code className="truncate">{ev}</code></label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Send callbacks</label>
        {cb && <p className="text-xs text-muted">Signing secret: <code className="font-mono">{cb.secretHint}…</code> · saved {dateTime(cb.updatedAt)}</p>}
        <ErrorNote error={save.error || regen.error || remove.error || send.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={save.isPending}>{cb ? 'Save' : 'Save and make secret'}</Button>
          {cb && <Button type="button" variant="outline" data-send-test onClick={() => send.mutate()} loading={send.isPending}><Send className="size-4" /> Send test callback</Button>}
          {cb && <Button type="button" variant="ghost" onClick={async () => await confirmBox('Make a new signing secret? The old one stops working at once.') && regen.mutate()} loading={regen.isPending}><RotateCw className="size-4" /> New secret</Button>}
          {cb && <Button type="button" variant="ghost" onClick={async () => await confirmBox('Remove this callback?') && remove.mutate()} loading={remove.isPending}>Remove</Button>}
        </div>
        {test && <div data-test-result={test.ok ? 'ok' : 'failed'}><Notice tone={test.ok ? 'green' : 'amber'}>{test.message}</Notice></div>}
      </form>
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Signing secret" size="sm">
        <Notice tone="amber">Copy this secret into your system now. It won't be shown again.</Notice>
        <div className="mt-3 rounded-lg border border-line bg-paper p-2 font-mono text-xs break-all" data-callback-secret>{secret}</div>
        <Button className="mt-3 w-full" onClick={() => void navigator.clipboard?.writeText(secret ?? '')}><Copy className="size-4" /> Copy secret</Button>
      </Modal>
    </Card>
  )
}

// ---------------- Delivery log ----------------
function CallbackLog() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['my-api-log'], queryFn: () => api.get<Delivery[]>('/my-api/deliveries'), refetchInterval: 15_000 })
  const resend = useMutation({ mutationFn: (id: number) => api.post(`/my-api/deliveries/${id}/resend`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['my-api-log'] }) })
  if (isLoading || !data) return <Spinner />
  if (!data.length) return <Empty title="No callbacks yet">Set a callback address on Your API key or a partner key, then press "Send test callback".</Empty>
  const tone = (s: string) => (s === 'Delivered' ? 'green' : s === 'Failed' ? 'red' : 'amber') as 'green' | 'red' | 'amber'
  return (
    <Card className="overflow-hidden" title="Last 100 callbacks">
      <ErrorNote error={resend.error} />
      <ul className="-mx-5 -my-5 divide-y divide-line" data-callback-log>
        {data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><code className="font-semibold">{d.eventType}</code><Badge tone={tone(d.state)}>{d.state}</Badge>{d.lastStatus != null && <Badge tone="gray">HTTP {d.lastStatus}</Badge>}</div>
              <p className="text-xs text-muted">{dateTime(d.createdAt)} · {d.key}{d.reference ? ` · ${d.reference}` : ''} · {plural(d.attempts, 'attempt')}{d.nextAttemptAt && d.state === 'Retrying' ? ` · next ${dateTime(d.nextAttemptAt)}` : ''}</p>
              {d.lastError && d.state !== 'Delivered' && <p className="mt-0.5 text-xs break-words text-red-700">{d.lastError}</p>}
            </div>
            {(d.state !== 'Delivered' || d.eventType === 'ping') && <Button size="sm" variant="outline" onClick={() => resend.mutate(d.id)} loading={resend.isPending && resend.variables === d.id}>Resend</Button>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

// ---------------- Docs ----------------
function DocsTab() {
  const { data } = useApiOverview()
  const v1 = data?.v1Base ?? `${window.location.origin}/api/v1/distribution`
  const v2 = data?.v2Base ?? `${window.location.origin}/api/v2/partner`
  const pre = 'overflow-x-auto rounded-lg bg-paper p-3 text-xs'
  return (
    <div className="grid min-w-0 gap-6">
      <Card title="Two keys, one set of calls">
        <div className="space-y-2 text-sm">
          <p><b>Your API key</b> (<code>m4t_…</code>): your own listings that are in your API, at your own price. Base: <code className="break-all">{v1}</code></p>
          <p><b>Partner keys</b> (<code>m4tp_…</code>): your listings and your handshake suppliers' allowed listings, at the partner's price. Base: <code className="break-all">{v2}</code></p>
          <p>Both answer the same paths with the same JSON. Send <code>X-Api-Key</code> on every call. Errors are always <code>{'{"message": "…"}'}</code>. Limit: 120 calls a minute per key (429 with <code>Retry-After</code>).</p>
        </div>
        <pre className={`mt-3 ${pre}`}>{`GET  /catalog                      products and prices
GET  /catalog/{id}                 one product with details
GET  /catalog/{id}/rates           availability: price and stock by date
GET  /catalog/{id}/event-seats?show= seats taken · /tour-slots?date=
POST /quote                        select: the exact price { inventoryId, quantity, travelDate, nights, rate }
POST /bookings                     book: + customerName, customerPhone, travellers, externalReference
GET  /bookings                     my bookings (latest 200)
GET  /bookings/{reference}         one booking (status, PNR / ticket when confirmed)
POST /bookings/{reference}/cancel  { reason }`}</pre>
        <pre className={`mt-3 ${pre}`}>{`curl -H "X-Api-Key: m4t_xxxxxxxx" "${v1}/catalog"
curl -X POST "${v1}/bookings" -H "X-Api-Key: m4t_xxxxxxxx" -H "Content-Type: application/json" \\
  -d '{"inventoryId":123,"quantity":1,"travelDate":"2026-12-15","customerName":"Asha Kumar","customerPhone":"+919800000000","externalReference":"MY-1001"}'`}</pre>
      </Card>
      <Card title="Callbacks">
        <div className="space-y-2 text-sm">
          <p>When a booking made with a key changes, we POST JSON to that key's callback address: <code>{(data?.events ?? []).join(', ')}</code> (plus <code>ping</code> from the test button).</p>
          <p>Body: <code>{'{ id, type, createdAt, apiVersion, data }'}</code> where <code>data</code> is the booking exactly as <code>GET /bookings/{'{reference}'}</code> returns it (<code>changes</code> added for <code>booking.changed</code>).</p>
          <p>Headers: <code>X-M4T-Event</code>, <code>X-M4T-Delivery</code> (event id, the same on retries), <code>X-M4T-Timestamp</code>, <code>X-M4T-Signature: sha256=HMAC-SHA256(secret, timestamp + "." + body)</code>. Answer any 2xx within 10 seconds; otherwise we retry after 1 min, 5 min, 30 min, 2 h and 6 h.</p>
        </div>
        <pre className={`mt-3 ${pre}`}>{`// Node.js: check the signature
const crypto = require('crypto')
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(req.headers['x-m4t-timestamp'] + '.' + rawBody).digest('hex')
const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-m4t-signature']))`}</pre>
        <p className="mt-2 text-xs text-muted">Full reference (C#, Node and Python examples, every product's booking options): ask {brandName()} support for the External API guide.</p>
      </Card>
    </div>
  )
}
