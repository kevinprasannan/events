import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { PLAN_NAMES, date, money, planName } from '../../lib/format'
import type { MiniRow } from '../portal/MiniSites'
import type { ChannelSettings, PlanTier } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Spinner, cx } from '../../components/ui'
import { alertBox, promptBox } from '../../components/Dialogs'

const TIERS: PlanTier[] = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const FLOOR = TIERS.indexOf('BasicPlus') // own website: every paid plan (EventGaruda, 12 Dec 2026)
const API_FLOOR = TIERS.indexOf('PremiumPlus') // partner API: Premium Plus and above (owner, 24 Nov 2026)
interface PortalRow {
  id: number; slug: string; brandName: string; subdomain?: string | null; customDomain?: string | null; customDomainApproved: boolean
  isActive: boolean; suspendedByAdmin: boolean; b2BEnabled: boolean; b2CEnabled: boolean; owner: string; plan: PlanTier; entitled: boolean; orders: number; apiPartners: number
}

/** Admin: which plans get an own portal / partner API, add-on prices, domains, and the list of portals. */
export default function AdminChannels() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['admin', 'channels'], queryFn: () => api.get<ChannelSettings>('/admin/channels/settings') })
  const portals = useQuery({ queryKey: ['admin', 'portals'], queryFn: () => api.get<PortalRow[]>('/admin/channels/portals') })
  const [s, setS] = useState<ChannelSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (data && !s) setS(data) }, [data, s])
  const save = useMutation({ mutationFn: () => api.put<{ message: string }>('/admin/channels/settings', s), onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin'] }) } })
  const upd = useMutation({ mutationFn: ({ id, body }: { id: number; body: object }) => api.put(`/admin/channels/portals/${id}`, body), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'portals'] }) })
  if (!s) return <Spinner />
  const set = <K extends keyof ChannelSettings>(k: K, v: ChannelSettings[K]) => { setMsg(null); setS({ ...s, [k]: v }) }

  return (
    <>
      <PageHeader title="Portals & partner API" subtitle="Agents' own branded websites (B2B / B2C) and the API they give to partners. Decide which plans include them and the add-on price for everyone else." />
      <EventChannelsCard />
      <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="space-y-5">
        <Card title="Included in plans">
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th></th>{TIERS.map((t) => <th key={t} className="text-center">{PLAN_NAMES[t]}</th>)}</tr></thead>
              <tbody>
                <tr><td className="font-semibold">Own website</td>{TIERS.map((t) => <td key={t} className="text-center"><input type="checkbox" className="size-4 accent-brand disabled:opacity-30" checked={s.portalPlans[t] && TIERS.indexOf(t) >= FLOOR} disabled={TIERS.indexOf(t) < FLOOR} title={TIERS.indexOf(t) < FLOOR ? 'Needs a paid plan' : undefined} onChange={(e) => set('portalPlans', { ...s.portalPlans, [t]: e.target.checked })} /></td>)}</tr>
                <tr><td className="font-semibold">Partner API</td>{TIERS.map((t) => <td key={t} className="text-center"><input type="checkbox" className="size-4 accent-brand disabled:opacity-30" checked={s.apiPlans[t] && TIERS.indexOf(t) >= API_FLOOR} disabled={TIERS.indexOf(t) < API_FLOOR} title={TIERS.indexOf(t) < API_FLOOR ? 'Needs Premium Plus or above' : undefined} onChange={(e) => set('apiPlans', { ...s.apiPlans, [t]: e.target.checked })} /></td>)}</tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted" data-channel-floor>Every paid plan includes the <b>own event website</b>; the <b>partner API</b> is for {planName('PremiumPlus')} and above. The free plan can't have them or buy the add-ons. Booking modes (Online / Request only / Offline) stay the seller's choice on the network, on every plan.</p>
        </Card>
        <div className="grid gap-5 lg:grid-cols-3">
          <Card title={<label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.portalAddonEnabled} onChange={(e) => set('portalAddonEnabled', e.target.checked)} /> Portal add-on (30 days)</label>}>
            <div className="space-y-3">
              <Input label="From wallet (₹)" type="number" min={0} value={s.portalAddonPrepaid} onChange={(e) => set('portalAddonPrepaid', Number(e.target.value))} />
              <Input label="On pay-later bill (₹)" type="number" min={0} value={s.portalAddonPayLater} onChange={(e) => set('portalAddonPayLater', Number(e.target.value))} />
            </div>
          </Card>
          <Card title={<label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.apiAddonEnabled} onChange={(e) => set('apiAddonEnabled', e.target.checked)} /> Partner API add-on (30 days)</label>}>
            <div className="space-y-3">
              <Input label="From wallet (₹)" type="number" min={0} value={s.apiAddonPrepaid} onChange={(e) => set('apiAddonPrepaid', Number(e.target.value))} />
              <Input label="On pay-later bill (₹)" type="number" min={0} value={s.apiAddonPayLater} onChange={(e) => set('apiAddonPayLater', Number(e.target.value))} />
              <Input label="Max partners per agent" type="number" min={0} value={s.maxApiPartners} onChange={(e) => set('maxApiPartners', Number(e.target.value))} />
            </div>
          </Card>
          <Card title="Addresses & payments">
            <div className="space-y-3 text-sm">
              <Input label="Main domain" value={s.baseDomain} onChange={(e) => set('baseDomain', e.target.value)} />
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.allowSubdomains} onChange={(e) => set('allowSubdomains', e.target.checked)} /><span>Allow subdomains <span className="text-xs text-muted">(agency.{s.baseDomain}; needs a wildcard DNS record and SSL certificate)</span></span></label>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.allowCustomDomains} onChange={(e) => set('allowCustomDomains', e.target.checked)} /><span>Allow agents' own domains <span className="text-xs text-muted">(you approve each after DNS + SSL)</span></span></label>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.b2COnlinePaymentsAllowed} onChange={(e) => set('b2COnlinePaymentsAllowed', e.target.checked)} /><span>Travellers can pay online <span className="text-xs text-muted">(collected by the platform, paid out to the agent)</span></span></label>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-brand" checked={s.allowInstallableApp ?? true} onChange={(e) => set('allowInstallableApp', e.target.checked)} /><span>Agency websites can be installed as an app <span className="text-xs text-muted">(their name, icon and colours on the home screen: Android, iPhone, desktop)</span></span></label>
            </div>
          </Card>
        </div>
        <div className="flex items-center gap-3"><Button type="submit" loading={save.isPending}>Save</Button>{msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}<ErrorNote error={save.error} /></div>
      </form>

      <AllWebsites portals={portals.data ?? []} baseDomain={s.baseDomain} onPortal={(id, body) => upd.mutate({ id, body })} />
    </>
  )
}

interface EventSettings { marketplace: boolean; portalB2C: boolean; portalB2B: boolean; api: boolean }

/** Admin: where event tickets may be sold (each seller also chooses per event). */
function EventChannelsCard() {
  const q = useQuery({ queryKey: ['admin', 'event-settings'], queryFn: () => api.get<EventSettings>('/admin/events/settings') })
  const [v, setV] = useState<EventSettings | null>(null)
  useEffect(() => { if (q.data && !v) setV(q.data) }, [q.data, v])
  const save = useMutation({ mutationFn: () => api.put<{ message: string }>('/admin/events/settings', v) })
  if (!v) return null
  return (
    <Card title="Event tickets: where they can be sold" className="mb-5">
      <p className="mb-3 text-sm text-muted">Sellers choose per event; switching a channel off here stops event sales there for everyone.</p>
      <div className="flex flex-wrap gap-5 text-sm">
        {([['marketplace', 'Agent Marketplace'], ['portalB2C', 'Websites: travellers (B2C)'], ['portalB2B', 'Websites: sub-agents (B2B)'], ['api', 'Partner API']] as const).map(([k, l]) => (
          <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={v[k]} onChange={(e) => { save.reset(); setV({ ...v, [k]: e.target.checked }) }} /> {l}</label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>Save event channels</Button>
        {save.data && <span className="text-sm text-emerald-700">{save.data.message}</span>}
        <ErrorNote error={save.error} />
      </div>
    </Card>
  )
}

type Kind = 'all' | 'portal' | 'mini' | 'event' | 'product'
const MINI_LABEL: Record<string, string> = { live: 'Live', draft: 'Draft', paused: 'Paused', unpaid: 'Payment due', suspended: 'Taken down', over: 'Event over', released: 'Closed' }
const MINI_TONE: Record<string, 'green' | 'red' | 'blue' | 'gray' | 'amber'> = { live: 'green', suspended: 'red', over: 'blue', draft: 'gray', released: 'gray', paused: 'amber', unpaid: 'amber' }

/**
 * All websites on one page (owner, 2 Dec 2026: "all mini site like all portal can we one page"): every agency website (portal) and every
 * mini-site together, with a filter and search; each kind keeps its actions (suspend / restore, approve own domain, DNS check, take down).
 */
function AllWebsites({ portals, baseDomain, onPortal }: { portals: PortalRow[]; baseDomain: string; onPortal: (id: number, body: object) => void }) {
  const qc = useQueryClient()
  const minis = useQuery({ queryKey: ['admin', 'mini-sites'], queryFn: () => api.get<{ sites: MiniRow[] }>('/admin/mini-sites') })
  const take = useMutation({ mutationFn: (x: { id: number; suspend: boolean; reason?: string }) => api.post(`/admin/mini-sites/${x.id}/suspend`, x), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'mini-sites'] }) })
  const dom = useMutation({ mutationFn: (x: { id: number; approve: boolean }) => api.post(`/admin/mini-sites/${x.id}/domain`, x), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'mini-sites'] }) })
  const [kind, setKind] = useState<Kind>('all')
  const [q, setQ] = useState('')
  const sites = minis.data?.sites ?? []
  const needle = q.trim().toLowerCase()
  const hit = (...xs: (string | null | undefined)[]) => !needle || xs.some((x) => (x ?? '').toLowerCase().includes(needle))
  const ps = kind === 'all' || kind === 'portal' ? portals.filter((p) => hit(p.brandName, p.owner, p.slug, p.subdomain, p.customDomain)) : []
  const ms = kind === 'portal' ? [] : sites.filter((m) => (kind === 'event' ? m.kind === 'Event' : kind === 'product' ? m.kind === 'Product' : true) && hit(m.title, m.ownerName, m.slug, m.subdomain, m.customDomain))
  const dns = async (url: string) => {
    const r = await api.get<{ message: string; records: { name?: string; host?: string; type: string; value: string }[] }>(url)
    await alertBox(r.message + (r.records.length ? '\n\nDNS records:\n' + r.records.map((x) => `${x.name ?? x.host}  ${x.type}  ${x.value}`).join('\n') : ''))
  }
  const chips: [Kind, string, number][] = [['all', 'All', portals.length + sites.length], ['portal', 'Agency websites', portals.length], ['mini', 'Mini-sites', sites.length],
    ['event', 'Event sites', sites.filter((m) => m.kind === 'Event').length], ['product', 'Product sites', sites.filter((m) => m.kind === 'Product').length]]
  return (
    <Card className="mt-6 overflow-hidden" title={`All websites (${portals.length + sites.length})`} action={<Link to="/admin/mini-sites?tab=settings" className="text-sm font-semibold text-brand hover:underline">Mini-site settings</Link>}>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-all-websites>
        {chips.map(([k, l, n]) => <button key={k} type="button" onClick={() => setKind(k)} className={cx('rounded-full px-3 py-1 text-sm font-semibold', kind === k ? 'bg-brand text-on-brand' : 'bg-paper text-muted hover:text-ink')} data-kind-chip={k}>{l} ({n})</button>)}
        <label className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 sm:ms-auto"><Search className="size-4 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, agency, address, domain" className="w-52 bg-transparent text-sm outline-none" /></label>
      </div>
      {ps.length + ms.length === 0 ? <p className="text-sm text-muted">{minis.isLoading ? 'Loading…' : 'Nothing found.'}</p> : (
        <div className="-mx-5 -mb-5 overflow-x-auto">
          <table className="table">
            <thead><tr><th>Website</th><th>Type</th><th>Agency</th><th>Address</th><th className="text-right">Orders</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {ps.map((p) => (
                <tr key={`p${p.id}`} data-row="portal">
                  <td><b>{p.brandName}</b><br /><a href={`/p/${p.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand">/p/{p.slug} <ExternalLink className="size-3" /></a></td>
                  <td className="text-xs"><Badge tone="brand">Agency website</Badge><br />{[p.b2BEnabled && 'B2B', p.b2CEnabled && 'B2C'].filter(Boolean).join(' + ')}</td>
                  <td className="text-sm">{p.owner}<br /><span className="text-xs text-muted">{PLAN_NAMES[p.plan]}{p.apiPartners ? ` · ${p.apiPartners} API partner(s)` : ''}</span></td>
                  <td className="text-xs">{p.subdomain && <p>{p.subdomain}.{baseDomain}</p>}{p.customDomain && <p>{p.customDomain} {p.customDomainApproved ? <Badge tone="green">live</Badge> : <Button size="sm" variant="outline" onClick={() => onPortal(p.id, { customDomainApproved: true })}>Approve</Button>}
                    <Button size="sm" variant="ghost" onClick={() => dns(`/admin/channels/portals/${p.id}/domain-check`)}>Check DNS</Button></p>}{!p.subdomain && !p.customDomain && '—'}</td>
                  <td className="text-right tabular-nums">{p.orders}</td>
                  <td>{p.suspendedByAdmin ? <Badge tone="red">Suspended</Badge> : !p.entitled ? <Badge tone="amber">No plan/add-on</Badge> : p.isActive ? <Badge tone="green">Live</Badge> : <Badge tone="gray">Offline</Badge>}</td>
                  <td><Button size="sm" variant="ghost" onClick={() => onPortal(p.id, { suspendedByAdmin: !p.suspendedByAdmin })}>{p.suspendedByAdmin ? 'Restore' : 'Suspend'}</Button></td>
                </tr>
              ))}
              {ms.map((m) => (
                <tr key={`m${m.id}`} data-row="mini">
                  <td><b>{m.title}</b><br />{m.state === 'released' ? <span className="text-xs text-muted">address released</span> : <a href={`/e/${m.slug}${m.state === 'live' || m.state === 'over' ? '' : `?preview=${m.previewKey}`}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand">/e/{m.slug} <ExternalLink className="size-3" /></a>}</td>
                  <td className="text-xs"><Badge tone={m.kind === 'Event' ? 'blue' : 'gray'}>{m.kind === 'Event' ? 'Event site' : 'Product site'}</Badge>{m.kind === 'Event' && m.eventStart && <><br />{date(m.eventStart)}</>}</td>
                  <td className="text-sm">{m.ownerName}<br /><span className="text-xs text-muted">{m.listings} listing{m.listings === 1 ? '' : 's'}</span></td>
                  <td className="text-xs">{m.subdomain && <p>{m.subdomain}.{baseDomain}</p>}{m.customDomain && <p>{m.customDomain} {m.customDomainApproved ? <Badge tone="green">live</Badge> : <Button size="sm" variant="outline" onClick={() => dom.mutate({ id: m.id, approve: true })}>Approve</Button>}
                    <Button size="sm" variant="ghost" onClick={() => dns(`/admin/mini-sites/${m.id}/domain-check`)}>Check DNS</Button></p>}{!m.subdomain && !m.customDomain && '—'}</td>
                  <td className="text-right tabular-nums">{m.orders}{m.orders > 0 && m.currency ? <><br /><span className="text-xs text-muted">{money(m.sales, m.currency)}</span></> : null}</td>
                  <td><Badge tone={MINI_TONE[m.state] ?? 'gray'}>{MINI_LABEL[m.state] ?? m.state}</Badge>{m.suspendReason && <p className="mt-1 max-w-40 text-xs text-red-700">{m.suspendReason}</p>}</td>
                  <td>{m.state === 'suspended' ? <Button size="sm" variant="ghost" onClick={() => take.mutate({ id: m.id, suspend: false })}>Restore</Button>
                    : m.state !== 'released' && <Button size="sm" variant="ghost" onClick={async () => { const r = await promptBox(`Why take "${m.title}" down? The agency is told.`, { okLabel: 'Take down' }); if (r) take.mutate({ id: m.id, suspend: true, reason: r }) }}>Take down</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={take.error ?? dom.error} />
    </Card>
  )
}
