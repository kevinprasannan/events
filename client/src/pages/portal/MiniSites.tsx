// Mini-sites (owner, 2 Dec 2026): a small website for ONE seller's own listings. Event sites (concert, MICE, Kumbh Mela…) close by
// themselves after the event; product sites (bus routes, car fleet, tours, helicopter, cruise, hotel) stay. Addresses: /e/{address},
// a subdomain and an own domain. Each listing books here, on the seller's own website (link) or by enquiry. Server: Infrastructure/MiniSites.cs.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Bus, Car, CheckCircle2, ExternalLink, Eye, Globe, ImagePlus, LayoutTemplate, Megaphone, Pause, Play, Plus, Plane, Ship, Sparkles, Ticket, Trash2, X, Hotel, Mountain } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { Badge, Button, ButtonLink, Card, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'
import { confirmBox, promptBox } from '../../components/Dialogs'
import { CATEGORY_MAP, categoryIcon } from '../../lib/categories'
import type { ChannelOrder, InventoryCategory } from '../../lib/types'
import type { MiniContent, MiniListing, MiniNotice } from '../site/MiniSite'

interface Settings { enabled: boolean; plans: string[]; eventPrice: number; productMonthly: number; freeDays?: number; maxSites: number; maxListings: number; defaultCloseDays: number; releaseDays: number; allowSubdomains: boolean; allowCustomDomains: boolean; note?: string | null }
interface Entitlement { available: boolean; whyNot?: string | null; settings: Settings; baseDomain: string; used: number }
export interface MiniRow {
  id: number; kind: 'Event' | 'Product'; template: string; title: string; slug: string; subdomain?: string | null; customDomain?: string | null; customDomainApproved: boolean
  status: string; state: string; stateNote: string; eventStart?: string | null; eventEnd?: string | null; listings: number; orders: number; sales: number; currency?: string | null
  previewKey: string; updatedAt: string; ownerName?: string | null; ownerId?: number | null; suspendReason?: string | null
}
interface MiniDto {
  id: number; kind: 'Event' | 'Product'; template: string; slug: string; subdomain?: string | null; customDomain?: string | null; customDomainApproved: boolean; title: string
  tagline?: string | null; about?: string | null; logoUrl?: string | null; heroImage?: string | null; primaryColor: string; accentColor: string; contactEmail?: string | null
  contactPhone?: string | null; whatsApp?: string | null; venueName?: string | null; venueAddress?: string | null; eventStart?: string | null; eventEnd?: string | null
  closeAfterDays: number; listings: MiniListing[]; notices: MiniNotice[]; content: MiniContent; markupPercent: number; onlinePayment: boolean; status: string
  state: string; stateNote: string; previewKey: string; suspendReason?: string | null
}
interface Pick { id: number; category: InventoryCategory; title: string; origin?: string | null; destination?: string | null; status: string; price: number; currency: string; image?: string | null }

export const STATE_TONE: Record<string, 'green' | 'amber' | 'gray' | 'red' | 'blue'> = { live: 'green', draft: 'gray', paused: 'amber', unpaid: 'amber', suspended: 'red', over: 'blue', released: 'gray' }
const STATE_LABEL: Record<string, string> = { live: 'Live', draft: 'Draft', paused: 'Paused', unpaid: 'Payment due', suspended: 'Taken down', over: 'Event over', released: 'Closed' }
const TEMPLATES: { key: string; label: string; text: string; icon: typeof Bus }[] = [
  { key: 'auto', label: 'Automatic', text: 'Picked from the products you add', icon: Sparkles },
  { key: 'event', label: 'Event', text: 'Countdown, tickets, schedule, venue', icon: Ticket },
  { key: 'bus', label: 'Bus routes', text: 'Route cards + timetable, seat booking', icon: Bus },
  { key: 'car', label: 'Car fleet', text: 'Vehicles by model, seats and bags', icon: Car },
  { key: 'tours', label: 'Tours & sightseeing', text: 'Photo cards for tours and activities', icon: Mountain },
  { key: 'stay', label: 'Stay / hotel', text: 'Rooms and stays', icon: Hotel },
  { key: 'helicopter', label: 'Helicopter', text: 'Flights, per person or private', icon: Plane },
  { key: 'cruise', label: 'Cruise', text: 'Sailings and cabins', icon: Ship },
  { key: 'general', label: 'General', text: 'Photo cards for anything', icon: LayoutTemplate },
]
const fmtPrice = (n: number) => (n > 0 ? money(n, 'INR') : 'free')
export const siteUrl = (slug: string) => `${window.location.origin}/e/${slug}`

export default function MiniSites({ embedded }: { embedded?: boolean } = {}) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const q = useQuery({ queryKey: ['mini-sites'], queryFn: () => api.get<{ entitlement: Entitlement; sites: MiniRow[] }>('/mini-sites') })
  const status = useMutation({ mutationFn: (x: { id: number; status: string }) => api.post(`/mini-sites/${x.id}/status`, { status: x.status }), onSuccess: () => qc.invalidateQueries({ queryKey: ['mini-sites'] }) })
  const del = useMutation({ mutationFn: (id: number) => api.del(`/mini-sites/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['mini-sites'] }) })
  const ordersFor = Number(sp.get('orders')) || null
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const { entitlement: e, sites } = q.data
  const s = e.settings
  const priceLine = s.eventPrice <= 0 && s.productMonthly <= 0 ? 'Free for now.' : `Event site ${fmtPrice(s.eventPrice)} once · product site ${fmtPrice(s.productMonthly)} per 30 days${s.productMonthly > 0 && (s.freeDays ?? 0) > 0 ? ` (first ${s.freeDays} days free)` : ''}, from Wallet & Services.`
  return (
    <>
      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">A small website for one event or for your own products: bus routes, car fleet, tours, helicopter, cruise or hotel. Event sites close by themselves after the event.</p>
          {e.available && <div className="flex gap-2"><Button onClick={() => nav('/app/mini-sites/new?kind=Event')} variant="outline"><Ticket className="size-4" /> Event site</Button><Button onClick={() => nav('/app/mini-sites/new?kind=Product')}><Plus className="size-4" /> Product site</Button></div>}
        </div>
      ) : <PageHeader title="Mini-sites" subtitle="A small website for one event or for your own products: bus routes, car fleet, tours, helicopter, cruise or hotel. Event sites close by themselves after the event."
        action={e.available ? <div className="flex gap-2"><Button onClick={() => nav('/app/mini-sites/new?kind=Event')} variant="outline"><Ticket className="size-4" /> Event site</Button><Button onClick={() => nav('/app/mini-sites/new?kind=Product')}><Plus className="size-4" /> Product site</Button></div> : undefined} />}
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm" data-mini-addon>
        <Badge tone={e.available ? 'green' : 'gray'}>{e.available ? 'Add-on on' : 'Not available'}</Badge>
        <span>{e.available ? <>{priceLine} You have {e.used} of {s.maxSites} sites; up to {s.maxListings} listings each.</> : e.whyNot}</span>
        {s.note && <span className="text-muted">{s.note}</span>}
      </div>
      {sites.length === 0 ? (
        <Empty title="No mini-sites yet">{e.available && <p className="text-sm text-muted">Make one for your next event (it closes by itself afterwards), or a website for your bus routes, cars, tours or hotel.</p>}</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-mini-list>
          {sites.map((m) => (
            <div key={m.id} className="card flex flex-col p-5" data-mini-row={m.slug}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-muted">{m.kind === 'Event' ? 'Event site' : 'Product site'} · {TEMPLATES.find((t) => t.key === m.template)?.label ?? m.template}</p>
                  <h3 className="truncate text-lg font-bold">{m.title}</h3>
                </div>
                <Badge tone={STATE_TONE[m.state] ?? 'gray'}>{STATE_LABEL[m.state] ?? m.state}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted">{m.stateNote}</p>
              {m.kind === 'Event' && m.eventStart && <p className="mt-1 text-sm">{date(m.eventStart)}{m.eventEnd && m.eventEnd !== m.eventStart && ` – ${date(m.eventEnd)}`}</p>}
              <div className="mt-3 space-y-1 text-sm">
                <a href={m.state === 'live' ? siteUrl(m.slug) : `${siteUrl(m.slug)}?preview=${m.previewKey}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">/e/{m.slug} <ExternalLink className="size-3.5" /></a>
                {m.subdomain && <p className="text-xs text-muted">{m.subdomain}.{e.baseDomain}</p>}
                {m.customDomain && <p className="text-xs text-muted">{m.customDomain} {m.customDomainApproved ? '· live' : '· waiting for MP4 to switch it on'}</p>}
              </div>
              <p className="mt-3 text-xs text-muted">{m.listings} listing{m.listings === 1 ? '' : 's'} · {m.orders} order{m.orders === 1 ? '' : 's'}{m.orders > 0 && m.currency ? ` · ${money(m.sales, m.currency)}` : ''}</p>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <ButtonLink to={`/app/mini-sites/${m.id}`} size="sm">Edit</ButtonLink>
                {m.state !== 'released' && m.state !== 'over' && (m.status === 'Live'
                  ? <Button size="sm" variant="outline" onClick={() => status.mutate({ id: m.id, status: 'Paused' })}><Pause className="size-4" /> Pause</Button>
                  : <Button size="sm" variant="outline" onClick={() => status.mutate({ id: m.id, status: 'Live' })} data-go-live><Play className="size-4" /> Go live</Button>)}
                {m.orders > 0 && <Button size="sm" variant="outline" onClick={() => setSp({ orders: String(m.id) })}>Orders</Button>}
                <Button size="sm" variant="ghost" onClick={async () => { if (await confirmBox(`Delete the mini-site "${m.title}"? Its address stops working.`, { okLabel: 'Delete' })) del.mutate(m.id) }} aria-label="Delete"><Trash2 className="size-4" /></Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={status.error ?? del.error} />
      {ordersFor && <OrdersModal id={ordersFor} onClose={() => setSp({})} />}
    </>
  )
}

function OrdersModal({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['mini-sites', id, 'orders'], queryFn: () => api.get<ChannelOrder[]>(`/mini-sites/${id}/orders`) })
  const paid = useMutation({ mutationFn: (o: number) => api.post(`/my-portal/orders/${o}/mark-paid`, { reference: null }), onSuccess: () => qc.invalidateQueries({ queryKey: ['mini-sites'] }) })
  const cancel = useMutation({ mutationFn: (x: { id: number; reason: string }) => api.post(`/my-portal/orders/${x.id}/cancel`, { reason: x.reason }), onSuccess: () => qc.invalidateQueries({ queryKey: ['mini-sites'] }) })
  return (
    <Modal open title="Orders from this mini-site" onClose={onClose} size="lg">
      {q.isLoading ? <Spinner /> : (q.data ?? []).length === 0 ? <Empty title="No orders yet" /> : (
        <div className="space-y-2">
          {q.data!.map((o) => (
            <div key={o.id} className="rounded-xl border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-bold">{o.reference} · {o.title}</p><Badge tone={o.status === 'Confirmed' ? 'green' : o.status === 'Cancelled' || o.status === 'Rejected' ? 'red' : 'amber'}>{o.status}</Badge></div>
              <p className="text-muted">{o.customerName} · {o.customerPhone} · {o.customerEmail}</p>
              <p>{o.quantity} × {o.travelDate ? date(o.travelDate) : ''} · <b>{money(o.totalAmount, o.currency)}</b> · {o.paid ? 'Paid' : o.payment === 'Online' ? 'Pay online (not yet)' : 'To collect'}</p>
              <div className="mt-2 flex gap-2">
                {!o.paid && o.status !== 'Cancelled' && <Button size="sm" variant="outline" onClick={() => paid.mutate(o.id)}>Mark paid</Button>}
                {o.status !== 'Cancelled' && o.status !== 'Rejected' && <Button size="sm" variant="ghost" onClick={async () => { const r = await promptBox('Why is it cancelled? The traveller is told.', { okLabel: 'Cancel order' }); if (r) cancel.mutate({ id: o.id, reason: r }) }}>Cancel</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={paid.error ?? cancel.error} />
      <p className="mt-3 text-xs text-muted">The booking behind each order is also on <Link to="/app/sales" className="underline">Sales</Link> (in-house).</p>
    </Modal>
  )
}

// ---------------- Editor ----------------

type Form = Omit<MiniDto, 'id' | 'state' | 'stateNote' | 'previewKey' | 'status' | 'customDomainApproved' | 'suspendReason'>
const blank = (kind: 'Event' | 'Product'): Form => ({
  kind, template: kind === 'Event' ? 'event' : 'auto', slug: '', subdomain: '', customDomain: '', title: '', tagline: '', about: '', logoUrl: null, heroImage: null,
  primaryColor: '#124e78', accentColor: '#f29f05', contactEmail: '', contactPhone: '', whatsApp: '', venueName: '', venueAddress: '', eventStart: null, eventEnd: null,
  closeAfterDays: 1, listings: [], notices: [], content: { highlights: [], faqs: [], gallery: [], schedule: [], infos: [], hidden: [] }, markupPercent: 10, onlinePayment: true,
})
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
type Tab = 'basics' | 'listings' | 'notices' | 'content' | 'look' | 'address'

export function MiniSiteEditor() {
  const { id } = useParams()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const isNew = !id || id === 'new'
  const ent = useQuery({ queryKey: ['mini-sites'], queryFn: () => api.get<{ entitlement: Entitlement; sites: MiniRow[] }>('/mini-sites') })
  const one = useQuery({ queryKey: ['mini-sites', id], queryFn: () => api.get<MiniDto>(`/mini-sites/${id}`), enabled: !isNew })
  const picks = useQuery({ queryKey: ['mini-sites', 'listings'], queryFn: () => api.get<Pick[]>('/mini-sites/listings') })
  const [f, setF] = useState<Form | null>(isNew ? blank(sp.get('kind') === 'Event' ? 'Event' : 'Product') : null)
  const [tab, setTab] = useState<Tab>('basics')
  const [slugTouched, setSlugTouched] = useState(!isNew)
  useEffect(() => { if (one.data && !f) { const { id: _i, state: _s, stateNote: _n, previewKey: _p, status: _st, customDomainApproved: _c, suspendReason: _r, ...rest } = one.data; setF({ ...rest, content: { highlights: [], faqs: [], gallery: [], schedule: [], infos: [], hidden: [], ...rest.content } }) } }, [one.data, f])
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f!, subdomain: f!.subdomain || null, customDomain: f!.customDomain || null, eventStart: f!.eventStart || null, eventEnd: f!.eventEnd || null }
      return isNew ? api.post<{ site: MiniDto }>('/mini-sites', body) : api.put<{ site: MiniDto }>(`/mini-sites/${id}`, body)
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['mini-sites'] }); if (isNew) nav(`/app/mini-sites/${r.site.id}`, { replace: true }); else qc.setQueryData(['mini-sites', id], r.site) },
  })
  const live = useMutation({ mutationFn: (status: string) => api.post<{ site: MiniDto }>(`/mini-sites/${id}/status`, { status }), onSuccess: (r) => { qc.setQueryData(['mini-sites', id], r.site); void qc.invalidateQueries({ queryKey: ['mini-sites'] }) } })
  const upload = useMutation({ mutationFn: (x: { file: File; to: 'logo' | 'hero' | 'gallery' }) => api.upload(x.file).then((r) => ({ ...x, url: r.url })),
    onSuccess: (r) => setF((p) => p && (r.to === 'logo' ? { ...p, logoUrl: r.url } : r.to === 'hero' ? { ...p, heroImage: r.url } : { ...p, content: { ...p.content, gallery: [...(p.content.gallery ?? []), r.url] } })) })
  if (!f || ent.isLoading) return <Spinner />
  const e = ent.data!.entitlement
  const set = (p: Partial<Form>) => setF({ ...f, ...p })
  const setC = (p: Partial<MiniContent>) => setF({ ...f, content: { ...f.content, ...p } })
  const dto = one.data
  const previewHref = dto ? (dto.state === 'live' ? siteUrl(dto.slug) : `${siteUrl(dto.slug)}?preview=${dto.previewKey}`) : null
  const tabs: { value: Tab; label: string }[] = [
    { value: 'basics', label: 'Basics' }, { value: 'listings', label: `Products (${f.listings.length})` }, { value: 'notices', label: `Notices (${f.notices.length})` },
    { value: 'content', label: 'Page content' }, { value: 'look', label: 'Look' }, { value: 'address', label: 'Address & booking' },
  ]
  return (
    <>
      <PageHeader title={isNew ? (f.kind === 'Event' ? 'New event site' : 'New product site') : f.title || 'Mini-site'}
        subtitle={dto ? dto.stateNote : f.kind === 'Event' ? 'Closes by itself after the event; then the address is released.' : 'Your own products only, with your own look.'}
        action={<div className="flex flex-wrap gap-2">
          <ButtonLink to="/app/websites?site=mini" variant="outline">All mini-sites</ButtonLink>
          {previewHref && <a href={previewHref} target="_blank" rel="noopener noreferrer" className="hx-btn inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold" data-mini-preview-link><Eye className="size-4" /> {dto?.state === 'live' ? 'Open site' : 'Preview'}</a>}
          {dto && dto.state !== 'over' && dto.state !== 'released' && (dto.status === 'Live'
            ? <Button variant="outline" loading={live.isPending} onClick={() => live.mutate('Paused')}><Pause className="size-4" /> Pause</Button>
            : <Button loading={live.isPending} onClick={() => live.mutate('Live')} data-go-live><Play className="size-4" /> Go live</Button>)}
        </div>} />
      {dto && <div className="mb-3 flex flex-wrap items-center gap-2 text-sm"><Badge tone={STATE_TONE[dto.state] ?? 'gray'}>{STATE_LABEL[dto.state] ?? dto.state}</Badge>{dto.suspendReason && <span className="text-red-700">{dto.suspendReason}</span>}</div>}
      <ErrorNote error={live.error} />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <form id="mini-form" onSubmit={(ev) => { ev.preventDefault(); save.mutate() }} className="mt-4 space-y-4 pb-24">
        {tab === 'basics' && <>
          <CopyFromWebsite kind={f.kind} onApply={(r, replace) => setF(applyCopy(f, r, replace))} />
          <Card title="What is it?">
            <div className="grid gap-3 sm:grid-cols-2">
              {(['Event', 'Product'] as const).map((k) => (
                <button key={k} type="button" onClick={() => set({ kind: k, template: k === 'Event' ? 'event' : f.template === 'event' ? 'auto' : f.template })} className={cx('rounded-xl border p-3 text-left text-sm', f.kind === k ? 'border-brand bg-brand-light ring-2 ring-brand/20' : 'border-line')} data-kind={k}>
                  <b>{k === 'Event' ? 'An event' : 'My products'}</b>
                  <span className="block text-xs text-muted">{k === 'Event' ? 'Concert, MICE, festival, Kumbh Mela… The site closes by itself after the event.' : 'Bus routes, car rental, sightseeing, helicopter, cruise, hotel… The site stays.'}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Input label="Title" required value={f.title} onChange={(ev) => set({ title: ev.target.value, slug: slugTouched ? f.slug : slugify(ev.target.value) })} placeholder={f.kind === 'Event' ? 'Kumbh Mela 2027 · Stays & transfers' : 'Ooty Hills Cabs'} />
              <Input label="Tagline" value={f.tagline ?? ''} onChange={(ev) => set({ tagline: ev.target.value })} placeholder="One line under the title" />
              <Textarea className="sm:col-span-2" label="About" rows={4} value={f.about ?? ''} onChange={(ev) => set({ about: ev.target.value })} />
            </div>
          </Card>
          {f.kind === 'Event' && (
            <Card title="The event">
              <div className="grid gap-3 sm:grid-cols-4">
                <Input label="Starts" type="datetime-local" required value={(f.eventStart ?? '').slice(0, 16)} onChange={(ev) => set({ eventStart: ev.target.value || null })} />
                <Input label="Ends" type="datetime-local" value={(f.eventEnd ?? '').slice(0, 16)} onChange={(ev) => set({ eventEnd: ev.target.value || null })} />
                <Input label="Keep open after it ends (days)" type="number" min={0} max={60} value={String(f.closeAfterDays)} onChange={(ev) => set({ closeAfterDays: Number(ev.target.value) || 0 })} hint={`Then a thank-you page; the address is released ${e.settings.releaseDays} days later.`} />
                <div />
                <Input className="sm:col-span-2" label="Venue" value={f.venueName ?? ''} onChange={(ev) => set({ venueName: ev.target.value })} placeholder="Triveni Sangam, Prayagraj" />
                <Input className="sm:col-span-2" label="Venue address" value={f.venueAddress ?? ''} onChange={(ev) => set({ venueAddress: ev.target.value })} />
              </div>
            </Card>
          )}
          <Card title="Home page template">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-templates>
              {TEMPLATES.map((t) => { const I = t.icon; return (
                <button key={t.key} type="button" onClick={() => set({ template: t.key })} className={cx('rounded-xl border p-3 text-left text-sm', f.template === t.key ? 'border-brand bg-brand-light ring-2 ring-brand/20' : 'border-line hover:border-brand/40')} data-template={t.key}>
                  <I className="size-5 text-brand" /><b className="mt-1 block">{t.label}</b><span className="block text-xs text-muted">{t.text}</span>
                </button>) })}
            </div>
          </Card>
        </>}

        {tab === 'listings' && <ListingsEditor f={f} set={set} picks={picks.data ?? []} loading={picks.isLoading} max={e.settings.maxListings} />}

        {tab === 'notices' && <NoticesEditor notices={f.notices} onChange={(n) => set({ notices: n })} />}

        {tab === 'content' && <ContentEditor c={f.content} setC={setC} isEvent={f.kind === 'Event'} onUpload={(file) => upload.mutate({ file, to: 'gallery' })} uploading={upload.isPending} />}

        {tab === 'look' && (
          <Card title="Look">
            <div className="grid gap-4 sm:grid-cols-2">
              <ImageBox label="Logo" url={f.logoUrl} onFile={(file) => upload.mutate({ file, to: 'logo' })} onClear={() => set({ logoUrl: null })} small />
              <ImageBox label="Big picture on top (hero)" url={f.heroImage} onFile={(file) => upload.mutate({ file, to: 'hero' })} onClear={() => set({ heroImage: null })} />
              <label className="text-sm"><span className="label">Main colour</span><input type="color" value={f.primaryColor} onChange={(ev) => set({ primaryColor: ev.target.value })} className="h-10 w-full rounded-lg border border-line" /></label>
              <label className="text-sm"><span className="label">Button colour</span><input type="color" value={f.accentColor} onChange={(ev) => set({ accentColor: ev.target.value })} className="h-10 w-full rounded-lg border border-line" /></label>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl text-white" style={{ background: `linear-gradient(120deg, ${f.primaryColor}, ${f.accentColor})` }}><div className="p-5"><p className="text-xs opacity-80">Preview</p><p className="text-2xl font-extrabold">{f.title || 'Your title'}</p><span className="mt-3 inline-block rounded-full px-4 py-1.5 text-sm font-bold" style={{ background: f.accentColor }}>Book now</span></div></div>
            <ErrorNote error={upload.error} />
          </Card>
        )}

        {tab === 'address' && <>
          <Card title="Address">
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Address" required value={f.slug} onChange={(ev) => { setSlugTouched(true); set({ slug: slugify(ev.target.value) }) }} hint={`${window.location.origin}/e/${f.slug || '…'}`} />
              {e.settings.allowSubdomains && <Input label="Subdomain (optional)" value={f.subdomain ?? ''} onChange={(ev) => set({ subdomain: slugify(ev.target.value) })} hint={`${f.subdomain || '…'}.${e.baseDomain}`} />}
              {e.settings.allowCustomDomains && <Input label="Own domain (optional)" value={f.customDomain ?? ''} onChange={(ev) => set({ customDomain: ev.target.value.trim().toLowerCase() })} placeholder="www.kumbhstays.com" hint="Point its DNS to our server; MP4 switches it on after the SSL." />}
            </div>
            {dto?.customDomain && <DomainCheck id={dto.id} />}
          </Card>
          <Card title="Booking & contact">
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Your markup for travellers (%)" type="number" min={0} step="0.5" value={String(f.markupPercent)} onChange={(ev) => set({ markupPercent: Number(ev.target.value) || 0 })} hint="On your own price of each listing." />
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.onlinePayment} onChange={(ev) => set({ onlinePayment: ev.target.checked })} /> Travellers pay online (when MP4's gateway is on)</label>
              <div />
              <Input label="Contact phone" value={f.contactPhone ?? ''} onChange={(ev) => set({ contactPhone: ev.target.value })} />
              <Input label="WhatsApp" value={f.whatsApp ?? ''} onChange={(ev) => set({ whatsApp: ev.target.value })} placeholder="+91…" />
              <Input label="Contact email" type="email" value={f.contactEmail ?? ''} onChange={(ev) => set({ contactEmail: ev.target.value })} />
            </div>
          </Card>
        </>}
      </form>
      <div className="m4t-sticky-save fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 px-4 py-3 backdrop-blur md:left-auto md:right-6 md:bottom-6 md:rounded-xl md:border md:shadow-lg">
        <div className="flex items-center gap-3"><ErrorNote error={save.error} /><Button type="submit" form="mini-form" loading={save.isPending} data-mini-save>Save</Button></div>
      </div>
    </>
  )
}

function ImageBox({ label, url, onFile, onClear, small }: { label: string; url?: string | null; onFile: (f: File) => void; onClear: () => void; small?: boolean }) {
  return (
    <div className="text-sm">
      <span className="label">{label}</span>
      <div className="flex items-center gap-3">
        {url ? <img src={url} alt="" className={cx('rounded-lg border border-line object-cover', small ? 'size-16' : 'h-24 w-40')} /> : <div className={cx('grid place-items-center rounded-lg border border-dashed border-line text-muted', small ? 'size-16' : 'h-24 w-40')}><ImagePlus className="size-5" /></div>}
        <label className="cursor-pointer rounded-lg border border-line px-3 py-1.5 font-semibold hover:bg-paper">Upload<input type="file" accept="image/*" className="hidden" onChange={(ev) => { const fl = ev.target.files?.[0]; if (fl) onFile(fl) }} /></label>
        {url && <button type="button" onClick={onClear} className="text-muted hover:text-red-600" aria-label="Remove"><X className="size-4" /></button>}
      </div>
    </div>
  )
}

function DomainCheck({ id }: { id: number }) {
  const q = useQuery({ queryKey: ['mini-sites', id, 'dns'], queryFn: () => api.get<{ message: string; records: { host: string; type: string; value: string }[] }>(`/mini-sites/${id}/domain-check`) })
  if (!q.data) return null
  return (
    <div className="mt-3 rounded-xl bg-paper p-3 text-sm">
      <p>{q.data.message}</p>
      {q.data.records.length > 0 && <table className="mt-2 text-xs"><tbody>{q.data.records.map((r, k) => <tr key={k}><td className="pe-4 font-mono">{r.host}</td><td className="pe-4">{r.type}</td><td className="font-mono">{r.value}</td></tr>)}</tbody></table>}
    </div>
  )
}

function ListingsEditor({ f, set, picks, loading, max }: { f: Form; set: (p: Partial<Form>) => void; picks: Pick[]; loading: boolean; max: number }) {
  const [q, setQ] = useState('')
  const byId = useMemo(() => new Map(picks.map((p) => [p.id, p])), [picks])
  const chosen = new Set(f.listings.map((l) => l.id))
  const others = picks.filter((p) => !chosen.has(p.id) && (!q.trim() || `${p.title} ${p.origin ?? ''} ${p.destination ?? ''} ${p.category}`.toLowerCase().includes(q.trim().toLowerCase())))
  const upd = (i: number, p: Partial<MiniListing>) => set({ listings: f.listings.map((l, k) => (k === i ? { ...l, ...p } : l)) })
  const move = (i: number, d: number) => { const a = [...f.listings]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); set({ listings: a }) }
  return (
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card title={`On the site (${f.listings.length} of ${max})`}>
        {f.listings.length === 0 && <p className="text-sm text-muted">Add your listings from the right. Only listings that are on sale (Active) show on the site.</p>}
        <div className="space-y-2" data-mini-chosen>
          {f.listings.map((l, i) => {
            const p = byId.get(l.id); const I = p ? categoryIcon(p.category) : Globe
            return (
              <div key={l.id} className="rounded-xl border border-line p-3">
                <div className="flex items-center gap-3">
                  {p?.image ? <img src={p.image} alt="" className="size-10 rounded-lg object-cover" /> : <span className="grid size-10 place-items-center rounded-lg bg-paper"><I className="size-5 text-muted" /></span>}
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{p?.title ?? `#${l.id}`}</p><p className="text-xs text-muted">{p ? `${CATEGORY_MAP[p.category]?.label ?? p.category} · ${money(p.price, p.currency)}${p.status !== 'Active' ? ` · ${p.status}` : ''}` : 'Not found'}</p></div>
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="p-1 text-muted disabled:opacity-30" aria-label="Up"><ArrowUp className="size-4" /></button>
                  <button type="button" disabled={i === f.listings.length - 1} onClick={() => move(i, 1)} className="p-1 text-muted disabled:opacity-30" aria-label="Down"><ArrowDown className="size-4" /></button>
                  <button type="button" onClick={() => set({ listings: f.listings.filter((_, k) => k !== i) })} className="p-1 text-muted hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-[12rem_1fr]">
                  <Select value={l.mode} onChange={(ev) => upd(i, { mode: ev.target.value as MiniListing['mode'] })} aria-label="How it is booked">
                    <option value="site">Book on this site</option>
                    <option value="redirect">Book on my own website</option>
                    <option value="enquiry">Enquiry only</option>
                  </Select>
                  {l.mode === 'redirect' && <input className="input" value={l.url ?? ''} onChange={(ev) => upd(i, { url: ev.target.value })} placeholder="https://mysite.com/book/…" aria-label="Booking page address" />}
                </div>
              </div>
            )
          })}
        </div>
      </Card>
      <Card title="Your listings">
        <input className="input mb-3" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search your listings" />
        {loading ? <Spinner /> : others.length === 0 ? <p className="text-sm text-muted">{picks.length === 0 ? <>You have no listings yet. <Link to="/app/inventory/new" className="underline">Add one</Link>.</> : 'Nothing more to add.'}</p> : (
          <div className="max-h-[32rem] space-y-1 overflow-y-auto" data-mini-picks>
            {others.map((p) => { const I = categoryIcon(p.category); return (
              <button key={p.id} type="button" disabled={f.listings.length >= max} onClick={() => set({ listings: [...f.listings, { id: p.id, mode: 'site' }] })} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-paper disabled:opacity-50">
                <I className="size-4 shrink-0 text-brand" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.title}</span><span className="text-xs text-muted">{[p.origin, p.destination].filter(Boolean).join(' → ')} · {money(p.price, p.currency)}{p.status !== 'Active' ? ` · ${p.status}` : ''}</span></span><Plus className="size-4 text-muted" />
              </button>) })}
          </div>
        )}
      </Card>
    </div>
  )
}

function NoticesEditor({ notices, onChange }: { notices: MiniNotice[]; onChange: (n: MiniNotice[]) => void }) {
  const upd = (i: number, p: Partial<MiniNotice>) => onChange(notices.map((n, k) => (k === i ? { ...n, ...p } : n)))
  return (
    <Card title="Notice board" action={<Button type="button" size="sm" variant="outline" onClick={() => onChange([{ id: '', title: '', text: '', level: 'info', at: new Date().toISOString(), pinned: false }, ...notices])}><Megaphone className="size-4" /> Add a notice</Button>}>
      <p className="mb-3 text-sm text-muted">Tell visitors what they need to know: timings, crowd notices, closed roads, gate changes, weather. "Urgent" notices also show as a red bar on top of the site.</p>
      {notices.length === 0 && <p className="text-sm text-muted">No notices.</p>}
      <div className="space-y-3" data-mini-notices-editor>
        {notices.map((n, i) => (
          <div key={i} className={cx('rounded-xl border p-3', n.level === 'urgent' ? 'border-red-300 bg-red-50/50' : n.level === 'warning' ? 'border-amber-300 bg-amber-50/50' : 'border-line')}>
            <div className="grid gap-2 sm:grid-cols-[1fr_9rem_10rem_auto]">
              <input className="input" value={n.title} onChange={(ev) => upd(i, { title: ev.target.value })} placeholder="Title" aria-label="Notice title" required />
              <select className="input" value={n.level} onChange={(ev) => upd(i, { level: ev.target.value as MiniNotice['level'] })} aria-label="Level"><option value="info">Info</option><option value="warning">Important</option><option value="urgent">Urgent</option></select>
              <input className="input" type="date" value={(n.until ?? '').slice(0, 10)} onChange={(ev) => upd(i, { until: ev.target.value || null })} aria-label="Show until" title="Show until (empty = always)" />
              <button type="button" onClick={() => onChange(notices.filter((_, k) => k !== i))} className="p-2 text-muted hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
            <textarea className="input mt-2" rows={2} value={n.text ?? ''} onChange={(ev) => upd(i, { text: ev.target.value })} placeholder="Details" aria-label="Notice text" />
            <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" className="accent-brand" checked={!!n.pinned} onChange={(ev) => upd(i, { pinned: ev.target.checked })} /> Pin to the top</label>
          </div>
        ))}
      </div>
    </Card>
  )
}

const SECTIONS: { key: string; label: string }[] = [
  { key: 'notices', label: 'Notice board' }, { key: 'highlights', label: 'Highlights' }, { key: 'listings', label: 'Products' }, { key: 'schedule', label: 'Schedule / plan' },
  { key: 'gallery', label: 'Gallery' }, { key: 'info', label: 'Good to know' }, { key: 'venue', label: 'Venue map' }, { key: 'faq', label: 'FAQ' }, { key: 'contact', label: 'Contact band' },
]

function Rows<T>({ title, rows, onChange, make, render, addLabel }: { title: string; rows: T[]; onChange: (r: T[]) => void; make: () => T; render: (r: T, up: (p: Partial<T>) => void) => ReactNode; addLabel: string }) {
  return (
    <Card title={title} action={<Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, make()])}><Plus className="size-4" /> {addLabel}</Button>}>
      {rows.length === 0 && <p className="text-sm text-muted">None yet.</p>}
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex gap-2 rounded-xl border border-line p-2">
            <div className="min-w-0 flex-1">{render(r, (p) => onChange(rows.map((x, k) => (k === i ? { ...x, ...p } : x))))}</div>
            <button type="button" onClick={() => onChange(rows.filter((_, k) => k !== i))} className="self-start p-2 text-muted hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
      </div>
    </Card>
  )
}

function ContentEditor({ c, setC, isEvent, onUpload, uploading }: { c: MiniContent; setC: (p: Partial<MiniContent>) => void; isEvent: boolean; onUpload: (f: File) => void; uploading: boolean }) {
  const hidden = new Set(c.hidden ?? [])
  return (
    <div className="space-y-4">
      <Card title="Sections on the home page">
        <div className="flex flex-wrap gap-2">
          {SECTIONS.map((s) => <label key={s.key} className={cx('flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm', hidden.has(s.key) ? 'border-line text-muted' : 'border-brand/40 bg-brand-light')}><input type="checkbox" className="accent-brand" checked={!hidden.has(s.key)} onChange={(ev) => setC({ hidden: ev.target.checked ? [...hidden].filter((h) => h !== s.key) : [...hidden, s.key] })} /> {s.label}</label>)}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Input label="Products section title" value={c.listingsTitle ?? ''} onChange={(ev) => setC({ listingsTitle: ev.target.value })} placeholder="Automatic (e.g. Routes & timetable)" />
          <Input label="Directions link (optional)" value={c.mapUrl ?? ''} onChange={(ev) => setC({ mapUrl: ev.target.value })} placeholder="https://maps.app.goo.gl/…" />
          <Input label="Your main website (optional)" value={c.websiteUrl ?? ''} onChange={(ev) => setC({ websiteUrl: ev.target.value })} placeholder="https://…" />
        </div>
      </Card>
      <Rows title="Highlights (up to 8)" addLabel="Add" rows={c.highlights ?? []} onChange={(r) => setC({ highlights: r.slice(0, 8) })} make={() => ({ icon: '✨', title: '', text: '' })}
        render={(h, up) => <div className="grid gap-2 sm:grid-cols-[4rem_1fr_2fr]"><input className="input text-center" value={h.icon ?? ''} onChange={(ev) => up({ icon: ev.target.value })} aria-label="Icon (emoji)" /><input className="input" value={h.title} onChange={(ev) => up({ title: ev.target.value })} placeholder="AC fleet" /><input className="input" value={h.text ?? ''} onChange={(ev) => up({ text: ev.target.value })} placeholder="Short line" /></div>} />
      <Rows title={isEvent ? 'Schedule' : 'Plan / itinerary (optional)'} addLabel="Add a row" rows={c.schedule ?? []} onChange={(r) => setC({ schedule: r })} make={() => ({ day: c.schedule?.at(-1)?.day ?? (isEvent ? 'Day 1' : ''), time: '', title: '', text: '' })}
        render={(s, up) => <div className="grid grid-cols-[1fr_6rem] gap-2 sm:grid-cols-[8rem_6rem_1fr]"><input className="input" value={s.day ?? ''} onChange={(ev) => up({ day: ev.target.value })} placeholder="Day 1 / 14 Jan" /><input className="input" value={s.time ?? ''} onChange={(ev) => up({ time: ev.target.value })} placeholder="06:00" /><input className="input col-span-2 sm:col-span-1" value={s.title} onChange={(ev) => up({ title: ev.target.value })} placeholder="Shahi Snan (royal bath)" /><input className="input col-span-2 sm:col-span-3" value={s.text ?? ''} onChange={(ev) => up({ text: ev.target.value })} placeholder="Details (optional)" /></div>} />
      <Rows title="Good to know" addLabel="Add" rows={c.infos ?? []} onChange={(r) => setC({ infos: r })} make={() => ({ title: '', text: '' })}
        render={(x, up) => <div className="grid gap-2"><input className="input" value={x.title} onChange={(ev) => up({ title: ev.target.value })} placeholder="How to reach / what to carry / parking" /><textarea className="input" rows={2} value={x.text} onChange={(ev) => up({ text: ev.target.value })} /></div>} />
      <Rows title="FAQ" addLabel="Add a question" rows={c.faqs ?? []} onChange={(r) => setC({ faqs: r })} make={() => ({ q: '', a: '' })}
        render={(x, up) => <div className="grid gap-2"><input className="input" value={x.q} onChange={(ev) => up({ q: ev.target.value })} placeholder="Question" /><textarea className="input" rows={2} value={x.a} onChange={(ev) => up({ a: ev.target.value })} placeholder="Answer" /></div>} />
      <Card title={`Gallery (${c.gallery?.length ?? 0} of 24)`} action={<label className="hx-btn inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold">{uploading ? 'Uploading…' : <><ImagePlus className="size-4" /> Add a picture</>}<input type="file" accept="image/*" className="hidden" onChange={(ev) => { const fl = ev.target.files?.[0]; if (fl) onUpload(fl) }} /></label>}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {(c.gallery ?? []).map((g, k) => <div key={k} className="relative"><img src={g} alt="" className="aspect-square w-full rounded-lg object-cover" /><button type="button" onClick={() => setC({ gallery: (c.gallery ?? []).filter((_, j) => j !== k) })} className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white" aria-label="Remove"><X className="size-3" /></button></div>)}
        </div>
      </Card>
      <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 className="size-3.5" /> Text only (no HTML). Pictures are cleaned when uploaded.</p>
    </div>
  )
}

interface CopyResult {
  source: string; method: string; title?: string | null; tagline?: string | null; about?: string | null
  highlights: NonNullable<MiniContent['highlights']>; faqs: NonNullable<MiniContent['faqs']>; infos: NonNullable<MiniContent['infos']>; schedule: NonNullable<MiniContent['schedule']>
  notices: MiniNotice[]; venueName?: string | null; venueAddress?: string | null; eventStart?: string | null; eventEnd?: string | null
  contactPhone?: string | null; whatsApp?: string | null; websiteUrl?: string | null; heroImage?: string | null; logoUrl?: string | null; gallery: string[]; primaryColor?: string | null; note?: string | null
}

/** Copy from a website (2 Dec 2026): paste a link; the server reads the page and the editor fills the boxes (empty ones, or all). */
function CopyFromWebsite({ kind, onApply }: { kind: string; onApply: (r: CopyResult, replace: boolean) => void }) {
  const [url, setUrl] = useState('')
  const [used, setUsed] = useState<'' | 'empty' | 'all'>('')
  const go = useMutation({ mutationFn: () => api.post<CopyResult>('/mini-sites/copy', { url, kind }), onSuccess: () => setUsed('') })
  const r = go.data
  const found = r ? [
    r.title && 'title', r.tagline && 'tagline', r.about && 'about text', r.highlights.length && `${r.highlights.length} highlights`, r.notices.length && `${r.notices.length} notices`,
    r.schedule.length && `${r.schedule.length} schedule rows`, r.infos.length && `${r.infos.length} "good to know"`, r.faqs.length && `${r.faqs.length} FAQs`,
    (r.venueName || r.venueAddress) && 'venue', r.eventStart && 'event dates', r.contactPhone && 'phone', r.whatsApp && 'WhatsApp',
    (r.heroImage ? 1 : 0) + r.gallery.length > 0 && `${(r.heroImage ? 1 : 0) + r.gallery.length} pictures`, r.logoUrl && 'logo',
  ].filter(Boolean) as string[] : []
  return (
    <Card title="Copy from a website">
      <p className="text-sm text-muted">Paste the address of the event's or the business's own website. We read the page, copy its pictures onto our server and fill the boxes for you to check.</p>
      {/* not a <form>: this card sits inside the editor's own form */}
      <div className="mt-3 flex flex-wrap gap-2" data-mini-copy>
        <input className="input min-w-0 flex-1" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (url.trim()) go.mutate() } }} placeholder="https://www.example.com" aria-label="Website address" />
        <Button type="button" onClick={() => { if (url.trim()) go.mutate() }} loading={go.isPending} data-copy-go><Globe className="size-4" /> {go.isPending ? 'Reading the page…' : 'Copy'}</Button>
      </div>
      <ErrorNote error={go.error} />
      {r && (
        <div className="mt-3 rounded-xl bg-paper p-3 text-sm" data-mini-copy-result>
          <p className="font-semibold">{found.length ? `Found: ${found.join(', ')}.` : 'Nothing useful found on that page.'}</p>
          {r.note && <p className="mt-1 text-xs text-muted">{r.note}</p>}
          {r.heroImage && <div className="mt-2 flex gap-2 overflow-x-auto no-scrollbar">{[r.heroImage, ...r.gallery].slice(0, 6).map((g) => <img key={g} src={g} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover" />)}</div>}
          {found.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={() => { onApply(r, false); setUsed('empty') }} data-copy-fill>Fill empty boxes</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { onApply(r, true); setUsed('all') }} data-copy-replace>Replace everything</Button>
              {used && <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="size-3.5" /> {used === 'all' ? 'Replaced.' : 'Filled.'} Check the tabs, then Save.</span>}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function applyCopy(f: Form, r: CopyResult, replace: boolean): Form {
  const pick = <T,>(cur: T, next: T | null | undefined, empty: (v: T) => boolean): T => (next == null || (Array.isArray(next) && next.length === 0) ? cur : replace || empty(cur) ? next : cur)
  const blankS = (v: string | null | undefined) => !v || !String(v).trim()
  const blankA = (v: unknown[] | null | undefined) => !v || v.length === 0
  const dt = (s?: string | null) => (s ? s.slice(0, 16) : null)
  const c = f.content
  return {
    ...f,
    title: pick(f.title, r.title, blankS) ?? f.title,
    slug: f.slug || (r.title ? slugify(r.title) : f.slug),
    tagline: pick(f.tagline, r.tagline, blankS), about: pick(f.about, r.about, blankS),
    heroImage: pick(f.heroImage, r.heroImage, blankS), logoUrl: pick(f.logoUrl, r.logoUrl, blankS),
    primaryColor: r.primaryColor && (replace || f.primaryColor === '#124e78') ? r.primaryColor : f.primaryColor,
    contactPhone: pick(f.contactPhone, r.contactPhone, blankS), whatsApp: pick(f.whatsApp, r.whatsApp, blankS),
    venueName: pick(f.venueName, r.venueName, blankS), venueAddress: pick(f.venueAddress, r.venueAddress, blankS),
    eventStart: f.kind === 'Event' ? pick(f.eventStart, dt(r.eventStart), blankS) : f.eventStart,
    eventEnd: f.kind === 'Event' ? pick(f.eventEnd, dt(r.eventEnd), blankS) : f.eventEnd,
    notices: pick(f.notices, r.notices, blankA),
    content: {
      ...c,
      highlights: pick(c.highlights ?? [], r.highlights, blankA), faqs: pick(c.faqs ?? [], r.faqs, blankA), infos: pick(c.infos ?? [], r.infos, blankA),
      schedule: pick(c.schedule ?? [], r.schedule, blankA), gallery: pick(c.gallery ?? [], r.gallery, blankA), websiteUrl: pick(c.websiteUrl, r.websiteUrl, blankS),
    },
  }
}
