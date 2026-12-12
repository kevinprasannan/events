// Admin → All settings → Mini-sites (2 Dec 2026): the add-on's settings (on / off, plans, prices: 0 = free, limits, when event sites
// close and release their address) and every agency's mini-site with take down (reason, the agency is told) and own-domain approval.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, PageHeader, Spinner, Tabs, Textarea } from '../../components/ui'
import { promptBox } from '../../components/Dialogs'
import { STATE_TONE, siteUrl, type MiniRow } from '../portal/MiniSites'

interface Settings { enabled: boolean; plans: string[]; eventPrice: number; productMonthly: number; freeDays: number; maxSites: number; maxListings: number; defaultCloseDays: number; releaseDays: number; allowSubdomains: boolean; allowCustomDomains: boolean; note?: string | null }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

export default function AdminMiniSites() {
  const [tab, setTab] = useState<'sites' | 'settings'>(() => (new URLSearchParams(window.location.search).get('tab') as 'settings') || 'sites')
  const q = useQuery({ queryKey: ['admin', 'mini-sites'], queryFn: () => api.get<{ settings: Settings; sites: MiniRow[]; baseDomain: string }>('/admin/mini-sites') })
  return (
    <>
      <PageHeader title="Mini-sites" subtitle="Agencies' small websites for one event (closes by itself after the event) or for their own products. Free until you set a price." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'sites', label: `Mini-sites (${q.data?.sites.length ?? 0})` }, { value: 'settings', label: 'Settings & price' }]} />
      <div className="mt-4">{q.isLoading ? <Spinner /> : !q.data ? <ErrorNote error={q.error} /> : tab === 'sites' ? <Sites sites={q.data.sites} baseDomain={q.data.baseDomain} /> : <SettingsCard s={q.data.settings} />}</div>
    </>
  )
}

function Sites({ sites, baseDomain }: { sites: MiniRow[]; baseDomain: string }) {
  const qc = useQueryClient()
  const suspend = useMutation({ mutationFn: (x: { id: number; suspend: boolean; reason?: string }) => api.post(`/admin/mini-sites/${x.id}/suspend`, x), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'mini-sites'] }) })
  const domain = useMutation({ mutationFn: (x: { id: number; approve: boolean }) => api.post(`/admin/mini-sites/${x.id}/domain`, x), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'mini-sites'] }) })
  if (sites.length === 0) return <Empty title="No mini-sites yet" />
  return (
    <div className="space-y-2" data-admin-mini>
      {sites.map((m) => (
        <div key={m.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="font-bold">{m.title} <Badge tone={STATE_TONE[m.state] ?? 'gray'}>{m.state}</Badge></p>
            <p className="text-sm text-muted">{m.ownerName} · {m.kind === 'Event' ? `Event ${m.eventStart ? date(m.eventStart) : ''}` : 'Product site'} · {m.listings} listings · {m.orders} orders{m.orders > 0 && m.currency ? ` · ${money(m.sales, m.currency)}` : ''}</p>
            <p className="text-xs text-muted">
              <a href={siteUrl(m.slug)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">/e/{m.slug} <ExternalLink className="size-3" /></a>
              {m.subdomain && ` · ${m.subdomain}.${baseDomain}`}{m.customDomain && ` · ${m.customDomain}${m.customDomainApproved ? ' (live)' : ' (waiting)'}`}
            </p>
            {m.suspendReason && <p className="text-xs text-red-700">Taken down: {m.suspendReason}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {m.customDomain && <Button size="sm" variant="outline" onClick={() => domain.mutate({ id: m.id, approve: !m.customDomainApproved })}>{m.customDomainApproved ? 'Switch domain off' : 'Approve domain'}</Button>}
            {m.state === 'suspended'
              ? <Button size="sm" variant="outline" onClick={() => suspend.mutate({ id: m.id, suspend: false })}>Back on</Button>
              : m.state !== 'released' && <Button size="sm" variant="outline" onClick={async () => { const r = await promptBox(`Why take "${m.title}" down? The agency is told.`, { okLabel: 'Take down' }); if (r) suspend.mutate({ id: m.id, suspend: true, reason: r }) }}>Take down</Button>}
          </div>
        </div>
      ))}
      <ErrorNote error={suspend.error ?? domain.error} />
    </div>
  )
}

function SettingsCard({ s: initial }: { s: Settings }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  useEffect(() => setS(initial), [initial])
  const save = useMutation({ mutationFn: () => api.put('/admin/mini-sites/settings', s), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'mini-sites'] }) })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  return (
    <Card title="Add-on settings">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Mini-sites on</label>
      <p className="mt-4 text-sm font-semibold">Plans that get it</p>
      <div className="mt-1 flex flex-wrap gap-3 text-sm">{PLANS.map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={s.plans.includes(k)} onChange={(e) => setS({ ...s, plans: e.target.checked ? [...s.plans, k] : s.plans.filter((p) => p !== k) })} /> {l}</label>)}</div>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Input label="Event site price (₹, once)" type="number" min={0} value={String(s.eventPrice)} onChange={(e) => setS({ ...s, eventPrice: num(e.target.value) })} hint="0 = free. Taken from Wallet & Services when it goes live." />
        <Input label="Product site price (₹ per 30 days)" type="number" min={0} value={String(s.productMonthly)} onChange={(e) => setS({ ...s, productMonthly: num(e.target.value) })} hint="0 = free. Wallet short at renewal = paused." />
        <Input label="Product site: first days free" type="number" min={0} value={String(s.freeDays)} onChange={(e) => setS({ ...s, freeDays: num(e.target.value) })} hint="0 = pay from the first day." />
        <Input label="Sites per agency" type="number" min={1} value={String(s.maxSites)} onChange={(e) => setS({ ...s, maxSites: num(e.target.value) })} />
        <Input label="Listings per site" type="number" min={1} value={String(s.maxListings)} onChange={(e) => setS({ ...s, maxListings: num(e.target.value) })} />
        <Input label="Event site: days open after the event (default)" type="number" min={0} value={String(s.defaultCloseDays)} onChange={(e) => setS({ ...s, defaultCloseDays: num(e.target.value) })} />
        <Input label="Address released after (days)" type="number" min={0} value={String(s.releaseDays)} onChange={(e) => setS({ ...s, releaseDays: num(e.target.value) })} hint="The thank-you page shows until then." />
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={s.allowSubdomains} onChange={(e) => setS({ ...s, allowSubdomains: e.target.checked })} /> Subdomains</label>
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={s.allowCustomDomains} onChange={(e) => setS({ ...s, allowCustomDomains: e.target.checked })} /> Own domains</label>
        <Textarea className="sm:col-span-4" label="Note for agencies (optional)" rows={2} value={s.note ?? ''} onChange={(e) => setS({ ...s, note: e.target.value })} />
      </div>
      <div className="mt-4 flex items-center gap-3"><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button><ErrorNote error={save.error} /></div>
    </Card>
  )
}
