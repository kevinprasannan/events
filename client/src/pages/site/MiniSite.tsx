import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Bus as BusIcon, CalendarDays, Car, Clock, ExternalLink, Globe, Info, Mail, MapPin, Megaphone, MessageCircle, Phone, Route, Search, Ticket, TriangleAlert, Users, X } from 'lucide-react'
import { CATEGORY_MAP, categoryIcon } from '../../lib/categories'
import { money } from '../../lib/format'
import { LangSwitch, useT } from '../../lib/i18n'
import type { ChannelItem, PortalPublic } from '../../lib/types'
import { cx } from '../../components/ui'
import { PlaceInput } from '../../components/PlaceInput'
import { RouteMap } from '../../components/TransferMap'

/**
 * Mini-sites (2 Dec 2026): one seller's small website for an event (closes by itself after the event) or for its own products.
 * Served inside the agency-website shell (PortalSite), which keeps the item / booking / payment pages; this file draws the parts that
 * make a mini-site its own: the header, the home page with a template per product, the footer and the "event is over" page.
 */
export interface MiniListing { id: number; mode: 'site' | 'redirect' | 'enquiry'; url?: string | null }
export interface MiniNotice { id: string; title: string; text?: string | null; level: 'info' | 'warning' | 'urgent'; at?: string | null; pinned?: boolean; until?: string | null }
export interface MiniContent {
  highlights?: { icon?: string | null; title: string; text?: string | null }[] | null
  faqs?: { q: string; a: string }[] | null
  gallery?: string[] | null
  schedule?: { day?: string | null; time?: string | null; title: string; text?: string | null }[] | null
  infos?: { title: string; text: string }[] | null
  hidden?: string[] | null
  mapUrl?: string | null
  websiteUrl?: string | null
  listingsTitle?: string | null
}
export interface MiniPublic {
  id: number; kind: 'Event' | 'Product'; template: string; title: string; tagline?: string | null; about?: string | null; heroImage?: string | null; whatsApp?: string | null
  venueName?: string | null; venueAddress?: string | null; eventStart?: string | null; eventEnd?: string | null; state: string
  listings: MiniListing[]; notices: MiniNotice[]; content: MiniContent; preview: boolean
}

type Req = <T>(method: string, url: string, body?: unknown) => Promise<T>

const DAY = (s?: string | null) => (s ? new Date(s.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '')
const waLink = (n?: string | null) => (n ? `https://wa.me/${n.replace(/\D/g, '')}` : null)

/** auto → the template of the products the site sells most of. */
export function miniTemplate(mini: MiniPublic, items: ChannelItem[]): string {
  if (mini.template && mini.template !== 'auto') return mini.template
  if (mini.kind === 'Event') return 'event'
  const n: Record<string, number> = {}
  for (const i of items) {
    const k = i.category === 'Bus' ? 'bus' : i.category === 'Car' ? 'car' : i.category === 'Hotel' ? 'stay' : i.category === 'Helicopter' ? 'helicopter' : i.category === 'Cruise' ? 'cruise'
      : ['Sightseeing', 'Activity', 'Holidays'].includes(i.category) ? 'tours' : i.category === 'Event' ? 'event' : 'general'
    n[k] = (n[k] ?? 0) + 1
  }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'general'
}

const LISTING_TITLE: Record<string, string> = { bus: 'Routes & timetable', car: 'Our fleet', tours: 'Tours & experiences', stay: 'Rooms & stays', helicopter: 'Flights', cruise: 'Cruises', event: 'Tickets & passes', general: 'What we offer' }

/** Live countdown to the event's start. */
function Countdown({ to }: { to: string }) {
  const { t } = useT()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h) }, [])
  const ms = new Date(to).getTime() - now
  if (ms <= 0) return <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/20 px-4 py-1.5 text-sm font-bold" data-mini-countdown="on">● {t('Happening now')}</p>
  const d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60
  return (
    <div className="mt-5 flex gap-2 sm:gap-3" data-mini-countdown>
      {([[d, t('days')], [h, t('hours')], [m, t('min')], [s, t('sec')]] as const).map(([v, l]) => (
        <div key={l} className="min-w-[3.6rem] rounded-xl bg-white/15 px-3 py-2 text-center backdrop-blur-sm ring-1 ring-white/25">
          <div className="text-2xl font-extrabold tabular-nums sm:text-3xl">{String(v).padStart(2, '0')}</div>
          <div className="text-[11px] uppercase tracking-wide opacity-80">{l}</div>
        </div>
      ))}
    </div>
  )
}

export function MiniHeader({ site, mini, base }: { site: PortalPublic; mini: MiniPublic; base: string }) {
  const { t } = useT()
  const hide = new Set(mini.content.hidden ?? [])
  const [open, setOpen] = useState(false)
  const links = [
    !hide.has('listings') && mini.listings.length > 0 && { href: '#mini-listings', label: t('Book') },
    (mini.content.schedule?.length ?? 0) > 0 && !hide.has('schedule') && { href: '#mini-schedule', label: mini.kind === 'Event' ? t('Schedule') : t('Plan') },
    (mini.notices.length > 0 && !hide.has('notices')) && { href: '#mini-notices', label: t('Notices') },
    ((mini.content.infos?.length ?? 0) > 0 || mini.venueName) && { href: '#mini-info', label: t('Good to know') },
    (mini.content.faqs?.length ?? 0) > 0 && !hide.has('faq') && { href: '#mini-faq', label: t('FAQ') },
    { href: '#mini-contact', label: t('Contact') },
  ].filter(Boolean) as { href: string; label: string }[]
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 text-white shadow-sm backdrop-blur" style={{ background: 'color-mix(in srgb, var(--pc) 92%, transparent)' }} data-mini-header>
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5">
        <Link to={base || '/'} className="flex min-w-0 items-center gap-2.5">
          {site.logoUrl ? <img src={site.logoUrl} alt="" className="size-9 shrink-0 rounded-lg bg-white object-contain p-0.5" /> : <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/15 font-extrabold">{mini.title.slice(0, 1)}</span>}
          <span className="truncate text-base font-bold leading-tight">{mini.title}</span>
        </Link>
        <nav className="hidden items-center gap-5 text-sm font-semibold md:flex">
          {links.map((l) => <a key={l.href} href={l.href} onClick={(e) => { const el = document.querySelector(l.href); if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }) } }} className="opacity-90 hover:opacity-100">{l.label}</a>)}
          {mini.listings.some((l) => (l.mode ?? 'site') === 'site') && <Link to={`${base}/booking`} className="opacity-90 hover:opacity-100">{t('Find my booking')}</Link>}
          <LangSwitch onDark />
        </nav>
        <button type="button" className="rounded-lg bg-white/15 px-3 py-1.5 text-sm font-semibold md:hidden" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? t('Close') : t('Menu')}</button>
      </div>
      {open && (
        <nav className="space-y-1 border-t border-white/10 px-4 py-3 text-sm font-semibold md:hidden">
          {links.map((l) => <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-white/10">{l.label}</a>)}
          {mini.listings.some((l) => (l.mode ?? 'site') === 'site') && <Link to={`${base}/booking`} onClick={() => setOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-white/10">{t('Find my booking')}</Link>}
          <div className="px-2 pt-1"><LangSwitch onDark /></div>
        </nav>
      )}
      {mini.preview && <div className="bg-amber-400 px-4 py-1 text-center text-xs font-bold text-amber-950" data-mini-preview>{t('Preview: this site is not live yet. Only people with this link see it.')}</div>}
    </header>
  )
}

function NoticeCard({ n }: { n: MiniNotice }) {
  const tone = n.level === 'urgent' ? 'border-red-300 bg-red-50 text-red-950' : n.level === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-sky-200 bg-sky-50 text-sky-950'
  const Icon = n.level === 'urgent' ? TriangleAlert : n.level === 'warning' ? Megaphone : Info
  return (
    <article className={cx('rounded-xl border p-4', tone)} data-mini-notice={n.level}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0" />
        <div className="min-w-0">
          <p className="font-bold">{n.title}{n.pinned && <span className="ms-2 rounded-full bg-black/10 px-2 py-0.5 text-[11px] font-semibold">📌</span>}</p>
          {n.text && <p className="mt-1 text-sm whitespace-pre-line opacity-90">{n.text}</p>}
          {n.at && <p className="mt-1.5 text-xs opacity-70">{DAY(n.at)}</p>}
        </div>
      </div>
    </article>
  )
}

/** The button under a product: book here, on the seller's own website, or send an enquiry. */
function CardAction({ base, item, listing }: { base: string; item: ChannelItem; listing?: MiniListing }) {
  const { t } = useT()
  const cls = 'inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:brightness-110'
  if (listing?.mode === 'redirect' && listing.url) return <a href={listing.url} target="_blank" rel="noopener noreferrer" className={cls} style={{ background: 'var(--ac)' }} data-mini-action="redirect">{t('Book on our website')} <ExternalLink className="size-4" /></a>
  if (listing?.mode === 'enquiry') return <Link to={`${base}/enquiry?item=${item.id}`} className={cls} style={{ background: 'var(--ac)' }} data-mini-action="enquiry">{t('Enquire')} <MessageCircle className="size-4" /></Link>
  return <Link to={`${base}/item/${item.id}`} className={cls} style={{ background: 'var(--ac)' }} data-mini-action="site">{item.category === 'Bus' ? t('Choose seats') : t('View & book')} <ArrowRight className="size-4" /></Link>
}

function Price({ item }: { item: ChannelItem }) {
  const { t } = useT()
  if (!item.price) return null
  return <p className="text-right"><span className="block text-[11px] text-muted">{t('from')}</span><span className="text-lg font-extrabold" style={{ color: 'var(--pc)' }}>{money(item.price, item.currency)}</span></p>
}

function BusRoutes({ items, base, lmap }: { items: ChannelItem[]; base: string; lmap: Map<number, MiniListing> }) {
  const { t, tc } = useT()
  const [view, setView] = useState<'cards' | 'table'>('cards')
  return (
    <div>
      <div className="mb-4 inline-flex rounded-full bg-white p-1 shadow-sm ring-1 ring-line">
        {(['cards', 'table'] as const).map((v) => <button key={v} type="button" onClick={() => setView(v)} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', view === v ? 'text-white' : 'text-muted')} style={view === v ? { background: 'var(--pc)' } : undefined}>{v === 'cards' ? t('Routes') : t('Timetable')}</button>)}
      </div>
      {view === 'cards' ? (
        <div className="grid gap-4 md:grid-cols-2" data-mini-routes>
          {items.map((i) => {
            const a = i.attributes ?? {}
            return (
              <article key={i.id} className="mini-card rounded-2xl bg-white p-5 shadow-sm ring-1 ring-line">
                <div className="flex items-center justify-between gap-3 text-xs font-semibold text-muted"><span className="inline-flex items-center gap-1.5"><BusIcon className="size-4" style={{ color: 'var(--pc)' }} /> {a.operator || tc(i.title)}</span>{a.busType && <span className="rounded-full bg-paper px-2 py-0.5">{a.busType}</span>}</div>
                <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                  <div><p className="text-2xl font-extrabold tabular-nums">{a.departureTime || '—'}</p><p className="truncate text-sm font-semibold">{i.origin}</p></div>
                  <div className="flex w-20 items-center gap-1 sm:w-32"><span className="size-2 rounded-full" style={{ background: 'var(--pc)' }} /><span className="h-0.5 flex-1 rounded" style={{ background: 'linear-gradient(90deg, var(--pc), var(--ac))' }} /><span className="size-2 rounded-full" style={{ background: 'var(--ac)' }} /></div>
                  <div className="text-right"><p className="text-2xl font-extrabold tabular-nums">{a.arrivalTime || '—'}</p><p className="truncate text-sm font-semibold">{i.destination}</p></div>
                </div>
                {(a.boardingPoint || a.droppingPoint) && <p className="mt-3 text-xs text-muted">{a.boardingPoint && <>{t('Boarding')}: {a.boardingPoint}</>}{a.boardingPoint && a.droppingPoint && ' · '}{a.droppingPoint && <>{t('Drop')}: {a.droppingPoint}</>}</p>}
                <div className="mt-4 flex items-end justify-between gap-3">{(lmap.get(i.id)?.mode ?? 'site') === 'site' && <Price item={i} />}<CardAction base={base} item={i} listing={lmap.get(i.id)} /></div>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-line" data-mini-timetable>
          <table className="w-full min-w-[34rem] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="px-4 py-3">{t('From')}</th><th className="px-4 py-3">{t('To')}</th><th className="px-4 py-3">{t('Departs')}</th><th className="px-4 py-3">{t('Arrives')}</th><th className="px-4 py-3">{t('Bus')}</th><th className="px-4 py-3 text-right">{t('Fare')}</th><th /></tr></thead>
            <tbody>{items.map((i) => { const a = i.attributes ?? {}; return (
              <tr key={i.id} className="border-t border-line"><td className="px-4 py-3 font-semibold">{i.origin}</td><td className="px-4 py-3 font-semibold">{i.destination}</td><td className="px-4 py-3 tabular-nums">{a.departureTime}</td><td className="px-4 py-3 tabular-nums">{a.arrivalTime}</td><td className="px-4 py-3">{a.busType}</td><td className="px-4 py-3 text-right font-bold">{i.price && (lmap.get(i.id)?.mode ?? 'site') === 'site' ? money(i.price, i.currency) : ''}</td><td className="px-4 py-3 text-right"><CardAction base={base} item={i} listing={lmap.get(i.id)} /></td></tr>
            ) })}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Fleet({ items, base, lmap }: { items: ChannelItem[]; base: string; lmap: Map<number, MiniListing> }) {
  const { t, tc } = useT()
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" data-mini-fleet>
      {items.map((i) => {
        const a = i.attributes ?? {}
        const more = i.rateCard?.vehicles ?? []
        return (
          <article key={i.id} className="mini-card group overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-line">
            <div className="relative aspect-[16/10] overflow-hidden bg-paper">
              {i.images[0] ? <img src={i.images[0]} alt="" className="size-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="grid size-full place-items-center"><Car className="size-14 text-muted" /></div>}
              {a.vehicleType && <span className="absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-bold text-white" style={{ background: 'var(--pc)' }}>{a.vehicleType}</span>}
            </div>
            <div className="p-5">
              <h3 className="text-lg font-bold leading-snug">{tc(i.title)}</h3>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold text-muted">
                {a.seats && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1"><Users className="size-3.5" /> {t('{n} seats', { n: a.seats })}</span>}
                {a.bags && <span className="rounded-full bg-paper px-2.5 py-1">🧳 {a.bags}</span>}
                {a.ac === 'Yes' && <span className="rounded-full bg-paper px-2.5 py-1">❄ AC</span>}
                {a.vehicleClass && <span className="rounded-full bg-paper px-2.5 py-1">{a.vehicleClass}</span>}
                {a.rateType && <span className="rounded-full bg-paper px-2.5 py-1">{a.rateType}</span>}
              </div>
              {more.length > 0 && <p className="mt-2 text-xs text-muted">{t('Also available')}: {more.map((v) => `${v.name} (${v.seats})`).join(', ')}</p>}
              <div className="mt-4 flex items-end justify-between gap-3">{(lmap.get(i.id)?.mode ?? 'site') === 'site' && <Price item={i} />}<CardAction base={base} item={i} listing={lmap.get(i.id)} /></div>
            </div>
          </article>
        )
      })}
    </div>
  )
}

function Cards({ items, base, lmap }: { items: ChannelItem[]; base: string; lmap: Map<number, MiniListing> }) {
  const { t, tc } = useT()
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" data-mini-cards>
      {items.map((i) => {
        const def = CATEGORY_MAP[i.category]
        const Icon = categoryIcon(i.category)
        const facts = (def?.fields ?? []).filter((f) => f.highlight && i.attributes?.[f.key]).slice(0, 3).map((f) => i.attributes![f.key])
        return (
          <article key={i.id} className="mini-card group flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-line">
            <div className="relative aspect-[4/3] overflow-hidden bg-paper">
              {i.images[0] ? <img src={i.images[0]} alt="" className="size-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="grid size-full place-items-center"><Icon className="size-14 text-muted" /></div>}
              <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold" style={{ color: 'var(--pc)' }}><Icon className="size-3.5" /> {tc(def?.label ?? i.category)}</span>
              {i.instant && <span className="absolute right-3 top-3 rounded-full px-2.5 py-1 text-xs font-bold text-white" style={{ background: 'var(--ac)' }}>⚡ {t('Instant')}</span>}
            </div>
            <div className="flex flex-1 flex-col p-5">
              <h3 className="text-lg font-bold leading-snug">{tc(i.title)}</h3>
              {(i.origin || i.destination) && <p className="mt-1 inline-flex items-center gap-1 text-sm text-muted"><MapPin className="size-3.5" /> {[i.origin, i.destination].filter(Boolean).join(' → ')}</p>}
              {facts.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{facts.map((f) => <span key={f} className="rounded-full bg-paper px-2.5 py-1 text-xs font-semibold text-muted">{f}</span>)}</div>}
              {i.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{tc(i.description)}</p>}
              <div className="mt-auto flex items-end justify-between gap-3 pt-4">{(lmap.get(i.id)?.mode ?? 'site') === 'site' && <Price item={i} />}<CardAction base={base} item={i} listing={lmap.get(i.id)} /></div>
            </div>
          </article>
        )
      })}
    </div>
  )
}

function Section({ id, title, kicker, children, tint }: { id: string; title: string; kicker?: string; children: React.ReactNode; tint?: boolean }) {
  return (
    <section id={id} className={cx('scroll-mt-20 py-12 sm:py-16', tint && 'bg-white')}>
      <div className="mx-auto max-w-6xl px-4">
        {kicker && <p className="text-xs font-bold uppercase tracking-[0.2em]" style={{ color: 'var(--ac)' }}>{kicker}</p>}
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h2>
        <div className="mt-6">{children}</div>
      </div>
    </section>
  )
}

export function MiniHome({ site, mini, base, req, slug }: { site: PortalPublic; mini: MiniPublic; base: string; req: Req; slug: string }) {
  const { t, tc } = useT()
  const catalog = useQuery({ queryKey: ['site', slug, 'mini-catalog'], queryFn: () => req<ChannelItem[]>('GET', '/catalog') })
  const items = catalog.data ?? []
  const lmap = useMemo(() => new Map(mini.listings.map((l) => [l.id, l])), [mini.listings])
  const tpl = miniTemplate(mini, items)
  const hide = new Set(mini.content.hidden ?? [])
  const [q, setQ] = useState('')
  const [shot, setShot] = useState<string | null>(null)
  const hero = mini.heroImage ?? items.find((i) => i.images[0])?.images[0] ?? null
  const shown = q.trim() ? items.filter((i) => `${i.title} ${i.origin ?? ''} ${i.destination ?? ''} ${Object.values(i.attributes ?? {}).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())) : items
  const urgent = mini.notices.filter((n) => n.level === 'urgent')
  const c = mini.content
  const days = useMemo(() => {
    const g: { day: string; rows: NonNullable<MiniContent['schedule']> }[] = []
    for (const s of c.schedule ?? []) { const d = s.day || ''; const last = g[g.length - 1]; if (last && last.day === d) last.rows.push(s); else g.push({ day: d, rows: [s] }) }
    return g
  }, [c.schedule])
  const wa = waLink(mini.whatsApp)
  // An information-only event site (no products): no products section; the main button goes to its own registration page.
  const infoOnly = mini.listings.length === 0
  const toListings = () => document.getElementById('mini-listings')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const mapSrc = mini.venueAddress || mini.venueName ? `https://maps.google.com/maps?q=${encodeURIComponent([mini.venueName, mini.venueAddress].filter(Boolean).join(', '))}&output=embed` : null

  return (
    <div data-mini-home data-mini-template={tpl}>
      {urgent.length > 0 && !hide.has('notices') && (
        <div className="bg-red-600 px-4 py-2 text-center text-sm font-bold text-white" data-mini-urgent>
          <TriangleAlert className="me-1.5 inline size-4" />{urgent[0].title}{urgent.length > 1 && <a href="#mini-notices" className="ms-2 underline">+{urgent.length - 1}</a>}
        </div>
      )}
      {/* Hero */}
      <section className="mini-hero relative isolate overflow-hidden text-white">
        {hero && <img src={hero} alt="" className="mini-hero-img absolute inset-0 -z-20 size-full object-cover" />}
        <div className="absolute inset-0 -z-10" style={{ background: hero ? 'linear-gradient(120deg, color-mix(in srgb, var(--pc) 88%, black) 0%, color-mix(in srgb, var(--pc) 55%, transparent) 55%, rgba(0,0,0,.25) 100%)' : 'linear-gradient(120deg, var(--pc), color-mix(in srgb, var(--pc) 60%, var(--ac)))' }} />
        <div className="mx-auto max-w-6xl px-4 py-16 sm:py-24">
          <p className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-bold uppercase tracking-wider ring-1 ring-white/25">
            {mini.kind === 'Event' ? <><Ticket className="size-3.5" /> {t('Event')}</> : <><Globe className="size-3.5" /> {tc(LISTING_TITLE[tpl] ?? 'What we offer')}</>}
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">{tc(mini.title)}</h1>
          {mini.tagline && <p className="mt-4 max-w-2xl text-lg opacity-90 sm:text-xl">{tc(mini.tagline)}</p>}
          {mini.kind === 'Event' && (
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold">
              {mini.eventStart && <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4" /> {DAY(mini.eventStart)}{mini.eventEnd && mini.eventEnd.slice(0, 10) !== mini.eventStart.slice(0, 10) && ` – ${DAY(mini.eventEnd)}`}</span>}
              {mini.venueName && <span className="inline-flex items-center gap-1.5"><MapPin className="size-4" /> {mini.venueName}</span>}
            </div>
          )}
          {mini.kind === 'Event' && mini.eventStart && <Countdown to={mini.eventStart} />}
          <div className="mt-7 flex flex-wrap gap-3">
            {infoOnly && c.websiteUrl ? (
              <a href={c.websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:scale-[1.03]" style={{ background: 'var(--ac)' }} data-mini-cta="register">
                {t('Register now')} <ExternalLink className="size-4" />
              </a>
            ) : !infoOnly && (
              <button type="button" onClick={toListings} className="inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:scale-[1.03]" style={{ background: 'var(--ac)' }} data-mini-cta>
                {tpl === 'bus' ? t('See routes') : tpl === 'car' ? t('See our fleet') : mini.kind === 'Event' ? t('Get tickets') : t('Book now')} <ArrowRight className="size-4" />
              </button>
            )}
            {infoOnly && days.length > 0 && <button type="button" onClick={() => document.getElementById('mini-schedule')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-3 text-sm font-bold ring-1 ring-white/30 hover:bg-white/25"><CalendarDays className="size-4" /> {t('Programme')}</button>}
            {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-3 text-sm font-bold ring-1 ring-white/30 hover:bg-white/25"><MessageCircle className="size-4" /> WhatsApp</a>}
            {site.contactPhone && <a href={`tel:${site.contactPhone}`} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-3 text-sm font-bold ring-1 ring-white/30 hover:bg-white/25"><Phone className="size-4" /> {t('Call')}</a>}
          </div>
          {tpl === 'car' && items.length > 0 && <TransferSearchBox items={items} base={base} lmap={lmap} />}
        </div>
      </section>

      {/* Highlights */}
      {(c.highlights?.length ?? 0) > 0 && !hide.has('highlights') && (
        <div className="relative z-10 mx-auto -mt-10 max-w-6xl px-4">
          <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-lg ring-1 ring-line sm:grid-cols-2 lg:grid-cols-4" data-mini-highlights>
            {c.highlights!.map((h, k) => (
              <div key={k} className="flex gap-3 rounded-xl p-2">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl text-xl" style={{ background: 'color-mix(in srgb, var(--pc) 12%, white)' }}>{h.icon || '✨'}</span>
                <div><p className="font-bold leading-tight">{tc(h.title)}</p>{h.text && <p className="mt-0.5 text-sm text-muted">{tc(h.text)}</p>}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notices */}
      {mini.notices.length > 0 && !hide.has('notices') && (
        <Section id="mini-notices" kicker={t('Notice board')} title={mini.kind === 'Event' ? t('Latest updates for visitors') : t('Latest updates')}>
          <div className="grid gap-3 md:grid-cols-2">{mini.notices.map((n) => <NoticeCard key={n.id} n={n} />)}</div>
        </Section>
      )}

      {/* Listings by template */}
      {!hide.has('listings') && !infoOnly && (
        <Section id="mini-listings" tint kicker={mini.kind === 'Event' ? t('Book') : t('Book online')} title={tc(c.listingsTitle || LISTING_TITLE[tpl] || 'What we offer')}>
          {items.length > 6 && (
            <label className="mb-5 flex max-w-md items-center gap-2 rounded-full bg-paper px-4 py-2 ring-1 ring-line">
              <Search className="size-4 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tpl === 'bus' ? t('Search a city or route') : t('Search')} className="w-full bg-transparent text-sm outline-none" />
            </label>
          )}
          {catalog.isLoading ? <p className="text-sm text-muted">{t('Loading…')}</p>
            : shown.length === 0 ? <p className="rounded-xl bg-paper p-6 text-center text-sm text-muted">{t('Nothing to book right now. Please send us an enquiry.')}</p>
            : tpl === 'bus' ? <BusRoutes items={shown} base={base} lmap={lmap} />
            : tpl === 'car' ? <Fleet items={shown} base={base} lmap={lmap} />
            : <Cards items={shown} base={base} lmap={lmap} />}
        </Section>
      )}

      {/* About */}
      {mini.about && (
        <Section id="mini-about" kicker={t('About')} title={tc(mini.title)}>
          <p className="max-w-3xl text-base leading-relaxed whitespace-pre-line text-ink/80">{tc(mini.about)}</p>
        </Section>
      )}

      {/* Schedule */}
      {days.length > 0 && !hide.has('schedule') && (
        <Section id="mini-schedule" tint kicker={mini.kind === 'Event' ? t('Schedule') : t('Plan')} title={mini.kind === 'Event' ? t('What happens when') : t('How it goes')}>
          <div className="space-y-8" data-mini-schedule>
            {days.map((d, k) => (
              <div key={k}>
                {d.day && <p className="mb-3 inline-flex rounded-full px-3 py-1 text-sm font-bold text-white" style={{ background: 'var(--pc)' }}>{d.day}</p>}
                <ol className="relative space-y-4 border-s-2 ps-6" style={{ borderColor: 'color-mix(in srgb, var(--pc) 25%, white)' }}>
                  {d.rows.map((s, j) => (
                    <li key={j} className="relative">
                      <span className="absolute -start-[1.95rem] top-1 size-3.5 rounded-full ring-4 ring-white" style={{ background: 'var(--ac)' }} />
                      <p className="text-sm font-bold">{s.time && <span className="me-2 tabular-nums" style={{ color: 'var(--pc)' }}>{s.time}</span>}{tc(s.title)}</p>
                      {s.text && <p className="mt-0.5 text-sm text-muted">{tc(s.text)}</p>}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Gallery */}
      {(c.gallery?.length ?? 0) > 0 && !hide.has('gallery') && (
        <Section id="mini-gallery" kicker={t('Gallery')} title={t('Take a look')}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-mini-gallery>
            {c.gallery!.map((g, k) => <button key={k} type="button" onClick={() => setShot(g)} className={cx('group overflow-hidden rounded-xl bg-paper', k === 0 && 'sm:col-span-2 sm:row-span-2')}><img src={g} alt="" className="size-full min-h-32 object-cover transition duration-500 group-hover:scale-105" /></button>)}
          </div>
          {shot && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onClick={() => setShot(null)} role="dialog" aria-modal="true">
              <button type="button" className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white" aria-label={t('Close')}><X className="size-6" /></button>
              <img src={shot} alt="" className="max-h-[88vh] max-w-full rounded-xl" />
            </div>
          )}
        </Section>
      )}

      {/* Good to know + venue */}
      {((c.infos?.length ?? 0) > 0 || mini.venueName || mini.venueAddress) && !hide.has('info') && (
        <Section id="mini-info" tint kicker={t('Good to know')} title={mini.kind === 'Event' ? t('Plan your visit') : t('Before you go')}>
          <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
            <div className="space-y-3">
              {(c.infos ?? []).map((x, k) => (
                <div key={k} className="rounded-xl bg-paper p-4"><p className="font-bold">{tc(x.title)}</p><p className="mt-1 text-sm whitespace-pre-line text-muted">{tc(x.text)}</p></div>
              ))}
            </div>
            {(mini.venueName || mini.venueAddress) && !hide.has('venue') && (
              <div className="overflow-hidden rounded-2xl ring-1 ring-line" data-mini-venue>
                {mapSrc && <iframe title="map" src={mapSrc} className="h-64 w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />}
                <div className="bg-white p-4">
                  <p className="inline-flex items-center gap-1.5 font-bold"><MapPin className="size-4" style={{ color: 'var(--ac)' }} /> {mini.venueName}</p>
                  {mini.venueAddress && <p className="mt-1 text-sm text-muted">{mini.venueAddress}</p>}
                  {c.mapUrl && <a href={c.mapUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold" style={{ color: 'var(--pc)' }}>{t('Directions')} <ExternalLink className="size-3.5" /></a>}
                </div>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* FAQ */}
      {(c.faqs?.length ?? 0) > 0 && !hide.has('faq') && (
        <Section id="mini-faq" kicker={t('FAQ')} title={t('Questions people ask')}>
          <div className="max-w-3xl space-y-2" data-mini-faq>
            {c.faqs!.map((f, k) => (
              <details key={k} className="group rounded-xl bg-white p-4 shadow-sm ring-1 ring-line open:ring-2" style={{ ['--tw-ring-color' as string]: 'var(--pc)' }}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-bold">{tc(f.q)}<span className="text-xl transition group-open:rotate-45" style={{ color: 'var(--ac)' }}>+</span></summary>
                <p className="mt-2 text-sm whitespace-pre-line text-muted">{tc(f.a)}</p>
              </details>
            ))}
          </div>
        </Section>
      )}

      {/* Contact */}
      {!hide.has('contact') && (
        <section id="mini-contact" className="scroll-mt-20 px-4 py-14">
          <div className="mx-auto max-w-6xl overflow-hidden rounded-3xl p-8 text-white shadow-lg sm:p-12" style={{ background: 'linear-gradient(120deg, var(--pc), color-mix(in srgb, var(--pc) 55%, var(--ac)))' }}>
            <h2 className="text-2xl font-extrabold sm:text-3xl">{t('Questions? We are here to help.')}</h2>
            <p className="mt-2 max-w-xl opacity-90">{t('Call, message us on WhatsApp or send an enquiry and we will get back to you.')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to={`${base}/enquiry`} className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold" style={{ color: 'var(--pc)' }}><Mail className="size-4" /> {t('Send an enquiry')}</Link>
              {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-bold ring-1 ring-white/30"><MessageCircle className="size-4" /> WhatsApp</a>}
              {site.contactPhone && <a href={`tel:${site.contactPhone}`} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-bold ring-1 ring-white/30"><Phone className="size-4" /> {site.contactPhone}</a>}
              {c.websiteUrl && <a href={c.websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-bold ring-1 ring-white/30"><Globe className="size-4" /> {infoOnly && mini.kind === 'Event' ? t('Register now') : t('Our website')}</a>}
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

export function MiniFooter({ site, mini, base }: { site: PortalPublic; mini: MiniPublic; base: string }) {
  const { t } = useT()
  return (
    <footer className="text-white/80" style={{ background: 'color-mix(in srgb, var(--pc) 35%, #0f0a1a)' }}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-start justify-between gap-6 px-4 py-8 text-sm">
        <div>
          <p className="text-base font-bold text-white">{mini.title}</p>
          {mini.kind === 'Event' && mini.eventStart && <p className="mt-1 inline-flex items-center gap-1.5"><Clock className="size-3.5" /> {DAY(mini.eventStart)}{mini.eventEnd && mini.eventEnd.slice(0, 10) !== mini.eventStart.slice(0, 10) && ` – ${DAY(mini.eventEnd)}`}</p>}
        </div>
        <div className="space-y-1">
          {site.contactPhone && <p className="flex items-center gap-1.5"><Phone className="size-3.5" /> {site.contactPhone}</p>}
          {site.contactEmail && <p className="flex items-center gap-1.5"><Mail className="size-3.5" /> {site.contactEmail}</p>}
          {mini.listings.some((l) => (l.mode ?? 'site') === 'site') && <Link to={`${base}/booking`} className="flex items-center gap-1.5 hover:text-white"><Route className="size-3.5" /> {t('Find my booking')}</Link>}
        </div>
        <p className="self-end text-xs opacity-60">{t('Powered by Marketplace4Travel')}</p>
      </div>
    </footer>
  )
}

/** After the event: a thank-you page (the address is released later). */
export function MiniOver({ site, mini }: { site: PortalPublic; mini: MiniPublic }) {
  const { t, tc } = useT()
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center text-white" style={{ background: `linear-gradient(135deg, ${site.primaryColor}, ${site.accentColor})` }} data-mini-over>
      {site.logoUrl && <img src={site.logoUrl} alt="" className="size-16 rounded-2xl bg-white object-contain p-1" />}
      <p className="rounded-full bg-white/15 px-4 py-1 text-xs font-bold uppercase tracking-wider">{t('This event is over')}</p>
      <h1 className="max-w-2xl text-3xl font-extrabold sm:text-5xl">{tc(mini.title)}</h1>
      {mini.eventStart && <p className="opacity-90">{DAY(mini.eventStart)}{mini.eventEnd && mini.eventEnd.slice(0, 10) !== mini.eventStart.slice(0, 10) && ` – ${DAY(mini.eventEnd)}`}{mini.venueName && ` · ${mini.venueName}`}</p>}
      <p className="max-w-md text-lg opacity-90">{t('Thank you to everyone who joined us.')}</p>
      {(site.contactPhone || site.contactEmail) && <p className="text-sm opacity-80">{[site.contactPhone, site.contactEmail].filter(Boolean).join(' · ')}</p>}
    </div>
  )
}

/** On the product page of a listing that books on the seller's own website or by enquiry. */
export function MiniBookAlt({ listing, base, itemId }: { listing: MiniListing; base: string; itemId: number }) {
  const { t } = useT()
  return (
    <div className="space-y-3 rounded-xl border border-line bg-white p-5 shadow-sm" id="book-box" data-mini-book-alt={listing.mode}>
      {listing.mode === 'redirect' && listing.url ? (
        <>
          <p className="font-bold">{t('Book on our website')}</p>
          <p className="text-sm text-muted">{t('This one is booked on our own booking page. You will leave this site.')}</p>
          <a href={listing.url} target="_blank" rel="noopener noreferrer" className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm font-bold text-white" style={{ background: 'var(--ac)' }}>{t('Continue to book')} <ExternalLink className="size-4" /></a>
        </>
      ) : (
        <>
          <p className="font-bold">{t('Send an enquiry')}</p>
          <p className="text-sm text-muted">{t('Tell us your dates and group; we will confirm availability and the price.')}</p>
          <Link to={`${base}/enquiry?item=${itemId}`} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm font-bold text-white" style={{ background: 'var(--ac)' }}>{t('Enquire')} <MessageCircle className="size-4" /></Link>
        </>
      )}
    </div>
  )
}

/**
 * Transfer search on a car / transfer mini-site (2 Dec 2026, City Guide UAE: "need to show transfer location search"): pickup → drop
 * (our place list: airports, areas, hotels), date / time, passengers and bags. Shows the distance (and any border / long-trip note from
 * the transfer limits) and the seller's car classes that fit the group, each booked the way the seller chose: on this site, on its own
 * website, or as an enquiry with the trip filled in.
 */
function TransferSearchBox({ items, base, lmap }: { items: ChannelItem[]; base: string; lmap: Map<number, MiniListing> }) {
  const { t, tc } = useT()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [when, setWhen] = useState('')
  const [pax, setPax] = useState(2)
  const [bags, setBags] = useState(2)
  const [round, setRound] = useState(false)
  const [back, setBack] = useState('')
  const [trip, setTrip] = useState<{ from: string; to: string; when: string; pax: number; bags: number; round: boolean; back: string } | null>(null)
  const check = useQuery({
    queryKey: ['mini-transfer', trip?.from, trip?.to],
    queryFn: async () => {
      const r = await fetch('/api/transfer-limits/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: trip!.from, to: trip!.to }) })
      return r.ok ? (await r.json()) as {
        distance?: { km: number; minutes: number; source: string; fromLat?: number | null; fromLng?: number | null; toLat?: number | null; toLng?: number | null } | null
        limit: { level: string; reasons: string[]; km?: number | null }
      } : null
    },
    enabled: !!trip, staleTime: 60_000, retry: false,
  })
  const seats = (i: ChannelItem) => Number(i.attributes?.seats) || Math.max(0, ...(i.rateCard?.vehicles ?? []).map((v) => v.seats)) || 4
  const bagRoom = (i: ChannelItem) => Number(i.attributes?.bags) || Math.max(0, ...(i.rateCard?.vehicles ?? []).map((v) => v.bags)) || seats(i)
  const fit = trip ? items.filter((i) => seats(i) >= trip.pax && bagRoom(i) >= trip.bags).sort((a, b) => seats(a) - seats(b)) : []
  const label = (s: string) => s.replace(/\s*@-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, '')
  const enquiry = (i?: ChannelItem) => {
    if (!trip) return `${base}/enquiry`
    const msg = `Transfer${trip.round ? ' (round trip)' : ''}: ${label(trip.from)} → ${label(trip.to)}${trip.when ? `, ${trip.when.replace('T', ' ')}` : ''}${trip.round && trip.back ? `; return ${trip.back.replace('T', ' ')}` : ''}, ${trip.pax} passenger(s), ${trip.bags} bag(s)${i ? `. Car: ${i.title}` : ''}`
    const q = new URLSearchParams({ dest: label(trip.to), pax: String(trip.pax), msg, ...(trip.when ? { date: trip.when.slice(0, 10) } : {}), ...(i ? { item: String(i.id) } : {}) })
    return `${base}/enquiry?${q}`
  }
  const lim = check.data?.limit
  const dist = check.data?.distance
  const hrs = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)
  return (
    <div className="mt-8 rounded-2xl bg-white p-5 text-ink shadow-2xl ring-1 ring-black/5 sm:p-6" id="mini-search" data-mini-transfer-search>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-lg font-extrabold">{t('Where are you going?')}</p>
        <div className="inline-flex rounded-full bg-paper p-1 ring-1 ring-line" role="group" data-mini-trip-type>
          {([false, true] as const).map((r) => (
            <button key={String(r)} type="button" onClick={() => setRound(r)} aria-pressed={round === r} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', round === r ? 'text-white shadow-sm' : 'text-muted')} style={round === r ? { background: 'var(--pc)' } : undefined} data-trip={r ? 'round' : 'oneway'}>{r ? t('Round trip') : t('One way')}</button>
          ))}
        </div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (from.trim() && to.trim()) setTrip({ from: from.trim(), to: to.trim(), when, pax, bags, round, back }) }} className={cx('mt-4 grid grid-cols-2 gap-3 md:items-end', round ? 'md:grid-cols-[1fr_1fr_11rem_11rem_5rem_5rem_auto]' : 'md:grid-cols-[1fr_1fr_12rem_6rem_6rem_auto]')}>
        <PlaceInput className="col-span-2 md:col-span-1" mode="point" label={t('Pickup')} required value={from} onChange={setFrom} placeholder={t('Airport, hotel or area')} />
        <PlaceInput className="col-span-2 md:col-span-1" mode="point" label={t('Drop')} required value={to} onChange={setTo} placeholder={t('Where to')} />
        <label className="col-span-2 text-sm md:col-span-1"><span className="label">{round ? t('Going') : t('Date & time')}</span><input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        {round && <label className="col-span-2 text-sm md:col-span-1"><span className="label">{t('Return')}</span><input type="datetime-local" className="input" value={back} min={when || undefined} onChange={(e) => setBack(e.target.value)} data-mini-return /></label>}
        <label className="text-sm"><span className="label">{t('Passengers')}</span><input type="number" min={1} max={60} className="input" value={pax} onChange={(e) => setPax(Math.max(1, Number(e.target.value) || 1))} /></label>
        <label className="text-sm"><span className="label">{t('Bags')}</span><input type="number" min={0} max={60} className="input" value={bags} onChange={(e) => setBags(Math.max(0, Number(e.target.value) || 0))} /></label>
        <button type="submit" className="col-span-2 inline-flex h-11 items-center md:col-span-1 justify-center gap-2 rounded-full px-6 text-sm font-bold text-white shadow-sm hover:brightness-110" style={{ background: 'var(--ac)' }} data-mini-transfer-go><Search className="size-4" /> {t('Search')}</button>
      </form>
      {trip && (
        <div className="mt-5 border-t border-line pt-4" data-mini-transfer-result>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5 font-bold"><Route className="size-4" style={{ color: 'var(--pc)' }} /> {label(trip.from)} → {label(trip.to)}</span>
            {trip.round && <span className="rounded-full bg-paper px-2 py-0.5 text-xs font-semibold">⇄ {t('Round trip')}</span>}
            {dist?.km ? <span className="text-muted">{t('about {km} km', { km: Math.round(dist.km) })}{dist.minutes ? ` · ${hrs(dist.minutes)} ${t('by road')}` : ''}{trip.round ? ` · ${t('each way')}` : ''}</span> : lim?.km ? <span className="text-muted">{t('about {km} km', { km: Math.round(lim.km) })}</span> : null}
            {trip.when && <span className="text-muted">{trip.when.replace('T', ' · ')}{trip.round && trip.back ? ` → ${trip.back.replace('T', ' · ')}` : ''}</span>}
            <span className="text-muted">{t('{n} passengers', { n: trip.pax })} · {t('{n} bags', { n: trip.bags })}</span>
          </p>
          {check.isFetched && <div className="mt-3 overflow-hidden rounded-xl ring-1 ring-line" data-mini-route-map><RouteMap from={label(trip.from)} to={label(trip.to)} points={dist ?? null} className="h-56 w-full sm:h-64" /></div>}
          {lim && lim.level !== 'ok' && lim.reasons.length > 0 && (
            <p className={cx('mt-2 rounded-lg px-3 py-2 text-sm', lim.level === 'block' ? 'bg-red-50 text-red-900' : 'bg-amber-50 text-amber-900')} data-mini-transfer-limit={lim.level}>{lim.reasons[0]}</p>
          )}
          {lim?.level === 'block' ? null : fit.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t('No single car fits this group.')} <Link to={enquiry()} className="font-semibold underline">{t('Send us an enquiry')}</Link></p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fit.map((i) => {
                const l = lmap.get(i.id)
                return (
                  <div key={i.id} className="flex items-center gap-3 rounded-xl border border-line p-3" data-mini-transfer-car>
                    {i.images[0] ? <img src={i.images[0]} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover" /> : <Car className="size-10 shrink-0 text-muted" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{tc(i.title)}</p>
                      <p className="text-xs text-muted">{t('{n} seats', { n: seats(i) })} · 🧳 {bagRoom(i)}</p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {l?.mode === 'redirect' && l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold text-white" style={{ background: 'var(--ac)' }}>{t('Book on our website')} <ExternalLink className="size-3" /></a>
                          : l?.mode !== 'enquiry' ? <Link to={`${base}/item/${i.id}`} className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold text-white" style={{ background: 'var(--ac)' }}>{t('View & book')} <ArrowRight className="size-3" /></Link> : null}
                        <Link to={enquiry(i)} className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-xs font-semibold">{t('Enquire')}</Link>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
