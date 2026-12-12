import { PhoneInput } from '../../components/PhoneInput'
import { SiteFaqTab } from '../../components/SiteFaq'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink, Globe, Receipt, Users, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORY_MAP } from '../../lib/categories'
import { date, money, planName } from '../../lib/format'
import type { ChannelOrder, MarkupType, MyPortalResponse, PortalCustomer, PortalSettings } from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'
import { BalancePanel, LimitsTab } from './LookLimits'
import { useAuth } from '../../auth/AuthContext'
import { brandName } from '../../lib/brand'

type Tab = 'settings' | 'products' | 'customers' | 'orders' | 'limits' | 'chat'

const blank = (brand: string, slug: string): PortalSettings => ({
  slug, brandName: brand, primaryColor: '#124e78', accentColor: '#f29f05', customDomainApproved: false,
  b2BEnabled: true, b2BAutoApprove: false, b2BMarkupType: 'Percent', b2BMarkup: 3, b2CEnabled: true, b2CMarkupType: 'Percent', b2CMarkup: 10,
  b2COnlinePayment: true, includeOwnInventory: true, includeSupplierContent: true, isActive: true, suspendedByAdmin: false,
})

export const STATUS_TONE: Record<ChannelOrder['status'], 'green' | 'amber' | 'red' | 'gray' | 'blue'> = {
  Confirmed: 'green', Pending: 'amber', CancellationRequested: 'amber', Cancelled: 'gray', Rejected: 'red', Failed: 'red',
}
export const STATUS_LABEL: Record<ChannelOrder['status'], string> = {
  Confirmed: 'Confirmed', Pending: 'Waiting for confirmation', CancellationRequested: 'Cancellation requested', Cancelled: 'Cancelled', Rejected: 'Not available', Failed: 'Failed',
}

/** The agent's own branded website for sub-agents (B2B) and travellers (B2C). */
export default function MyPortal({ embedded }: { embedded?: boolean } = {}) {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) ?? 'settings'
  // Inside My websites (2 Dec 2026) the outer ?site= stays; orders have their own tab there.
  const setTab = (t: Tab) => { if (embedded) { params.set('tab', t); setParams(params) } else setParams({ tab: t }) }
  const { data, isLoading, error } = useQuery({ queryKey: ['my-portal'], queryFn: () => api.get<MyPortalResponse>('/my-portal') })
  if (isLoading) return <Spinner />
  if (!data) return <ErrorNote error={error} />
  const url = data.portal ? `${window.location.origin}/p/${data.portal.slug}` : null

  return (
    <>
      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">Your own booking website under your brand: for your sub-agents (B2B) and travellers (B2C). It sells your own stock and your handshake suppliers' content.</p>
          {url && <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand"><ExternalLink className="size-4" /> Open my website</a>}
        </div>
      ) : <PageHeader title="My portal" subtitle="Your own booking website under your brand: for your sub-agents (B2B) and travellers (B2C). It sells your own stock and your handshake suppliers' content."
        action={url && <a href={url} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand"><ExternalLink className="size-4" /> Open my website</a>} />}
      <EntitlementBanner data={data} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'settings', label: 'Website' }, { value: 'products', label: `Products (${data.catalog.own + data.catalog.suppliers})` },
        { value: 'customers', label: 'Agents (B2B)' }, ...(embedded ? [] : [{ value: 'orders' as Tab, label: 'Orders' }]), { value: 'chat', label: 'Website chat' }, { value: 'limits', label: 'Search limits' },
      ]} />
      <div className="mt-5">
        {tab === 'settings' && <SettingsTab data={data} url={url} />}
        {tab === 'products' && <ProductsTab data={data} />}
        {tab === 'customers' && <CustomersTab hasPortal={!!data.portal} />}
        {tab === 'orders' && <OrdersTab />}
        {tab === 'limits' && <LimitsTab hasPortal={!!data.portal} />}
        {tab === 'chat' && <SiteFaqTab url={url} />}
      </div>
    </>
  )
}

function EntitlementBanner({ data }: { data: MyPortalResponse }) {
  const qc = useQueryClient()
  const buy = useMutation({
    mutationFn: (payWith: 'Prepaid' | 'PayLater') => api.post<{ message: string }>('/my-portal/addon/portal', { payWith }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['my-portal'] }); void qc.invalidateQueries({ queryKey: ['price-service'] }) },
  })
  const e = data.entitlement, o = data.options
  if (e.portalByPlan) return <Notice tone="green">Your plan includes your own portal.</Notice>
  // EventGaruda (12 Dec 2026): the own website comes with every paid plan (an add-on already paid runs to its end date).
  if (e.addonAllowed === false) return (
    <Notice tone={e.portal ? 'green' : 'amber'}>
      <div className="flex flex-wrap items-center justify-between gap-3" data-channel-floor>
        <span>{e.portal ? <>Portal add-on active until <b>{date(e.portalAddonUntil)}</b>. After that, your own website needs the <b>{e.minPlan ?? planName('BasicPlus')}</b> plan or above.</> : <>Your own website (white label) needs the <b>{e.minPlan ?? planName('BasicPlus')}</b> plan or above. You can set it up now; it goes live when you upgrade.</>}</span>
        <Link to="/app/plans" className="text-sm font-semibold underline">See plans</Link>
      </div>
    </Notice>
  )
  if (e.portal) return <Notice tone="green">Portal add-on active until <b>{date(e.portalAddonUntil)}</b>. <button className="font-semibold underline" onClick={() => buy.mutate('Prepaid')}>Extend 30 days (₹{o.portalAddonPrepaid} from wallet)</button></Notice>
  return (
    <Notice tone="amber">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>Your plan doesn't include a portal. You can set it up now; it goes live when you {o.portalAddonEnabled ? <>add the <b>portal add-on</b> (₹{o.portalAddonPrepaid}/30 days from your wallet, or ₹{o.portalAddonPayLater} on your bill)</> : 'upgrade your plan'}.</span>
        {o.portalAddonEnabled && <span className="flex gap-2">
          <Button size="sm" variant="accent" onClick={() => buy.mutate('Prepaid')} loading={buy.isPending && buy.variables === 'Prepaid'}><Wallet className="size-3.5" /> Pay ₹{o.portalAddonPrepaid}</Button>
          <Button size="sm" variant="outline" onClick={() => buy.mutate('PayLater')} loading={buy.isPending && buy.variables === 'PayLater'}><Receipt className="size-3.5" /> Add ₹{o.portalAddonPayLater} to bill</Button>
          <Link to="/app/plans" className="self-center text-sm font-semibold underline">Plans</Link>
        </span>}
      </div>
      <ErrorNote error={buy.error} />
      {buy.error ? <Link to="/app/price-service" className="text-sm font-semibold underline">Top up your wallet</Link> : null}
    </Notice>
  )
}

function SettingsTab({ data, url }: { data: MyPortalResponse; url: string | null }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const suggested = (user?.agencyName ?? 'my-agency').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  const [f, setF] = useState<PortalSettings>(data.portal ?? blank(user?.agencyName ?? '', suggested))
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (data.portal) setF(data.portal) }, [data.portal])
  const set = <K extends keyof PortalSettings>(k: K, v: PortalSettings[K]) => { setSaved(false); setF((s) => ({ ...s, [k]: v })) }
  const save = useMutation({
    mutationFn: () => api.put<PortalSettings>('/my-portal', f),
    onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: ['my-portal'] }) },
  })
  const o = data.options
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        <Card title="Address">
          <div className="space-y-3">
            <Input label="Web address" value={f.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} required
              hint={<>{window.location.origin}/p/<b>{f.slug || 'your-name'}</b></>} />
            {o.allowSubdomains && <Input label="Subdomain (optional)" value={f.subdomain ?? ''} onChange={(e) => set('subdomain', e.target.value.toLowerCase())} placeholder={f.slug} hint={<>https://<b>{f.subdomain || 'yourname'}</b>.{o.baseDomain}</>} />}
            {o.allowCustomDomains && (
              <div>
                <Input label="Your own domain (optional)" value={f.customDomain ?? ''} onChange={(e) => set('customDomain', e.target.value)} placeholder="www.youragency.com"
                  hint={<>Point a CNAME record for this domain to <b>{o.baseDomain}</b>. {brandName()} then sets up SSL and approves it.</>} />
                {f.customDomain && <Badge tone={f.customDomainApproved ? 'green' : 'amber'} className="mt-1">{f.customDomainApproved ? 'Domain live' : 'Waiting for approval'}</Badge>}
              </div>
            )}
            {!o.allowSubdomains && !o.allowCustomDomains && <p className="text-xs text-muted">Subdomains and your own domain will be available soon.</p>}
            {(f.customDomain || f.subdomain) && f.id && <DomainCheck />}
          </div>
        </Card>
        {o.allowInstallableApp !== false && <AppCard f={f} set={set} />}

        <Card title="Brand">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Brand name" value={f.brandName} onChange={(e) => set('brandName', e.target.value)} required />
            <Input label="Tagline" value={f.tagline ?? ''} onChange={(e) => set('tagline', e.target.value)} placeholder="Holidays made simple" />
            <Input label="Logo URL" value={f.logoUrl ?? ''} onChange={(e) => set('logoUrl', e.target.value)} placeholder="https://…/logo.png" />
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm"><span className="label">Main colour</span><input type="color" className="h-10 w-full rounded-lg border border-line" value={f.primaryColor} onChange={(e) => set('primaryColor', e.target.value)} /></label>
              <label className="text-sm"><span className="label">Button colour</span><input type="color" className="h-10 w-full rounded-lg border border-line" value={f.accentColor} onChange={(e) => set('accentColor', e.target.value)} /></label>
            </div>
            <Input label="Contact email" type="email" value={f.contactEmail ?? ''} onChange={(e) => set('contactEmail', e.target.value)} />
            <PhoneInput label="Contact phone" value={f.contactPhone ?? ''} onChange={(v) => set('contactPhone', v)} />
            <Textarea label="About you" className="sm:col-span-2" rows={3} value={f.about ?? ''} onChange={(e) => set('about', e.target.value)} />
          </div>
        </Card>

        <div className="grid gap-5 md:grid-cols-2">
          <Card title={<label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={f.b2BEnabled} onChange={(e) => set('b2BEnabled', e.target.checked)} /> Sub-agents (B2B)</label>}>
            <div className={cx('space-y-3', !f.b2BEnabled && 'pointer-events-none opacity-50')}>
              <p className="text-xs text-muted">Agents register on your site, you approve them and set their credit. They book on credit or pay you offline.</p>
              <MarkupInput type={f.b2BMarkupType} value={f.b2BMarkup} onType={(v) => set('b2BMarkupType', v)} onValue={(v) => set('b2BMarkup', v)} label="Your markup for agents" />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.b2BAutoApprove} onChange={(e) => set('b2BAutoApprove', e.target.checked)} /> Approve new agents automatically</label>
            </div>
          </Card>
          <Card title={<label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={f.b2CEnabled} onChange={(e) => set('b2CEnabled', e.target.checked)} /> Travellers (B2C)</label>}>
            <div className={cx('space-y-3', !f.b2CEnabled && 'pointer-events-none opacity-50')}>
              <p className="text-xs text-muted">Anyone can browse prices and book as a guest.</p>
              <MarkupInput type={f.b2CMarkupType} value={f.b2CMarkup} onType={(v) => set('b2CMarkupType', v)} onValue={(v) => set('b2CMarkup', v)} label="Your markup for travellers" />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.b2COnlinePayment} disabled={!o.b2COnlinePaymentsAllowed} onChange={(e) => set('b2COnlinePayment', e.target.checked)} />
                Travellers pay online ({brandName()} collects and pays you)</label>
            </div>
          </Card>
        </div>

        <Card title="Content">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.includeOwnInventory} onChange={(e) => set('includeOwnInventory', e.target.checked)} />
            <span><b>My own inventory</b> ({data.catalog.own} listings). Tick "Allow in partner portals &amp; API" on each listing you want to sell here.</span></label>
          <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.includeSupplierContent} onChange={(e) => set('includeSupplierContent', e.target.checked)} />
            <span><b>My handshake suppliers' content</b> ({data.catalog.suppliers} listings from {data.catalog.supplierCount} suppliers who allow it). Bookings are placed with the supplier automatically on your handshake credit.</span></label>
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Preview f={f} />
        <Card>
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-4 accent-brand" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Website online</label>
          {f.suspendedByAdmin && <p className="mt-2 text-sm text-red-700">Suspended by {brandName()}. Contact support.</p>}
          <ErrorNote error={save.error} />
          {saved && <p className="mt-2 text-sm font-semibold text-emerald-700">Saved.</p>}
          <Button type="submit" className="mt-3 w-full" loading={save.isPending}>{data.portal ? 'Save' : 'Create my portal'}</Button>
          {url && <button type="button" onClick={() => void navigator.clipboard?.writeText(url)} className="mt-2 flex w-full items-center justify-center gap-1 text-xs text-muted hover:text-brand"><Copy className="size-3" /> {url}</button>}
        </Card>
      </div>
    </form>
  )
}

function MarkupInput({ label, type, value, onType, onValue }: { label: string; type: MarkupType; value: number; onType: (t: MarkupType) => void; onValue: (v: number) => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_110px] items-end gap-2">
      <Input label={label} type="number" min={0} step="0.01" value={value} onChange={(e) => onValue(Number(e.target.value))} />
      <Select value={type} onChange={(e) => onType(e.target.value as MarkupType)} aria-label="Markup type"><option value="Percent">%</option><option value="Fixed">Fixed</option></Select>
    </div>
  )
}

function Preview({ f }: { f: PortalSettings }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-sm">
      <div className="flex items-center gap-2 px-4 py-3 text-white" style={{ background: f.primaryColor }}>
        {f.logoUrl ? <img src={f.logoUrl} alt="" className="h-7 w-7 rounded bg-white object-contain" /> : <Globe className="size-6" />}
        <span className="font-bold">{f.brandName || 'Your brand'}</span>
      </div>
      <div className="p-4">
        <p className="text-sm font-semibold">{f.tagline || 'Your tagline'}</p>
        <div className="mt-3 rounded-lg border border-line p-3">
          <p className="text-xs text-muted">New Delhi → Dubai</p>
          <div className="mt-1 flex items-center justify-between"><b style={{ color: f.primaryColor }}>₹21,228</b>
            <span className="rounded-md px-2.5 py-1 text-xs font-semibold text-white" style={{ background: f.accentColor }}>Book</span></div>
        </div>
        <p className="mt-2 text-center text-[11px] text-muted">Preview</p>
      </div>
    </div>
  )
}

interface CatalogRow { id: number; title: string; category: string; startDate?: string | null; currency: string; availableQuantity: number; unit: string; source: string; cost: number; b2b?: number | null; b2c?: number | null }

function ProductsTab({ data }: { data: MyPortalResponse }) {
  const { data: rows, isLoading } = useQuery({ queryKey: ['my-portal', 'catalog'], queryFn: () => api.get<CatalogRow[]>('/my-portal/catalog') })
  if (isLoading) return <Spinner />
  if (!rows?.length) return <Empty title="Nothing to sell yet">Tick "Allow in partner portals &amp; API" on your listings, or connect with suppliers who allow it.</Empty>
  return (
    <Card className="overflow-hidden">
      <p className="mb-3 text-sm text-muted">Prices your customers see. {data.portal ? 'Change markups on the Website tab.' : 'Create the portal to set markups.'}</p>
      <div className="-mx-5 -mb-5 overflow-x-auto">
        <table className="table">
          <thead><tr><th>Product</th><th>From</th><th className="text-right">Your cost</th><th className="text-right">Agents (B2B)</th><th className="text-right">Travellers (B2C)</th><th className="text-right">Left</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><b className="text-sm">{r.title}</b><br /><span className="text-xs text-muted">{CATEGORY_MAP[r.category as keyof typeof CATEGORY_MAP]?.label}{r.startDate ? ` · ${date(r.startDate)}` : ''}</span></td>
              <td><Badge tone={r.source === 'Own' ? 'brand' : 'blue'}>{r.source === 'Own' ? 'My stock' : r.source}</Badge></td>
              <td className="text-right tabular-nums">{money(r.cost, r.currency)}</td>
              <td className="text-right tabular-nums">{r.b2b != null ? money(r.b2b, r.currency) : '—'}</td>
              <td className="text-right font-semibold tabular-nums">{r.b2c != null ? money(r.b2c, r.currency) : '—'}</td>
              <td className="text-right text-sm tabular-nums">{r.availableQuantity}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>
  )
}

function CustomersTab({ hasPortal }: { hasPortal: boolean }) {
  const { data, isLoading } = useQuery({ queryKey: ['my-portal', 'customers'], queryFn: () => api.get<PortalCustomer[]>('/my-portal/customers'), enabled: hasPortal })
  const [edit, setEdit] = useState<PortalCustomer | null>(null)
  if (!hasPortal) return <Empty title="Create your portal first" />
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title="No agents yet">Share your website link with agents. They register there and appear here for approval.</Empty>
  return (
    <Card className="overflow-hidden">
      <div className="-mx-5 -my-5 overflow-x-auto">
        <table className="table">
          <thead><tr><th>Agent</th><th>Contact</th><th>Status</th><th className="text-right">Pays with</th><th>Markup</th><th></th></tr></thead>
          <tbody>{data.map((c) => (
            <tr key={c.id}>
              <td><b>{c.name}</b>{c.company && <><br /><span className="text-xs text-muted">{c.company}</span></>}</td>
              <td className="text-xs">{c.email}<br />{c.phone}</td>
              <td><Badge tone={c.status === 'Active' ? 'green' : c.status === 'Pending' ? 'amber' : 'gray'}>{c.status}</Badge></td>
              <td className="text-right text-sm tabular-nums">{c.balanceMode === 'Prepaid' ? <>Balance <b>{money(c.balance, c.balanceCurrency)}</b></> : <>{money(c.creditUsed)} / {money(c.creditLimit)} credit</>}{c.dailyLooks != null && <span className="block text-[11px] text-muted">{c.dailyLooks || 'no'} search limit/day</span>}</td>
              <td className="text-xs">{c.markupValue != null ? (c.markupType === 'Percent' ? `${c.markupValue}%` : money(c.markupValue)) : 'Portal default'}</td>
              <td className="text-right"><Button size="sm" variant={c.status === 'Pending' ? 'accent' : 'ghost'} onClick={() => setEdit(c)}>{c.status === 'Pending' ? 'Review' : 'Edit'}</Button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {edit && <CustomerModal c={edit} onClose={() => setEdit(null)} />}
    </Card>
  )
}

function CustomerModal({ c, onClose }: { c: PortalCustomer; onClose: () => void }) {
  const qc = useQueryClient()
  const [status, setStatus] = useState<PortalCustomer['status']>(c.status === 'Pending' ? 'Active' : c.status)
  const [credit, setCredit] = useState(String(c.creditLimit))
  const [own, setOwn] = useState(c.markupValue != null)
  const [mType, setMType] = useState<MarkupType>(c.markupType ?? 'Percent')
  const [mVal, setMVal] = useState(String(c.markupValue ?? 0))
  const [mode, setMode] = useState<'Credit' | 'Prepaid'>(c.balanceMode ?? 'Credit')
  const [looks, setLooks] = useState(c.dailyLooks?.toString() ?? '')
  const [ratio, setRatio] = useState(c.maxRatio?.toString() ?? '')
  const m = useMutation({
    mutationFn: () => api.put(`/my-portal/customers/${c.id}`, { status, creditLimit: Number(credit || 0), markupType: own ? mType : null, markupValue: own ? Number(mVal) : null,
      balanceMode: mode, dailyLooks: looks === '' ? null : Number(looks), maxRatio: ratio === '' ? null : Number(ratio) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['my-portal', 'customers'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={c.name} size="sm">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm text-muted">{c.company} · {c.email} · {c.phone}</p>
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value as PortalCustomer['status'])}>
          <option value="Active">Active (can book)</option><option value="Pending">Pending</option><option value="Blocked">Blocked</option>
        </Select>
        <div>
          <p className="label">How this agent pays</p>
          <div className="grid grid-cols-2 gap-2">
            {(['Credit', 'Prepaid'] as const).map((x) => (
              <button type="button" key={x} onClick={() => setMode(x)} className={cx('rounded-lg border p-2 text-left text-sm', mode === x ? 'border-brand bg-brand-light font-semibold' : 'border-line')}>
                {x === 'Credit' ? 'Credit' : 'Prepaid balance'}<span className="block text-xs font-normal text-muted">{x === 'Credit' ? 'They pay you later' : 'You top up; bookings deduct'}</span>
              </button>
            ))}
          </div>
        </div>
        {mode === 'Credit' ? <Input label="Credit limit" type="number" min={0} value={credit} onChange={(e) => setCredit(e.target.value)} hint="0 = no credit: they book and pay you offline" />
          : c.balanceMode === 'Prepaid' ? <BalancePanel customerId={c.id} /> : <Notice>Save, then open this agent again to add money to the balance.</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <Input label="Searches a day" type="number" min={0} value={looks} onChange={(e) => setLooks(e.target.value)} placeholder="Website default" />
          <Input label="Searches per booking" type="number" min={0} value={ratio} onChange={(e) => setRatio(e.target.value)} placeholder="Website default" />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={own} onChange={(e) => setOwn(e.target.checked)} /> Own markup for this agent</label>
        {own && <MarkupInput label="Markup" type={mType} value={Number(mVal)} onType={setMType} onValue={(v) => setMVal(String(v))} />}
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Save</Button>
      </form>
    </Modal>
  )
}

/** Website orders: the main website, every mini-site and the API (`all` = shown on My websites with the site each came from). */
export function OrdersTab({ all }: { all?: boolean } = {}) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['my-portal', 'orders'], queryFn: () => api.get<ChannelOrder[]>('/my-portal/orders') })
  const [open, setOpen] = useState<ChannelOrder | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['my-portal', 'orders'] })
  const paid = useMutation({ mutationFn: (id: number) => api.post(`/my-portal/orders/${id}/mark-paid`, { reference: null }), onSuccess: () => { refresh(); setOpen(null) } })
  const cancel = useMutation({ mutationFn: (id: number) => api.post<{ message: string }>(`/my-portal/orders/${id}/cancel`, { reason }), onSuccess: (r) => { setMsg(r.message); refresh(); setOpen(null) } })
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title="No orders yet">{all ? 'Orders from your main website, your mini-sites and API partners appear here.' : 'Orders from your website and API partners appear here.'}</Empty>
  const totals = data.filter((o) => !['Cancelled', 'Rejected', 'Failed'].includes(o.status)).reduce((t, o) => ({ sales: t.sales + o.totalAmount, margin: t.margin + (o.totalAmount - (o.costAmount ?? 0)) }), { sales: 0, margin: 0 })
  return (
    <>
      {msg && <Notice tone="green">{msg}</Notice>}
      <div className="mb-3 flex gap-4 text-sm"><span>Sales: <b>{money(totals.sales)}</b></span><span>Your margin: <b className="text-emerald-700">{money(totals.margin)}</b></span></div>
      <Card className="overflow-hidden">
        <div className="-mx-5 -my-5 overflow-x-auto">
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Product</th><th>Status</th><th className="text-right">Sold</th><th className="text-right">Cost</th><th>Payment</th></tr></thead>
            <tbody>{data.map((o) => (
              <tr key={o.id} className="cursor-pointer hover:bg-paper/60" onClick={() => setOpen(o)}>
                <td><span className="font-mono text-xs font-semibold text-brand">{o.reference}</span><br /><span className="text-[11px] text-muted">{date(o.createdAt)}</span>{o.site && <span className="block text-[11px] font-semibold text-muted" data-order-site>{o.site}</span>}</td>
                <td className="text-sm"><Badge tone={o.channel === 'Api' ? 'blue' : o.channel === 'PortalB2B' ? 'brand' : 'accent'} className="mb-0.5">{o.channel === 'Api' ? 'API' : o.channel === 'PortalB2B' ? 'Agent' : 'Traveller'}</Badge><br />{o.customerLabel === 'Traveller' ? o.customerName : o.customerLabel}</td>
                <td className="text-sm">{o.title}<br /><span className="text-xs text-muted">{o.quantity} × {o.travelDate ? date(o.travelDate) : ''}</span></td>
                <td><Badge tone={STATUS_TONE[o.status]}>{STATUS_LABEL[o.status]}</Badge>{o.cancelRequested && o.status === 'Confirmed' && <p className="text-[11px] text-amber-700">customer asked to cancel</p>}</td>
                <td className="text-right font-semibold tabular-nums">{money(o.totalAmount, o.currency)}</td>
                <td className="text-right text-sm tabular-nums text-muted">{money(o.costAmount, o.currency)}</td>
                <td className="text-xs">{o.payment === 'Credit' ? 'Credit' : o.payment === 'Online' ? 'Online' : 'Offline'} · {o.paid ? <span className="text-emerald-700">paid</span> : <span className="text-amber-700">due</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {open && (
        <Modal open onClose={() => setOpen(null)} title={`Order ${open.reference}`}>
          <div className="space-y-2 text-sm">
            <p><b>{open.title}</b> · {open.quantity} × {open.travelDate ? date(open.travelDate) : ''}</p>
            <p>Customer: {open.customerName} {open.customerEmail && `· ${open.customerEmail}`} {open.customerPhone && `· ${open.customerPhone}`}</p>
            {open.travellers.length > 0 && <p>Travellers: {open.travellers.map((t) => t.name).join(', ')}</p>}
            <p>Sold {money(open.totalAmount, open.currency)} · your cost {money(open.costAmount, open.currency)} · margin <b className="text-emerald-700">{money(open.totalAmount - (open.costAmount ?? 0), open.currency)}</b></p>
            <p>Your booking: <span className="font-mono">{open.bookingReference}</span> {open.fromSupplier ? <>(bought from your supplier, see <Link to="/app/trips" className="font-semibold text-brand underline">My Trips</Link>)</> : <>(your own stock, see <Link to="/app/sales" className="font-semibold text-brand underline">Sales</Link>)</>}</p>
            {open.supplierReference && <p>PNR / confirmation: <b>{open.supplierReference}</b></p>}
            <Badge tone={STATUS_TONE[open.status]}>{STATUS_LABEL[open.status]}</Badge>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {!open.paid && !['Cancelled', 'Rejected', 'Failed'].includes(open.status) && <Button size="sm" onClick={() => paid.mutate(open.id)} loading={paid.isPending}><Users className="size-3.5" /> Mark paid</Button>}
            {!['Cancelled', 'Rejected', 'Failed'].includes(open.status) && <>
              <input className="input max-w-56 py-1.5 text-sm" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" variant="danger" onClick={() => cancel.mutate(open.id)} loading={cancel.isPending}>Cancel order</Button>
            </>}
          </div>
          <ErrorNote error={paid.error || cancel.error} />
        </Modal>
      )}
    </>
  )
}

interface DomainCheckResult { domain?: string | null; domainPoints: boolean; domainAddresses: string[]; subdomain?: string | null; subdomainPoints?: boolean | null; serverAddresses: string[]; records: { name: string; type: string; value: string }[]; message: string }

/** Own domain: the DNS records to add at the domain provider, and whether they already point here. */
function DomainCheck() {
  const q = useQuery({ queryKey: ['domain-check'], queryFn: () => api.get<DomainCheckResult>('/my-portal/domain-check'), enabled: false, retry: false })
  return (
    <div className="rounded-lg border border-line bg-paper/60 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">Domain setup</p>
        <Button type="button" size="sm" variant="outline" loading={q.isFetching} onClick={() => void q.refetch()}>Check my domain</Button>
      </div>
      {q.data && (
        <div className="mt-2 space-y-2">
          <p className={q.data.domainPoints ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-800'}>{q.data.message}</p>
          {q.data.records.length > 0 && (
            <>
              <p className="text-xs text-muted">Add these records at your domain provider (GoDaddy, Hostinger, Namecheap…):</p>
              <table className="w-full text-xs"><thead><tr className="text-left text-muted"><th className="py-1">Name / host</th><th>Type</th><th>Value / points to</th></tr></thead>
                <tbody>{q.data.records.map((r, i) => <tr key={i} className="border-t border-line"><td className="py-1 font-mono">{r.name}</td><td>{r.type}</td><td className="font-mono">{r.value}</td></tr>)}</tbody></table>
            </>
          )}
          {q.data.subdomain && <p className="text-xs">{q.data.subdomain}: {q.data.subdomainPoints ? <span className="font-semibold text-emerald-700">points here</span> : <span className="text-amber-800">not live yet ({brandName()} sets up subdomains on its side)</span>}</p>}
        </div>
      )}
      <ErrorNote error={q.error} />
    </div>
  )
}

/** The website as an installable app: its icon, and how customers install it. */
function AppCard({ f, set }: { f: PortalSettings; set: <K extends keyof PortalSettings>(k: K, v: PortalSettings[K]) => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = async (file: File) => {
    setErr(null)
    if (file.type !== 'image/png') { setErr('Upload a PNG image.'); return }
    const url = URL.createObjectURL(file)
    const img = new Image()
    const ok = await new Promise<boolean>((res) => { img.onload = () => res(img.naturalWidth === img.naturalHeight && img.naturalWidth >= 192); img.onerror = () => res(false); img.src = url })
    URL.revokeObjectURL(url)
    if (!ok) { setErr('Use a square PNG, at least 192 × 192 (512 × 512 is best).'); return }
    setBusy(true)
    try { const r = await api.upload(file); set('appIconUrl', r.url) } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed.') } finally { setBusy(false) }
  }
  const icon = f.appIconUrl || (f.id ? `/api/sites/${f.slug}/app-icon.svg` : null)
  return (
    <Card title="Your app">
      <div className="flex flex-wrap items-start gap-4">
        {icon && <img src={icon} alt="App icon" className="size-20 rounded-2xl border border-line" />}
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p>Customers and sub-agents can install your website as an app on their phone or computer, with your name, icon and colours. It opens full-screen from the home screen.</p>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
            <li>Android / Chrome / Edge: an "Install" button appears on your website (or menu → Install app).</li>
            <li>iPhone / iPad (Safari): Share → "Add to Home Screen" (your website shows a hint).</li>
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-brand">{busy ? 'Uploading…' : f.appIconUrl ? 'Change the app icon' : 'Upload an app icon'}
              <input type="file" accept="image/png" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) void pick(x); e.target.value = '' }} /></label>
            {f.appIconUrl && <button type="button" className="text-xs text-muted hover:text-red-600" onClick={() => set('appIconUrl', null)}>Use my initials instead</button>}
            <span className="text-xs text-muted">Square PNG, 512 × 512. Without one, your initials in your colours are used. Save to apply.</span>
          </div>
          {err && <p className="text-xs font-semibold text-red-700">{err}</p>}
        </div>
      </div>
    </Card>
  )
}
