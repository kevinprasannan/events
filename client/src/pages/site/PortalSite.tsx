import { PhoneInput } from '../../components/PhoneInput'
import { SiteChat } from '../../components/SiteChat'
import { SiteApp } from '../../components/SiteApp'
import { AdBanner } from '../../components/Ads'
import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CheckCircle2, Globe, LogIn, LogOut, Mail, MapPin, Phone, Search, Ticket, Trash2, Plus, Zap } from 'lucide-react'
import { ApiError } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP, categoryIcon } from '../../lib/categories'
import { date, money, bookableRange } from '../../lib/format'
import type { ChannelItem, ChannelOrder, Checkout, InventoryCategory, PortalPublic, Traveller } from '../../lib/types'
import { Badge, Button, Empty, ErrorNote, Input, Modal, Notice, Spinner, Textarea, cx } from '../../components/ui'
import { LookWarningBanner, reportLookWarning } from '../../components/LookWarning'
import { STATUS_LABEL, STATUS_TONE } from '../portal/MyPortal'
import { SiteTicketList, SiteTicketPurchase } from './SiteTickets'
import { SiteFlights, SiteSearch } from './SiteFlights'
import { VisaPage, VisaPicker, type VisaPick } from '../../components/Visa'
import { TourBooker, TourView, isTour, tourPeople, type TourPick, type TourSlotLeft } from '../../components/TourView'
import { BusFacts, BusSeatPicker, type BusPick, type BusTaken } from '../../components/Bus'
import { CruiseBooker, CruisePage, cruiseGuests, type CruiseLeft, type CruisePick } from '../../components/Cruise'
import { EventBooker, EventPage, TicketList, focusSeatPicker, pickCount, type EventPick, type EventTaken, type EventTicket } from '../../components/Event'
import { TripMap, transferPlan } from '../../components/TripMap'
import { RateCardPicker, TransferTripForm, isTransferGroup, selectionFromParam, vehiclesFor, withTrip, type RateSelection } from '../../components/RateCard'
import { PackageView } from '../../components/PackageView'
import { TripShowcase, isTripCategory, useSiteModel, useSiteTripTemplate, type TripSection } from '../../components/TripTemplate'
import { CheckCircle2 as TtCheck, Clock as TtClock, Compass as TtCompass, Globe2 as TtGlobe, MapPin as TtPin, Route as TtRoute, ShieldCheck as TtShield, Sparkles as TtSparkles, Users as TtUsers } from 'lucide-react'
import { openGateway } from '../../components/Checkout'
import { SitePlanner } from '../planner/PlannerPages'
import { I18nExtra, LangSwitch, useListingTexts, useT } from '../../lib/i18n'
import { MiniBookAlt, MiniFooter, MiniHeader, MiniHome, MiniOver, type MiniPublic } from './MiniSite'

// ---------------- Site context: slug, base path, branding, sub-agent session ----------------

interface Customer { id: number; name: string; company?: string | null; email: string; phone: string; creditLimit: number; creditUsed: number; balanceMode?: string; balance?: number; balanceCurrency?: string }
interface SiteCtx {
  slug: string
  base: string
  site: PortalPublic
  token: string | null
  customer: Customer | null
  signIn: (token: string, c: Customer) => void
  signOut: () => void
  req: <T>(method: string, url: string, body?: unknown) => Promise<T>
}
const Ctx = createContext<SiteCtx | null>(null)
const useSite = () => useContext(Ctx)!

/** Requests for the portal site. Uses its own sub-agent token (never the Marketplace4Travel agent token). */
function makeReq(slug: string, token: string | null) {
  return async <T,>(method: string, url: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    try { const pv = sessionStorage.getItem(`m4t.mini.preview.${slug}`); if (pv) headers['X-M4T-Preview'] = pv } catch { /* ignore */ }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let res: Response
    try { res = await fetch(`/api/sites/${slug}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) }
    catch { throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.') }
    reportLookWarning(res)
    const text = await res.text()
    let data: unknown
    try { data = text ? JSON.parse(text) : undefined } catch { data = text }
    if (!res.ok) throw new ApiError(res.status, (data as { message?: string })?.message ?? (res.status === 429 ? 'Too many attempts. Please wait a minute.' : `Request failed (${res.status})`))
    return data as T
  }
}

/** Route entry for /e/:slug/* : a mini-site (event or product website, 2 Dec 2026). */
export function MiniSiteBySlug() {
  const { slug } = useParams()
  return <PortalSite slug={slug!.toLowerCase()} base={`/e/${slug}`} />
}

/** A mini-site draft opens with ?preview=KEY (the owner's link); kept for this visit. */
function rememberPreview(slug: string) {
  try { const k = new URLSearchParams(window.location.search).get('preview'); if (k) sessionStorage.setItem(`m4t.mini.preview.${slug}`, k) } catch { /* ignore */ }
}

/** Route entry for /p/:slug/* */
export function PortalSiteBySlug() {
  const { slug } = useParams()
  return <PortalSite slug={slug!.toLowerCase()} base={`/p/${slug}`} />
}

export default function PortalSite({ slug, base }: { slug: string; base: string }) {
  const { t } = useT()
  useState(() => rememberPreview(slug))
  const storeKey = `m4t.site.${slug}`
  const [token, setToken] = useState<string | null>(() => { try { return localStorage.getItem(storeKey) } catch { return null } })
  const req = useMemo(() => makeReq(slug, token), [slug, token])
  const qc = useQueryClient()
  const site = useQuery({ queryKey: ['site', slug], queryFn: () => makeReq(slug, null)<PortalPublic>('GET', '') })
  // Design model of this agency website (27 Nov 2026): the agency's choice on Appearance, else the admin default.
  const look = useSiteModel(slug)
  const me = useQuery({ queryKey: ['site', slug, 'me', token], queryFn: () => req<Customer>('GET', '/auth/me'), enabled: !!token, retry: false })
  useEffect(() => { if (me.error) { setToken(null); try { localStorage.removeItem(storeKey) } catch { /* ignore */ } } }, [me.error, storeKey])
  useEffect(() => { if (site.data) document.title = site.data.brandName }, [site.data])

  if (site.isLoading) return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>
  if (!site.data) return <Unavailable title={t('Website not found')} />
  const mini = (site.data as PortalPublic & { mini?: MiniPublic | null }).mini ?? null
  if (mini && !site.data.available && mini.state === 'over') return <MiniOver site={site.data} mini={mini} />
  if (!site.data.available) return <Unavailable title={t('{name} is not available right now', { name: site.data.brandName })} />

  const ctx: SiteCtx = {
    slug, base, site: site.data, token, customer: me.data ?? null, req,
    signIn: (tk) => { try { localStorage.setItem(storeKey, tk) } catch { /* ignore */ } setToken(tk); void qc.invalidateQueries({ queryKey: ['site', slug] }) },
    signOut: () => { try { localStorage.removeItem(storeKey) } catch { /* ignore */ } setToken(null); void qc.invalidateQueries({ queryKey: ['site', slug] }) },
  }
  const s = site.data
  const box = (el: ReactNode) => (mini ? <div className="mx-auto w-full max-w-6xl px-4 py-8">{el}</div> : el)
  const style = { '--pc': s.primaryColor, '--ac': s.accentColor } as CSSProperties
  return (
    <Ctx.Provider value={ctx}>
      <div style={style} className="m4t-site flex min-h-screen flex-col bg-[#f7f7f5] text-ink" data-look={look}>
        {mini ? <MiniHeader site={s} mini={mini} base={base} /> : <Header />}
        <main className={mini ? 'w-full flex-1' : 'mx-auto w-full max-w-6xl flex-1 px-4 py-8'} data-mini={mini ? mini.kind : undefined}>
          <LookWarningBanner />
          <Routes>
            <Route index element={mini ? <MiniHome site={s} mini={mini} base={base} req={req} slug={slug} /> : <Home />} />
            <Route path="item/:id" element={box(<ItemPage />)} />
            <Route path="login" element={box(<LoginPage />)} />
            <Route path="register" element={box(<RegisterPage />)} />
            <Route path="bookings" element={box(<MyBookings />)} />
            <Route path="booking" element={box(<FindBooking />)} />
            <Route path="enquiry" element={box(<EnquiryPage />)} />
            <Route path="planner/*" element={box(<SitePlanner slug={slug} base={base} />)} />
            <Route path="booking/:reference" element={box(<BookingPage />)} />
            <Route path="search" element={box(<SiteSearch slug={slug} base={base} req={req} token={token} loggedIn={!!me.data} pricesHidden={!me.data && !site.data.b2CEnabled} />)} />
            <Route path="flights" element={box(<SiteFlights slug={slug} base={base} req={req} token={token} loggedIn={!!me.data} pricesHidden={!me.data && !site.data.b2CEnabled} />)} />
            <Route path="tickets" element={box(<SiteTicketList slug={slug} base={base} req={req} site={site.data} />)} />
            <Route path="tickets/:reference" element={box(<SiteTicketPurchase slug={slug} req={req} />)} />
            <Route path="*" element={box(<Empty title={t('Page not found')} />)} />
          </Routes>
        </main>
        {mini ? <MiniFooter site={s} mini={mini} base={base} /> : <Footer />}
        <SiteApp slug={slug} brand={s.brandName} color={s.primaryColor} icon={s.appIcon} root={base === ''} enabled={!!s.app} />
        <SiteChat slug={slug} base={base} brand={s.brandName} color={s.primaryColor} />
      </div>
    </Ctx.Provider>
  )
}

function Unavailable({ title }: { title: string }) {
  const { t } = useT()
  return <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-paper p-6 text-center"><Globe className="size-10 text-muted" /><h1 className="text-xl font-bold">{title}</h1><p className="text-sm text-muted">{t('Please check the address or try again later.')}</p></div>
}

const brandBtn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'

function Header() {
  const { site, base, customer, signOut, slug, req } = useSite()
  const flightsOn = useQuery({ queryKey: ['flight-options'], queryFn: async () => (await fetch('/api/flights/options')).json() as Promise<{ enabled: boolean; portalSearch: boolean }>, staleTime: 300_000 })
  const tickets = useQuery({ queryKey: ['site', slug, 'tickets-on'], queryFn: () => req<unknown[]>('GET', '/tickets'), retry: false })
  const { t, tc } = useT()
  return (
    <header className="text-white" style={{ background: 'var(--pc)' }}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link to={base || '/'} className="flex items-center gap-2.5">
          {site.logoUrl ? <img src={site.logoUrl} alt="" className="h-9 w-9 rounded bg-white object-contain p-0.5" /> : <Globe className="size-8" />}
          <span><span className="block text-lg leading-tight font-bold">{site.brandName}</span>{site.tagline && <span className="block text-xs opacity-80">{tc(site.tagline)}</span>}</span>
        </Link>
        <nav className="flex flex-wrap items-center gap-4 text-sm font-semibold">
          {flightsOn.data?.enabled && flightsOn.data.portalSearch && <Link to={`${base}/search`} className="hover:underline">{t('Search')}</Link>}
          {tickets.isSuccess && <Link to={`${base}/tickets`} className="hover:underline">{t('Movie & event tickets')}</Link>}
          <Link to={`${base}/planner`} className="hover:underline">{t('Plan a trip')}</Link>
          <Link to={`${base}/enquiry`} className="hover:underline">{t('Enquire')}</Link>
          {customer ? (
            <>
              <Link to={`${base}/bookings`} className="hover:underline">{t('My bookings')}</Link>
              <span className="hidden text-xs font-normal opacity-90 sm:inline">{customer.name}{customer.balanceMode === 'Prepaid' ? ` · ${t('balance {amount}', { amount: money(customer.balance ?? 0, customer.balanceCurrency) })}` : customer.creditLimit > 0 && ` · ${t('credit {amount}', { amount: money(customer.creditLimit - customer.creditUsed) })}`}</span>
              <button onClick={signOut} className="inline-flex items-center gap-1 hover:underline"><LogOut className="size-4" /> {t('Log out')}</button>
            </>
          ) : (
            <>
              {site.b2CEnabled && <Link to={`${base}/booking`} className="hover:underline">{t('Find my booking')}</Link>}
              {site.b2BEnabled && <Link to={`${base}/login`} className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 hover:bg-white/25"><LogIn className="size-4" /> {t('Agent login')}</Link>}
            </>
          )}
          <LangSwitch onDark />
        </nav>
      </div>
    </header>
  )
}

function Footer() {
  const { site } = useSite()
  const { t, tc } = useT()
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted">
        <div>
          <p className="font-semibold text-ink">{site.brandName}</p>
          {site.about && <p className="mt-1 max-w-md text-xs">{tc(site.about)}</p>}
        </div>
        <div className="space-y-1 text-xs">
          {site.contactPhone && <p className="flex items-center gap-1.5"><Phone className="size-3.5" /> {site.contactPhone}</p>}
          {site.contactEmail && <p className="flex items-center gap-1.5"><Mail className="size-3.5" /> {site.contactEmail}</p>}
          <p className="opacity-70">{t('Powered by Marketplace4Travel')}</p>
        </div>
      </div>
    </footer>
  )
}

// ---------------- Pages ----------------

function Home() {
  const { slug, req, base, site, customer, token } = useSite()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<InventoryCategory | ''>('')
  const items = useQuery({ queryKey: ['site', slug, 'catalog', token], queryFn: () => req<ChannelItem[]>('GET', '/catalog') })
  const list = (items.data ?? []).filter((i) => (!cat || i.category === cat) && (!q || `${i.title} ${i.origin} ${i.destination}`.toLowerCase().includes(q.toLowerCase())))
  const cats = CATEGORIES.filter((c) => items.data?.some((i) => i.category === c.key))
  const pricesHidden = !customer && !site.b2CEnabled
  const { t, tc } = useT()
  return (
    <>
      <section className="mb-6 rounded-2xl p-6 text-white sm:p-10" style={{ background: 'linear-gradient(135deg, var(--pc), color-mix(in srgb, var(--pc) 60%, black))' }}>
        <h1 className="text-2xl font-bold sm:text-3xl">{site.tagline ? tc(site.tagline) : t('Book with {name}', { name: site.brandName })}</h1>
        <p className="mt-1 text-sm opacity-90">{customer ? t('Welcome back, {name}. Your agent prices are shown.', { name: customer.name }) : pricesHidden ? t('Log in with your agent account to see prices and book.') : t('Flights, stays, holidays and more, confirmed by our team.')}</p>
        <div className="relative mt-5 max-w-xl">
          <Search className="absolute top-3 left-3 size-5 text-muted" />
          <input type="search" enterKeyHint="search" className="w-full rounded-xl border-0 bg-white py-3 pr-3 pl-10 text-ink shadow outline-none focus:ring-2 focus:ring-white/60" placeholder={t('Search destination, city or product')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </section>
      <AdBanner placement="Website" slug={slug} className="mb-6" />
      {cats.length > 1 && (
        <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
          <button onClick={() => setCat('')} className={cx('rounded-full border px-3 py-1.5 text-sm font-semibold whitespace-nowrap', !cat ? 'border-transparent text-white' : 'border-line bg-white')} style={!cat ? { background: 'var(--pc)' } : undefined}>{t('All')}</button>
          {cats.map((c) => <button key={c.key} onClick={() => setCat(c.key)} className={cx('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold whitespace-nowrap', cat === c.key ? 'border-transparent text-white' : 'border-line bg-white')} style={cat === c.key ? { background: 'var(--pc)' } : undefined}><c.icon className="size-4" /> {tc(c.label)}</button>)}
        </div>
      )}
      <ErrorNote error={items.error} />
      {items.isLoading ? <Spinner /> : !list.length ? <Empty title={t('Nothing found')}>{t('Try another search.')}</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((i) => {
            const Icon = categoryIcon(i.category)
            return (
              <Link key={i.id} to={`${base}/item/${i.id}`} className="group flex flex-col overflow-hidden rounded-xl border border-line bg-white transition-shadow hover:shadow-lg">
                {i.images[0] ? <img src={i.images[0]} alt="" className="h-36 w-full object-cover" loading="lazy" /> :
                  <div className="flex h-24 items-center justify-center text-white" style={{ background: 'var(--pc)' }}><Icon className="size-9 opacity-80" /></div>}
                <div className="flex flex-1 flex-col p-4">
                  <span className="flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--ac)' }}><Icon className="size-3.5" /> {tc(CATEGORY_MAP[i.category]?.label)}</span>
                  <h3 className="mt-1 line-clamp-2 font-semibold">{tc(i.title)}</h3>
                  <div className="mt-1 space-y-0.5 text-xs text-muted">
                    {(i.origin || i.destination) && <p className="flex items-center gap-1"><MapPin className="size-3.5" /> {[i.origin, i.destination].filter(Boolean).join(' → ')}</p>}
                    {i.startDate && <p className="flex items-center gap-1"><CalendarDays className="size-3.5" /> {i.useRateCalendar ? t('Many dates') : date(i.startDate)}</p>}
                  </div>
                  <div className="mt-auto flex items-end justify-between pt-3">
                    {pricesHidden ? <span className="text-sm text-muted">{t('Log in for price')}</span> :
                      <span><span className="text-[11px] text-muted">{i.useRateCalendar || i.rateCard ? t('From per {unit}', { unit: tc(i.unit) }) : t('per {unit}', { unit: tc(i.unit) })}</span><br /><b className="text-lg" style={{ color: 'var(--pc)' }}>{money(i.price, i.currency)}</b></span>}
                    <span className={brandBtn} style={{ background: 'var(--ac)' }}>{t('View')}</span>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </>
  )
}

interface Rate { date: string; price: number; available: number }

function ItemPage() {
  const { id } = useParams()
  const { slug, req, base, site, customer, token } = useSite()
  const nav = useNavigate()
  const siteTpl = useSiteTripTemplate(slug)
  const [sp] = useSearchParams()
  const item = useQuery({ queryKey: ['site', slug, 'item', id, token], queryFn: () => req<ChannelItem>('GET', `/catalog/${id}`) })
  const canBook = !!customer || site.b2CEnabled
  const rates = useQuery({ queryKey: ['site', slug, 'rates', id, token], queryFn: () => req<Rate[]>('GET', `/catalog/${id}/rates`), enabled: !!item.data?.useRateCalendar && canBook })
  const [qty, setQty] = useState(() => Math.max(1, Number(sp.get('qty')) || 1))
  const [day, setDay] = useState(sp.get('date') ?? '')
  const [nights, setNights] = useState(() => Math.max(1, Number(sp.get('nights')) || 1))
  const [travellers, setTravellers] = useState<Traveller[]>([{ name: '' }])
  const [lead, setLead] = useState({ name: '', email: '', phone: '', notes: '' })
  const [pay, setPay] = useState<{ order: ChannelOrder } | null>(null)
  const [picked, setRate] = useState<RateSelection | null>(null)
  const [addons, setAddons] = useState<string[]>([])
  const i = item.data
  const { t, tc } = useT()
  // The listing's own texts in the visitor's language; "Show original" puts the seller's words back.
  const lt = useListingTexts(Number(id) || null)
  const [orig, setOrig] = useState(false)
  const hasLt = !!lt && Object.keys(lt).length > 0
  const tx = (s?: string | null) => (!s ? s ?? '' : orig ? s : lt?.[s] ?? tc(s))
  const ltDict = orig ? undefined : lt
  const origToggle = hasLt ? <button type="button" onClick={() => setOrig((o) => !o)} className="text-xs font-semibold underline" style={{ color: 'var(--pc)' }} data-show-original>{orig ? t('Show translation') : t('Show original')}</button> : null
  // From a transfer search: the chosen route and journey arrive in the link.
  const cardRate = picked ?? (i?.rateCard ? (() => { const s = selectionFromParam(sp.get('transfer')); return s ? withTrip(i.rateCard, s) : null })() : null)
  const [pick, setPick] = useState<BusPick>({ seats: [], boardingId: null, droppingId: null })
  const isBus = !!i?.bus
  const tourInfo = isTour(i?.package) ? i!.package! : null
  const [tour, setTour] = useState<TourPick>({ slotId: null, tickets: {} })
  const tourPax = tourInfo?.tickets?.length ? tourPeople(tour) : qty
  const visaInfo = i?.visa ?? null
  const [visa, setVisa] = useState<VisaPick>({ adults: 1, children: 0, express: false })
  // Cruise: sail date + cabins (category, adults, children); one traveller per guest.
  const cruiseInfo = i?.cruise ?? null
  const cruiseLeft = useQuery({ queryKey: ['site', slug, 'cruise-left', id, token], queryFn: () => req<CruiseLeft[]>('GET', `/catalog/${id}/cruise-cabins`), enabled: !!cruiseInfo && canBook })
  const [cruiseSel, setCruise] = useState<CruisePick | null>(null)
  const cruise: CruisePick = cruiseSel ?? (() => {
    const s = cruiseInfo?.sailings.find((x) => x.id === sp.get('sailing')) ?? cruiseInfo?.sailings.find((x) => x.date.slice(0, 10) === sp.get('date')) ?? cruiseInfo?.sailings[0]
    const best = s ? [...s.fares].filter((f) => f.cabins > 0).sort((a, b) => (a.perPerson ?? 0) - (b.perPerson ?? 0))[0] : undefined
    return s && best ? { sailingId: s.id, rooms: [{ cabinId: best.cabinId, adults: Math.max(1, Math.min(Number(sp.get('guests')) || 2, cruiseInfo!.cabins.find((x) => x.id === best.cabinId)?.maxGuests ?? 4)), children: 0 }] } : { sailingId: null, rooms: [] }
  })()
  const cruiseSailing = cruiseInfo?.sailings.find((s) => s.id === cruise.sailingId) ?? null
  const eventInfo = i?.event ?? null
  const [evSel, setEvPick] = useState<EventPick | null>(null)
  const evPick: EventPick = evSel ?? { showId: eventInfo?.shows.find((s) => s.id === sp.get('show'))?.id ?? eventInfo?.shows.find((s) => s.start.slice(0, 10) === sp.get('date'))?.id ?? eventInfo?.shows[0]?.id ?? null, seats: [], standing: {} }
  const eventShow = eventInfo?.shows.find((s) => s.id === evPick.showId) ?? null
  const evCount = pickCount(evPick)
  const rate: RateSelection | null = eventInfo ? (evCount ? { optionId: 'event', guided: false, extras: [], event: evPick } : null) : cruiseInfo ? (cruise.rooms.length ? { optionId: 'cruise', guided: false, extras: [], cruise } : null) : visaInfo ? { optionId: 'visa', guided: false, extras: [], visa } : tourInfo ? { optionId: 'tour', guided: false, extras: addons, tour } : isBus ? (pick.seats.length ? { optionId: 'bus', guided: false, extras: [], bus: pick } : null)
    : i?.rateCard ? cardRate : addons.length ? { optionId: 'package', guided: false, extras: addons } : null
  const perNight = !!i?.isPerNight && !i?.rateCard
  const tOption = i?.rateCard?.options.find((o) => o.id === cardRate?.optionId)
  const trip = isTransferGroup(tOption?.group) ? cardRate?.trip ?? null : null
  const seats = Number(i?.attributes?.seats) || null
  const bags = Number(i?.attributes?.bags) || null
  const qtyUsed = eventInfo ? evCount : cruiseInfo ? cruise.rooms.length : visaInfo ? visa.adults + visa.children : tourInfo ? tourPax : isBus ? pick.seats.length : trip && tOption?.shared ? 1 : qty
  const travelDate = eventShow ? eventShow.start.slice(0, 10) : cruiseSailing ? cruiseSailing.date.slice(0, 10) : trip ? trip.pickupAt.slice(0, 10) : i?.useRateCalendar ? day || undefined : (i?.rateCard || isBus || tourInfo) && day ? day : isBus ? i?.startDate?.slice(0, 10) : undefined
  const quote = useQuery({
    queryKey: ['site', slug, 'quote', id, qtyUsed, travelDate, nights, token, rate],
    queryFn: () => req<{ unitPrice: number; total: number; nights: number; currency: string; details?: string | null }>('POST', '/quote', { inventoryId: Number(id), quantity: qtyUsed, travelDate, nights: perNight ? nights : undefined, rate }),
    enabled: !!i && canBook && (!eventInfo || (!!eventShow && evCount > 0)) && (!cruiseInfo || (!!cruiseSailing && cruise.rooms.length > 0)) && (!i.useRateCalendar || !!day) && (!i.rateCard || !!rate) && (!isBus || pick.seats.length > 0) && (!tourInfo || (tourPax > 0 && (!tourInfo.slots?.length || !!tour.slotId))),
  })
  const order = useMutation({
    mutationFn: () => req<ChannelOrder>('POST', '/orders', {
      inventoryId: Number(id), quantity: qtyUsed, travelDate, nights: perNight ? nights : undefined, rate,
      travellers: travellers.filter((t) => t.name.trim()), customerName: lead.name || travellers[0]?.name, customerEmail: lead.email || customer?.email,
      customerPhone: lead.phone || customer?.phone, notes: lead.notes,
    }),
    onSuccess: (o) => {
      if (o.payment === 'Online' && !o.paid) setPay({ order: o })
      else nav(`${base}/booking/${o.reference}${o.customerEmail ? `?email=${encodeURIComponent(o.customerEmail)}` : ''}`)
    },
  })
  const paxNeeded = cruiseInfo ? cruiseGuests(cruise) : eventInfo ? 1 : qtyUsed
  useEffect(() => { setTravellers((t) => Array.from({ length: Math.max(1, paxNeeded) }, (_, k) => t[k] ?? { name: '' })) }, [paxNeeded])

  if (item.isLoading) return <Spinner />
  if (!i) return <ErrorNote error={item.error} />
  const attrs = Object.entries(i.attributes ?? {}).filter(([, v]) => v)
  const submit = (e: FormEvent) => { e.preventDefault(); order.mutate() }
  const miniRow = ((site as PortalPublic & { mini?: MiniPublic | null }).mini?.listings ?? []).find((l) => l.id === Number(id))
  const siteBookBox = (
        <form id="book-box" onSubmit={submit} className="space-y-3 rounded-xl border border-line bg-white p-5 shadow-sm">
          {!canBook ? (
            <div className="space-y-3 text-center">
              <p className="text-sm text-muted">{t('Log in with your agent account to see the price and book.')}</p>
              <Link to={`${base}/login`} className={cx(brandBtn, 'w-full')} style={{ background: 'var(--ac)' }}>{t('Agent login')}</Link>
            </div>
          ) : <>
            <p className="text-xs text-muted">{i.useRateCalendar || i.rateCard ? t('From per {unit}', { unit: tx(i.unit) }) : t('Price per {unit}', { unit: tx(i.unit) })}{!i.rateCard && i.isPerNight ? (i.category === 'Car' ? ` / ${t('day')}` : ` / ${t('night')}`) : ''}</p>
            {i.rateCard && <div><p className="label">{t('Choose a service')}</p><RateCardPicker card={i.rateCard} currency={i.currency} value={cardRate} onChange={setRate} /><TripMap plan={transferPlan(i.rateCard)} title={t('Transfer routes on the map')} className="mt-3" /></div>}
            {visaInfo && <VisaPicker v={visaInfo} value={visa} currency={i.currency} onChange={setVisa} />}
            {eventInfo && <EventBooker ev={eventInfo} currency={i.currency} value={evPick} onChange={setEvPick} loadTaken={(s) => req<EventTaken>('GET', `/catalog/${id}/event-seats?show=${s}`)} />}
            {cruiseInfo && <CruiseBooker c={cruiseInfo} currency={i.currency} left={cruiseLeft.data} value={cruise} onChange={setCruise} />}
            {tourInfo && <>
              {!i.useRateCalendar && <Input label={t('Date')} type="date" value={day} min={bookableRange(i.startDate, i.endDate).min} max={bookableRange(i.startDate, i.endDate).max} onChange={(e) => setDay(e.target.value)} required />}
              <TourBooker p={tourInfo} date={travelDate} currency={i.currency} value={tour} loadSlots={(d) => req<TourSlotLeft[]>('GET', `/catalog/${id}/tour-slots?date=${d}`)} onChange={setTour} />
            </>}
            {isBus && i.bus && (travelDate
              ? <BusSeatPicker bus={i.bus} date={travelDate} currency={i.currency} value={pick} loadTaken={(d) => req<BusTaken>('GET', `/catalog/${id}/bus-seats?date=${d}`)} onChange={setPick} />
              : <p className="text-sm text-muted">{t('Choose the date to see the seats.')}</p>)}
            {trip && tOption && <TransferTripForm compact option={tOption} value={trip} seats={seats} bags={bags} onChange={(t) => { setRate({ ...cardRate!, trip: t }); if (!tOption.shared) setQty((q) => Math.max(q, vehiclesFor(t, seats, bags))) }} />}
            {eventInfo ? (eventInfo.from != null && <p className="text-sm text-muted">{t('from')} <b className="text-xl" style={{ color: 'var(--pc)' }}>{money(eventInfo.from, i.currency)}</b> {t('per ticket')}</p>) : cruiseInfo ? (cruiseInfo.from != null && <p className="text-sm text-muted">{t('from')} <b className="text-xl" style={{ color: 'var(--pc)' }}>{money(cruiseInfo.from, i.currency)}</b> {t('per person')}</p>) : <p className="text-3xl font-bold" style={{ color: 'var(--pc)' }}>{money(i.price, i.currency)}</p>}
            {i.useRateCalendar && (
              <label className="block text-sm"><span className="label">{t('Date')}</span>
                <select className="input" value={day} onChange={(e) => setDay(e.target.value)} required>
                  <option value="">{t('Choose a date')}</option>
                  {rates.data?.map((r) => <option key={r.date} value={r.date.slice(0, 10)}>{date(r.date)} · {money(r.price, i.currency)} · {t('{n} left', { n: r.available })}</option>)}
                </select></label>
            )}
            <div className="grid grid-cols-2 gap-3">
              {!(trip && tOption?.shared) && !isBus && !tourInfo?.tickets?.length && !visaInfo && !cruiseInfo && !eventInfo && <Input label={trip ? t('Vehicles') : tx(`${i.unit}s`)} type="number" min={1} max={Math.max(1, i.available)} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} />}
              {i.rateCard && !trip && <Input label={t('Pickup date')} type="date" value={day} min={bookableRange(i.startDate, i.endDate).min} max={bookableRange(i.startDate, i.endDate).max} onChange={(e) => setDay(e.target.value)} required />}
              {perNight && <Input label={i.category === 'Car' ? t('Days') : t('Nights')} type="number" min={1} max={30} value={nights} onChange={(e) => setNights(Math.max(1, Number(e.target.value)))} />}
            </div>
            <div>
              <p className="label">{t('Travellers')}</p>
              <div className="space-y-2">
                {travellers.map((tr, k) => (
                  <div key={k} className="flex gap-2">
                    <input className="input" placeholder={isBus && pick.seats[k] ? t('Seat {seat}: full name', { seat: pick.seats[k] }) : t('Traveller {n} full name', { n: k + 1 })} value={tr.name} onChange={(e) => setTravellers((ts) => ts.map((x, j) => j === k ? { ...x, name: e.target.value } : x))} required={k === 0 || isBus} />
                    {isBus && <select className="input w-28" required value={tr.gender ?? ''} onChange={(e) => setTravellers((ts) => ts.map((x, j) => j === k ? { ...x, gender: e.target.value } : x))} aria-label={t('Gender')}><option value="">{t('Gender')}</option><option value="Male">{t('Male')}</option><option value="Female">{t('Female')}</option></select>}
                    {travellers.length > 1 && <button type="button" className="text-muted" onClick={() => setTravellers((ts) => ts.filter((_, j) => j !== k))}><Trash2 className="size-4" /></button>}
                  </div>
                ))}
                {!cruiseInfo && !eventInfo && travellers.length < qty * 2 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--pc)' }} onClick={() => setTravellers((t) => [...t, { name: '' }])}><Plus className="size-3" /> {t('Add traveller')}</button>}
              </div>
            </div>
            {!customer && <>
              <Input label={t('Your name')} value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} placeholder={travellers[0]?.name || t('Lead traveller')} />
              <div className="grid grid-cols-2 gap-3">
                <Input label={t('Email')} type="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} required />
                <PhoneInput label={t('Mobile')} value={lead.phone} onChange={(v) => setLead((s) => ({ ...s, phone: v }))} required />
              </div>
            </>}
            <Textarea label={t('Requests (optional)')} rows={2} value={lead.notes} onChange={(e) => setLead({ ...lead, notes: e.target.value })} />
            {(cruiseInfo || eventInfo) && quote.data?.details && <p className="text-xs text-muted">{tc(quote.data.details)}</p>}
            <Link to={`${base}/enquiry?item=${id}`} className="block text-center text-xs font-semibold underline" style={{ color: 'var(--pc)' }}>{t('Have a question? Ask the agency')}</Link>
            <AdBanner placement="Website" slug={slug} inventory={Number(id)} />
            {quote.data && <div className="flex items-center justify-between rounded-lg bg-paper p-3"><span className="text-sm">{t('Total')}{quote.data.nights > 1 ? ` · ${t('{n} nights', { n: quote.data.nights })}` : ''}</span><b className="text-lg">{money(quote.data.total, quote.data.currency)}</b></div>}
            <ErrorNote error={quote.error || order.error} />
            <button type="submit" disabled={order.isPending || !quote.data} className={cx(brandBtn, 'w-full py-3 text-base')} style={{ background: 'var(--ac)' }}>
              {order.isPending ? t('Booking…') : customer ? (customer.creditLimit > 0 ? t('Book on credit') : t('Book now')) : site.onlinePayment ? t('Book & pay') : t('Request booking')}
            </button>
            <p className="text-center text-[11px] text-muted">{customer ? (customer.balanceMode === 'Prepaid' ? t('Paid from your balance ({amount} available)', { amount: money(customer.balance ?? 0, customer.balanceCurrency) }) : customer.creditLimit > 0 ? t('Available credit {amount}', { amount: money(customer.creditLimit - customer.creditUsed) }) : t('{name} will contact you for payment.', { name: site.brandName })) : site.onlinePayment ? t('Secure online payment.') : t('{name} will contact you to arrange payment.', { name: site.brandName })}</p>
          </>}
        </form>
  )
  const bookBox = miniRow && miniRow.mode !== 'site' ? <MiniBookAlt listing={miniRow} base={base} itemId={Number(id)} /> : siteBookBox
  // Template 2 · Showcase for holidays / sightseeing / activities when the agency (or the platform default) chose it (27 Nov 2026).
  if (siteTpl === '2' && isTripCategory(i.category)) {
    const pk = i.package
    const tour = !!tourInfo
    const pics = [...i.images, ...(pk?.stops ?? []).map((x) => x.image), ...(pk?.itinerary ?? []).map((d) => d.image)].filter((x): x is string => !!x)
    const duration = tour ? pk?.durationText : pk && (pk.nights != null || pk.days != null) ? `${pk.nights ?? 0}N / ${pk.days ?? (pk.nights ?? 0) + 1}D` : null
    const places = (pk?.destinations ?? []).map((d) => tx(d.city)).join(' · ') || [tx(i.origin), tx(i.destination)].filter(Boolean).join(' → ')
    const toggle = canBook ? (x: string) => setAddons((a) => a.includes(x) ? a.filter((y) => y !== x) : [...a, x]) : undefined
    const overview = [tx(pk?.overview), tx(i.description)].filter(Boolean).join('\n\n')
    const sections: TripSection[] = [
      { id: 'overview', title: t('Overview'), icon: TtSparkles, content: overview ? <p className="text-[15px] leading-7 whitespace-pre-line">{overview}</p> : null },
      { id: 'plan', title: tour ? t('Tour details') : t('Trip plan'), icon: TtRoute, content: pk ? (tour
        ? <TourView p={pk} currency={i.currency} instant={i.instant} selected={addons} onToggle={toggle} showcase />
        : <PackageView p={pk} currency={i.currency} unit={i.unit} price={canBook ? i.price : null} selected={addons} onToggle={toggle} showcase />) : null },
      { id: 'included', title: t("What's included"), icon: TtCheck, content: i.inclusions || i.exclusions ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {i.inclusions && <div className="rounded-2xl bg-emerald-50/60 p-4 text-sm"><p className="mb-1 font-semibold text-emerald-800">{t('Included')}</p><p className="whitespace-pre-line">{tx(i.inclusions)}</p></div>}
          {i.exclusions && <div className="rounded-2xl bg-red-50/60 p-4 text-sm"><p className="mb-1 font-semibold text-red-800">{t('Not included')}</p><p className="whitespace-pre-line">{tx(i.exclusions)}</p></div>}
        </div>) : null },
      { id: 'policies', title: t('Cancellation'), icon: TtShield, content: i.cancellationPolicy ? <p className="text-sm whitespace-pre-line">{tx(i.cancellationPolicy)}</p> : null },
    ]
    return (
      <I18nExtra dict={ltDict}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><Link to={base || '/'} className="text-sm text-muted hover:underline">← {t('All products')}</Link>{origToggle}</div>
        <TripShowcase
          title={tx(i.title)} images={pics} label={pk?.label ? tx(pk.label) : pk?.label} category={i.category === 'Activity' ? 'Activity' : i.category} places={places}
          dates={i.startDate && !i.useRateCalendar ? `${date(i.startDate)}${i.endDate && i.endDate !== i.startDate ? ` – ${date(i.endDate)}` : ''}` : null}
          badges={i.instant ? <span className="rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-semibold">⚡ {t('Instant confirmation')}</span> : null}
          price={canBook && i.price != null ? money(i.price, i.currency) : null}
          priceNote={canBook && i.price != null ? t('per {unit}', { unit: tx(i.unit) }) : null}
          cta={<button type="button" onClick={() => document.getElementById('book-box')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="tt-cta rounded-full px-6 py-2.5 text-sm font-bold text-white shadow-cta transition hover:scale-[1.03]" style={{ background: 'var(--ac)' }} data-tt-book>{canBook ? t('Book this trip') : t('Agent login')}</button>}
          facts={[
            { icon: TtClock, label: t('Duration'), value: duration ? tx(duration) : duration },
            { icon: TtPin, label: tour ? t('Where') : t('Destinations'), value: places || null },
            { icon: TtCompass, label: t('Type'), value: (tour ? pk?.tourCategory : pk?.packageType) ? tx(tour ? pk?.tourCategory : pk?.packageType) : null },
            { icon: TtUsers, label: t('Group'), value: pk?.groupSize ? tx(pk.groupSize) : null },
            { icon: TtGlobe, label: tour ? t('Languages') : t('Meals'), value: tour ? pk?.languages?.map((x) => tx(x)).join(', ') : pk?.meals ? tx(pk.meals) : null },
          ]}
          highlights={pk?.highlights?.map((x) => tx(x))}
          sections={sections}
          aside={bookBox}
          accent="var(--pc)"
        />
        {pay && <PayModal order={pay.order} onDone={() => nav(`${base}/booking/${pay.order.reference}?email=${encodeURIComponent(pay.order.customerEmail ?? '')}`)} />}
      </div>
      </I18nExtra>
    )
  }
  return (
    <I18nExtra dict={ltDict}>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        <Link to={base || '/'} className="text-sm text-muted hover:underline">← {t('All products')}</Link>
        <h1 className="text-2xl font-bold">{tx(i.title)}</h1>
        {origToggle}
        <p className="flex flex-wrap gap-x-4 text-sm text-muted">
          {(i.origin || i.destination) && <span className="flex items-center gap-1"><MapPin className="size-4" /> {[tx(i.origin), tx(i.destination)].filter(Boolean).join(' → ')}</span>}
          {i.startDate && !i.useRateCalendar && <span className="flex items-center gap-1"><CalendarDays className="size-4" /> {date(i.startDate)}{i.endDate && i.endDate !== i.startDate ? ` – ${date(i.endDate)}` : ''}</span>}
          {i.instant && <span className="flex items-center gap-1 text-emerald-700"><Zap className="size-4" /> {t('Instant confirmation')}</span>}
        </p>
        {i.images[0] && <img src={i.images[0]} alt="" className="max-h-80 w-full rounded-xl object-cover" />}
        {i.description && <p className="text-sm whitespace-pre-line">{tx(i.description)}</p>}
        {attrs.length > 0 && !i.cruise && !i.event && <div className="grid gap-2 rounded-xl border border-line bg-white p-4 sm:grid-cols-2">{attrs.map(([k, v]) => <p key={k} className="text-sm"><span className="text-xs text-muted uppercase">{tx(k.replace(/([A-Z])/g, ' $1'))}</span><br />{typeof v === 'string' ? tx(v) : v}</p>)}</div>}
        {(i.inclusions || i.exclusions) && <div className="grid gap-3 sm:grid-cols-2">
          {i.inclusions && <div className="rounded-xl border border-line bg-white p-4 text-sm"><p className="mb-1 font-semibold">{t('Included')}</p><p className="whitespace-pre-line text-muted">{tx(i.inclusions)}</p></div>}
          {i.exclusions && <div className="rounded-xl border border-line bg-white p-4 text-sm"><p className="mb-1 font-semibold">{t('Not included')}</p><p className="whitespace-pre-line text-muted">{tx(i.exclusions)}</p></div>}
        </div>}
        {i.cancellationPolicy && <div className="rounded-xl border border-line bg-white p-4 text-sm"><p className="mb-1 font-semibold">{t('Cancellation')}</p><p className="text-muted">{tx(i.cancellationPolicy)}</p></div>}
        {i.visa && <div className="rounded-xl border border-line bg-white p-4"><VisaPage v={i.visa} currency={i.currency} /></div>}
        {i.bus && <div className="rounded-xl border border-line bg-white p-4"><BusFacts bus={i.bus} /></div>}
        {i.event && <div className="rounded-xl border border-line bg-white p-4"><EventPage ev={i.event} currency={i.currency} onPick={canBook ? (sid) => { setEvPick({ showId: sid, seats: [], standing: {} }); focusSeatPicker() } : undefined} /></div>}
        {i.cruise && <div className="rounded-xl border border-line bg-white p-4"><CruisePage c={i.cruise} currency={i.currency} onPick={canBook ? (sid) => { setCruise({ ...cruise, sailingId: sid }); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined} /></div>}
        {i.package && tourInfo && <div className="rounded-xl border border-line bg-white p-4"><TourView p={i.package} currency={i.currency} instant={i.instant} selected={addons} onToggle={canBook ? (x) => setAddons((a) => a.includes(x) ? a.filter((y) => y !== x) : [...a, x]) : undefined} /></div>}
        {i.package && !tourInfo && <div className="rounded-xl border border-line bg-white p-4"><PackageView p={i.package} currency={i.currency} unit={i.unit} price={canBook ? i.price : null} selected={addons} onToggle={canBook ? (x) => setAddons((a) => a.includes(x) ? a.filter((y) => y !== x) : [...a, x]) : undefined} /></div>}
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:overscroll-contain lg:rounded-xl" data-book-aside>
        {bookBox}
      </aside>
      {pay && <PayModal order={pay.order} onDone={() => nav(`${base}/booking/${pay.order.reference}?email=${encodeURIComponent(pay.order.customerEmail ?? '')}`)} />}
    </div>
    </I18nExtra>
  )
}


/** Pays a traveller's order (Razorpay, or the simulated gateway in test mode). */
function PayModal({ order, onDone }: { order: ChannelOrder; onDone: () => void }) {
  const { req, site } = useSite()
  const { t } = useT()
  const email = order.customerEmail ?? ''
  const [checkout, setCheckout] = useState<Checkout | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const verify = async (c: Checkout, paymentId: string, signature: string) => {
    try { await req('POST', `/orders/${order.reference}/verify?email=${encodeURIComponent(email)}`, { paymentId: c.paymentId, orderId: c.orderId, gatewayPaymentId: paymentId, signature }); onDone() }
    catch (e) { setError(e) }
  }
  const start = async () => {
    setBusy(true); setError(null)
    try {
      const c = await req<Checkout>('POST', `/orders/${order.reference}/pay`, { email })
      const r = await openGateway(c, { name: site.brandName, color: site.primaryColor })
      if (r === 'simulated') { setCheckout(c); return }
      await verify(c, r.paymentId, r.signature)
    } catch (e) { setError(e) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onDone} title={t('Complete your payment')} size="sm">
      <p className="text-sm">{t('Booking')} <b className="font-mono">{order.reference}</b> {t('is reserved.')} {t('Pay')} <b>{money(order.totalAmount, order.currency)}</b> {t('to finish.')}</p>
      {checkout ? (
        <div className="mt-4 space-y-2">
          <Notice tone="amber">{t('Test mode: no real money is taken.')}</Notice>
          <button className={cx(brandBtn, 'w-full')} style={{ background: 'var(--ac)' }} onClick={() => void verify(checkout, `pay_sim_${checkout.paymentId}`, 'simulated-success')}>{t('Pay {amount} (test)', { amount: money(order.totalAmount, order.currency) })}</button>
        </div>
      ) : <button className={cx(brandBtn, 'mt-4 w-full')} style={{ background: 'var(--ac)' }} disabled={busy} onClick={() => void start()}>{busy ? t('Opening…') : t('Pay {amount}', { amount: money(order.totalAmount, order.currency) })}</button>}
      <ErrorNote error={error} />
      <button className="mt-3 w-full text-center text-xs text-muted underline" onClick={onDone}>{t('Pay later')}</button>
    </Modal>
  )
}

function BookingPage() {
  const { reference } = useParams()
  const [params] = useSearchParams()
  const email = params.get('email') ?? ''
  const { slug, req, token, base } = useSite()
  const { t, tc } = useT()
  const qc = useQueryClient()
  const key = ['site', slug, 'order', reference, email, token]
  const o = useQuery({ queryKey: key, queryFn: () => req<ChannelOrder>('GET', `/orders/${reference}?email=${encodeURIComponent(email)}`) })
  const [reason, setReason] = useState('')
  const [paying, setPaying] = useState(false)
  const cancel = useMutation({ mutationFn: () => req<ChannelOrder>('POST', `/orders/${reference}/cancel`, { reason, email }), onSuccess: (d) => qc.setQueryData(key, d) })
  if (o.isLoading) return <Spinner />
  if (!o.data) return <div className="mx-auto max-w-md"><ErrorNote error={o.error} /><Link to={`${base}/booking`} className="text-sm font-semibold underline">{t('Find a booking')}</Link></div>
  const b = o.data
  const open = !['Cancelled', 'Rejected', 'Failed'].includes(b.status)
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="rounded-xl border border-line bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="text-xs text-muted">{t('Booking reference')}</p><p className="font-mono text-xl font-bold">{b.reference}</p></div>
          <Badge tone={STATUS_TONE[b.status]}>{tc(STATUS_LABEL[b.status])}</Badge>
        </div>
        {b.status === 'Confirmed' && <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="size-5" /> {t('Your booking is confirmed.')}</p>}
        {b.status === 'Pending' && <p className="mt-3 text-sm text-amber-800">{t("We've received your booking and are confirming it with the supplier. You'll see the confirmation here.")}</p>}
        <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <p><span className="text-xs text-muted">{t('Product')}</span><br /><b>{tc(b.title)}</b>{b.serviceDetails && <><br /><span className="text-xs">{b.serviceDetails}</span></>}</p>
          <p><span className="text-xs text-muted">{t('Date')}</span><br />{b.travelDate ? date(b.travelDate) : '—'}{b.nights > 1 ? ` · ${t('{n} nights', { n: b.nights })}` : ''}</p>
          <p><span className="text-xs text-muted">{t('Travellers')}</span><br />{b.travellers.map((x) => x.name).join(', ') || b.customerName}</p>
          <p><span className="text-xs text-muted">{t('Total')}</span><br /><b>{money(b.totalAmount, b.currency)}</b> · {b.paid ? <span className="text-emerald-700">{t('paid')}</span> : b.payment === 'Credit' ? t('on credit') : <span className="text-amber-700">{t('payment due')}</span>}</p>
        </div>
        {open && <AdBanner placement="Ticket" slug={slug} inventory={b.inventoryId} className="mt-4" />}
        {b.category === 'Event' && open && <div className="mt-4"><p className="label">{t('Your e-tickets')}</p><TicketList load={() => req<EventTicket[]>('GET', `/orders/${reference}/tickets?email=${encodeURIComponent(email)}`)} emptyText={b.payment === 'Online' && !b.paid ? t('Pay to get your e-tickets.') : t('Your e-tickets appear here once the booking is confirmed.')} /></div>}
        {(b.supplierReference || b.ticketDetails) && (
          <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-semibold text-emerald-800"><Ticket className="size-4" /> {t('Ticket / voucher')}</p>
            {b.supplierReference && <p>{t('PNR / confirmation:')} <b className="font-mono">{b.supplierReference}</b></p>}
            {b.ticketDetails && <p className="whitespace-pre-line">{b.ticketDetails}</p>}
            {b.attachmentUrl && <a href={b.attachmentUrl} target="_blank" rel="noreferrer" className="font-semibold underline">{t('Download')}</a>}
          </div>
        )}
        {open && !b.paid && b.payment === 'Online' && <button className={cx(brandBtn, 'mt-4')} style={{ background: 'var(--ac)' }} onClick={() => setPaying(true)}>{t('Pay {amount}', { amount: money(b.totalAmount, b.currency) })}</button>}
      </div>
      {open && (b.cancelRequested ? <Notice>{t('Cancellation requested. The agency will get back to you.')}</Notice> : (
        <div className="rounded-xl border border-line bg-white p-4">
          <p className="text-sm font-semibold">{b.status === 'Pending' ? t('Cancel this booking') : t('Request cancellation')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input className="input max-w-sm flex-1" placeholder={t('Reason (optional)')} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button variant="outline" onClick={() => cancel.mutate()} loading={cancel.isPending}>{b.status === 'Pending' ? t('Cancel') : t('Request')}</Button>
          </div>
          <ErrorNote error={cancel.error} />
        </div>
      ))}
      {paying && <PayModal order={b} onDone={() => { setPaying(false); void o.refetch() }} />}
    </div>
  )
}

function FindBooking() {
  const { base } = useSite()
  const { t } = useT()
  const nav = useNavigate()
  const [ref, setRef] = useState('')
  const [email, setEmail] = useState('')
  return (
    <form className="mx-auto max-w-sm space-y-3 rounded-xl border border-line bg-white p-6" onSubmit={(e) => { e.preventDefault(); nav(`${base}/booking/${ref.trim().toUpperCase()}?email=${encodeURIComponent(email.trim())}`) }}>
      <h1 className="text-lg font-bold">{t('Find my booking')}</h1>
      <Input label={t('Booking reference')} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="WEB2611…" required />
      <Input label={t('Email used for booking')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <button className={cx(brandBtn, 'w-full')} style={{ background: 'var(--ac)' }}>{t('Show booking')}</button>
    </form>
  )
}

function LoginPage() {
  const { req, signIn, base, site } = useSite()
  const nav = useNavigate()
  const [f, setF] = useState({ email: '', password: '' })
  const { t } = useT()
  const m = useMutation({ mutationFn: () => req<{ token: string; customer: Customer }>('POST', '/auth/login', f), onSuccess: (r) => { signIn(r.token, r.customer); nav(base || '/') } })
  if (!site.b2BEnabled) return <Empty title={t('Agent accounts are not offered on this site')} />
  return (
    <form className="mx-auto max-w-sm space-y-3 rounded-xl border border-line bg-white p-6" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
      <h1 className="text-lg font-bold">{t('Agent login')}</h1>
      <Input label={t('Email')} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="username" />
      <Input label={t('Password')} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="current-password" />
      <ErrorNote error={m.error} />
      <button className={cx(brandBtn, 'w-full')} style={{ background: 'var(--ac)' }} disabled={m.isPending}>{m.isPending ? t('Signing in…') : t('Log in')}</button>
      <p className="text-center text-sm text-muted">{t('New agent?')} <Link to={`${base}/register`} className="font-semibold underline" style={{ color: 'var(--pc)' }}>{t('Create an account')}</Link></p>
    </form>
  )
}

function RegisterPage() {
  const { req, signIn, base, site } = useSite()
  const nav = useNavigate()
  const [f, setF] = useState({ name: '', company: '', email: '', phone: '', password: '' })
  const [pending, setPending] = useState<string | null>(null)
  const { t, tc } = useT()
  const m = useMutation({
    mutationFn: () => req<{ token?: string; customer?: Customer; pending?: boolean; message?: string }>('POST', '/auth/register', f),
    onSuccess: (r) => { if (r.token && r.customer) { signIn(r.token, r.customer); nav(base || '/') } else setPending(r.message ?? t('Registration received.')) },
  })
  if (!site.b2BEnabled) return <Empty title={t('Agent accounts are not offered on this site')} />
  if (pending) return <div className="mx-auto max-w-md rounded-xl border border-line bg-white p-6 text-center"><CheckCircle2 className="mx-auto size-10 text-emerald-600" /><p className="mt-2 font-semibold">{tc(pending)}</p></div>
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <form className="mx-auto max-w-md space-y-3 rounded-xl border border-line bg-white p-6" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
      <h1 className="text-lg font-bold">{t('Become an agent of {name}', { name: site.brandName })}</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={t('Your name')} value={f.name} onChange={set('name')} required />
        <Input label={t('Agency')} value={f.company} onChange={set('company')} />
        <Input label={t('Email')} type="email" value={f.email} onChange={set('email')} required />
        <PhoneInput label={t('Mobile')} value={f.phone} onChange={(v) => set('phone')({ target: { value: v } })} required />
      </div>
      <Input label={t('Password')} type="password" minLength={8} value={f.password} onChange={set('password')} required hint={t('At least 8 characters')} />
      <ErrorNote error={m.error} />
      <button className={cx(brandBtn, 'w-full')} style={{ background: 'var(--ac)' }} disabled={m.isPending}>{t('Create account')}</button>
    </form>
  )
}

interface BalanceStatement { mode: string; balance: number; currency: string; creditLimit: number; creditUsed: number; statement: { id: number; kind: string; amount: number; balanceAfter: number; currency: string; orderReference?: string | null; reference?: string | null; note?: string | null; createdAt: string }[] }

/** Prepaid balance (topped up by the agency) or credit, with the statement. */
function MyBalance() {
  const { slug, req, customer, token } = useSite()
  const q = useQuery({ queryKey: ['site', slug, 'balance', token], queryFn: () => req<BalanceStatement>('GET', '/my/balance'), enabled: !!customer })
  const { t, tc } = useT()
  if (!q.data) return null
  const d = q.data
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-xs text-muted uppercase">{d.mode === 'Prepaid' ? t('Prepaid balance') : t('Credit with the agency')}</p>
          <p className="text-2xl font-bold">{d.mode === 'Prepaid' ? money(d.balance, d.currency) : money(d.creditLimit - d.creditUsed)}</p>
          {d.mode !== 'Prepaid' && <p className="text-xs text-muted">{t('{used} used of {limit}', { used: money(d.creditUsed), limit: money(d.creditLimit) })}</p>}</div>
        {d.mode === 'Prepaid' && <p className="max-w-xs text-xs text-muted">{t('Bookings are paid from this balance and go back to it if cancelled. Ask the agency to top it up.')}</p>}
      </div>
      {d.mode === 'Prepaid' && d.statement.length > 0 && (
        <div className="mt-3 max-h-64 overflow-y-auto">
          <table className="table text-sm"><thead><tr><th>{t('Date')}</th><th>{t('What')}</th><th className="text-right">{t('Amount')}</th><th className="text-right">{t('Balance')}</th></tr></thead>
            <tbody>{d.statement.map((e) => (
              <tr key={e.id}><td className="text-xs whitespace-nowrap">{date(e.createdAt, true)}</td>
                <td className="text-xs">{e.kind === 'TopUp' ? t('Top-up') : e.kind === 'Order' ? t('Booking') : tc(e.kind)}{e.orderReference ? ` · ${e.orderReference}` : e.reference ? ` · ${e.reference}` : ''}{e.note ? <span className="block text-muted">{tc(e.note)}</span> : null}</td>
                <td className={cx('text-right tabular-nums', e.amount < 0 ? 'text-red-700' : 'text-emerald-700')}>{e.amount > 0 ? '+' : ''}{money(e.amount, e.currency)}</td>
                <td className="text-right tabular-nums">{money(e.balanceAfter, e.currency)}</td></tr>
            ))}</tbody></table>
        </div>
      )}
    </div>
  )
}

function MyBookings() {
  const { slug, req, base, customer, token } = useSite()
  const list = useQuery({ queryKey: ['site', slug, 'my', token], queryFn: () => req<ChannelOrder[]>('GET', '/my/orders'), enabled: !!customer })
  const activity = useQuery({ queryKey: ['site', slug, 'activity', token], queryFn: () => req<{ at: string; title: string; ip?: string | null }[]>('GET', '/my/activity'), enabled: !!customer })
  const { t, tc } = useT()
  if (!customer) return <Empty title={t('Please log in')} action={<Link to={`${base}/login`} className="font-semibold underline">{t('Agent login')}</Link>} />
  if (list.isLoading) return <Spinner />
  return (
    <div className="space-y-3">
      <MyBalance />
      <h1 className="text-xl font-bold">{t('My bookings')}</h1>
      {!list.data?.length ? <Empty title={t('No bookings yet')} /> : list.data.map((b) => (
        <Link key={b.id} to={`${base}/booking/${b.reference}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-4 hover:shadow">
          <div><p className="font-mono text-sm font-semibold">{b.reference}</p><p className="text-sm">{tc(b.title)}</p><p className="text-xs text-muted">{b.travelDate ? date(b.travelDate) : ''} · {b.quantity} × · {b.customerName}</p></div>
          <div className="text-right"><Badge tone={STATUS_TONE[b.status]}>{tc(STATUS_LABEL[b.status])}</Badge><p className="mt-1 font-semibold">{money(b.totalAmount, b.currency)}</p></div>
        </Link>
      ))}
      {!!activity.data?.length && (
        <div className="pt-4">
          <h2 className="mb-2 font-bold">{t('My activity')}</h2>
          <div className="divide-y divide-line rounded-xl border border-line bg-white text-sm">
            {activity.data.map((a, i) => <p key={i} className="flex gap-3 px-4 py-2"><span className="w-36 shrink-0 text-xs text-muted">{date(a.at, true)}</span><span>{tc(a.title)}{a.ip ? <span className="text-xs text-muted"> · IP {a.ip}</span> : null}</span></p>)}
          </div>
        </div>
      )}
    </div>
  )
}

/** Wrapper for host-based portals (subdomain or own domain): the whole site lives at "/". */
export function HostPortal({ slug }: { slug: string }) {
  return <PortalSite slug={slug} base="" />
}


/** "Send an enquiry": lands in the agency's CRM as a website lead; the agency is alerted. */
function EnquiryPage() {
  const { req, base, site } = useSite()
  const [sp] = useSearchParams()
  const item = sp.get('item')
  const [f, setF] = useState({ name: '', phone: '', email: '', destination: sp.get('dest') ?? '', travelDate: sp.get('date') ?? '', pax: sp.get('pax') ?? '2', message: sp.get('msg') ?? '' })
  const { t, tc } = useT()
  const m = useMutation({ mutationFn: () => req<{ message: string }>('POST', '/enquiry', { ...f, travelDate: f.travelDate || null, pax: Number(f.pax) || null, inventoryId: item ? Number(item) : null }) })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  if (m.data) return (
    <div className="mx-auto max-w-md rounded-xl border border-line bg-white p-6 text-center">
      <CheckCircle2 className="mx-auto size-10 text-emerald-600" />
      <p className="mt-2 font-semibold">{tc(m.data.message)}</p>
      <Link to={base || '/'} className="mt-4 inline-block text-sm font-semibold underline">{t('Back to {name}', { name: site.brandName })}</Link>
    </div>
  )
  return (
    <form onSubmit={(e) => { e.preventDefault(); m.mutate() }} className="mx-auto max-w-xl space-y-4 rounded-xl border border-line bg-white p-6">
      <div><h1 className="text-xl font-bold">{t('Send an enquiry')}</h1><p className="text-sm text-muted">{t('Tell us about your trip and {name} will call you back with the best options.', { name: site.brandName })}</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={t('Your name')} value={f.name} onChange={set('name')} required />
        <PhoneInput label={t('Mobile')} value={f.phone} onChange={(v) => set('phone')({ target: { value: v } })} />
        <Input className="sm:col-span-2" label={t('Email')} type="email" value={f.email} onChange={set('email')} />
        <Input label={t('Where to?')} value={f.destination} onChange={set('destination')} placeholder={item ? t('This package') : t('e.g. Kerala, Dubai')} />
        <div className="grid grid-cols-2 gap-2"><Input label={t('When?')} type="date" value={f.travelDate} onChange={set('travelDate')} /><Input label={t('Travellers')} type="number" min={1} value={f.pax} onChange={set('pax')} /></div>
        <Textarea className="sm:col-span-2" label={t('Anything else?')} rows={3} value={f.message} onChange={set('message')} placeholder={t('Budget, hotel preference, special requests')} />
      </div>
      <ErrorNote error={m.error} />
      <button type="submit" disabled={m.isPending} className={cx(brandBtn, 'w-full py-3')} style={{ background: 'var(--ac)' }}>{m.isPending ? t('Sending…') : t('Send enquiry')}</button>

    </form>
  )
}
