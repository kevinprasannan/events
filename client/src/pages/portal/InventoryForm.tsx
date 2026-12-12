import { CharterTermsEditor, readCharterTerms } from '../../components/Charter'
import { useEffect, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { RateCardEditor, type RateCardData } from '../../components/RateCard'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgePercent, CalendarDays, Clock, Code2, ExternalLink, Globe2, ImagePlus, Lock, MapPin, RefreshCw, Repeat, Users, X, Zap, MessageSquareReply } from 'lucide-react'
import { ago } from '../../components/Deals'
import { MarketPicker } from './MarketItemPage'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { useUploadMb } from '../../lib/uploadLimits'
import { CATEGORIES, CATEGORY_MAP, type FieldDef } from '../../lib/categories'
import { PLAN_NAMES, money, toDateInput, todayIso } from '../../lib/format'
import { planRank, type AgentSummary, type Attributes, type BookingMode, type Inventory, type InventoryCategory, type InventoryStatus, type MarkupType, type PlanTier, type Visibility, type ListingMarketCheck } from '../../lib/types'
import { Button, Card, ErrorNote, Input, Notice, Select, Spinner, Textarea, cx } from '../../components/ui'
import { LocationMap } from '../../components/BubbleMap'
import { InvTabs } from '../../components/InventoryChrome'
import { PlaceInput } from '../../components/PlaceInput'
import { ListingChangeButton } from '../../components/BookingChanges'
import { InsuranceRatesEditor, RailOptionsEditor, readRail, readRates, type RailOpt } from '../../components/InsuranceRail'
import { BusLayoutEditor, newBus, type BusInfo } from '../../components/Bus'
import { CruiseEditor, newCruise, type CruiseInfo } from '../../components/Cruise'
import { EventDesigner, newEvent, sellable, type EventInfo } from '../../components/Event'
import { VisaEditor, newVisa, type VisaInfo } from '../../components/Visa'
import { PackageBuilder, emptyPackage } from './PackageBuilder'
import type { PackageInfo } from '../../components/PackageView'
import { HotelRoomsEditor, newHotelRooms, type HotelRooms } from '../../components/HotelRooms'
import { ConnectionsEditor, FareBucketsEditor, FlightHelper, FlightNumberField, type FareBucket } from '../../components/FlightTools'
import { parseLegs } from '../../components/FlightJourney'
import { SeatsModal } from '../../components/Seats'
import { DocRuleEditor } from '../../components/TravellerDocs'
import { ThemePicker } from '../../components/Themes'
import { TripCheckEditor } from '../../components/TripChecklist'
import { StopSaleField } from '../../components/ListingExpiry'
import { listingTour, packageTour, TIPS } from '../../lib/listingGuide'
import { runTour, usePageGuide } from '../../components/Tours'
import { ArrowLeft, ArrowRight, BookOpen, Boxes, Bus, Car, CheckCircle2, Circle, Compass, Eye, FileText, LayoutGrid, Lightbulb, ListChecks, ScrollText, Send, Stamp, Tags, TrendingDown } from 'lucide-react'

const PACKAGE_CATS = ['Holidays', 'Activity', 'Sightseeing', 'Mice']
// Fare buckets, also with date-wise rates (25 Nov 2026: then each bucket's price is a step over the date's fare).
const usesBuckets = (f: { category: string; isResale: boolean; useRateCalendar: boolean; fareBuckets: FareBucket[] }) => f.category === 'Airline' && !f.isResale && f.fareBuckets.length > 0

interface FormState {
  category: InventoryCategory
  title: string
  description: string
  origin: string
  destination: string
  startDate: string
  endDate: string
  totalQuantity: string
  unit: string
  currency: string
  netPrice: string
  visibility: Visibility
  bookingMode: BookingMode
  apiDistribution: boolean
  status: InventoryStatus
  attributes: Attributes
  images: string[]
  inclusions: string
  exclusions: string
  cancellationPolicy: string
  terms: string
  selectedAgentIds: number[]
  allMarkets: boolean
  markets: string[]
  allowResale: boolean
  isResale: boolean
  gstPercent: string
  useRateCalendar: boolean
  /** Car rate card (services + extras); null = one price. */
  rateCard: RateCardData | null
  pkg: PackageInfo | null
  bus: BusInfo | null
  visa: VisaInfo | null
  cruise: CruiseInfo | null
  hotel: HotelRooms | null
  /** Flights: fare buckets sold cheapest first (empty = one price for all seats). */
  fareBuckets: FareBucket[]
  event: EventInfo | null
  purchaseCost: string
  lowStockAlert: string
  advertiseDeal: boolean
  allowPartnerChannels: boolean
  feeFromBuyer: 'default' | 'buyer' | 'me'
  marketReferencePrice: string
  marketReferenceSource: string
  /** Absolute prices per customer type (ordinary listings). Empty = same as Mine. */
  agentPrice: string
  handshakePrice: string
  openPrice: string
  /** Add-on rules per customer type (date-wise listings). */
  agentRule: Rule
  handshakeRule: Rule
  openRule: Rule
}

interface Rule { type: MarkupType; value: string }
const noRule: Rule = { type: 'Fixed', value: '0' }

const empty = (category: InventoryCategory = CATEGORIES[0]?.key ?? 'Event'): FormState => ({
  category, title: '', description: '', origin: '', destination: '', startDate: '', endDate: '',
  totalQuantity: '1', unit: CATEGORY_MAP[category].unit, currency: 'INR', netPrice: '',
  visibility: 'Private', bookingMode: 'Offline', apiDistribution: false, status: 'Active',
  attributes: {}, images: [], inclusions: '', exclusions: '', cancellationPolicy: '', terms: '', selectedAgentIds: [],
  gstPercent: '0', useRateCalendar: false, rateCard: null, pkg: null, bus: null, visa: null, cruise: null, hotel: null, fareBuckets: [], event: null, purchaseCost: '', lowStockAlert: '', advertiseDeal: true, allowPartnerChannels: false, feeFromBuyer: 'default', marketReferencePrice: '', marketReferenceSource: '',
  agentPrice: '', handshakePrice: '', openPrice: '',
  agentRule: noRule, handshakeRule: noRule, openRule: noRule,
  allMarkets: false, markets: [], allowResale: false, isResale: false,
})

const fromInventory = (i: Inventory): FormState => ({
  category: i.category, title: i.title, description: i.description ?? '', origin: i.origin ?? '', destination: i.destination ?? '',
  startDate: toDateInput(i.startDate), endDate: toDateInput(i.endDate), totalQuantity: String(i.totalQuantity), unit: i.unit,
  currency: i.currency, netPrice: String(i.netPrice), visibility: i.visibility, bookingMode: i.bookingMode,
  apiDistribution: i.apiDistribution, status: i.status, attributes: i.attributes ?? {}, images: i.images,
  inclusions: i.inclusions ?? '', exclusions: i.exclusions ?? '', cancellationPolicy: i.cancellationPolicy ?? '', terms: i.terms ?? '',
  selectedAgentIds: i.selectedAgents.map((a) => a.id),
  gstPercent: String(i.gstPercent ?? 0), useRateCalendar: i.useRateCalendar, rateCard: i.rateCard ?? null, pkg: i.package ?? null, bus: i.bus ?? null, visa: i.visa ?? null, cruise: i.cruise ?? null, hotel: i.hotel ?? null, fareBuckets: i.fareBuckets ?? [], event: i.event ?? null,
  advertiseDeal: i.advertiseDeal ?? true, allowPartnerChannels: i.allowPartnerChannels ?? false, feeFromBuyer: i.feeFromBuyer == null ? 'default' : i.feeFromBuyer ? 'buyer' : 'me', marketReferencePrice: i.marketReferencePrice != null ? String(i.marketReferencePrice) : '', marketReferenceSource: i.marketReferenceSource ?? '',
  purchaseCost: i.purchaseCost != null ? String(i.purchaseCost) : '', lowStockAlert: i.lowStockAlert != null ? String(i.lowStockAlert) : '',
  allMarkets: i.allMarkets, markets: i.markets, allowResale: i.allowResale, isResale: !!i.resale,
  agentPrice: i.prices.myAgent !== i.prices.mine ? String(i.prices.myAgent) : '',
  handshakePrice: i.prices.handshake !== i.prices.mine ? String(i.prices.handshake) : '',
  openPrice: i.prices.open !== i.prices.mine ? String(i.prices.open) : '',
  agentRule: { type: i.agentMarkupType, value: String(i.agentMarkup) },
  handshakeRule: { type: i.handshakeMarkupType, value: String(i.handshakeMarkup) },
  openRule: { type: i.openMarkupType, value: String(i.openMarkup) },
})

/** Converts the form's customer-type prices into the API's add-on rules. */
const usesRateCard = (f: FormState) => f.category === 'Car' && !!f.rateCard && !f.isResale
/** Cruise with sail dates: dates, stock, price and the cruise details come from the cruise editor. */
const usesCruise = (f: FormState) => (f.category === 'Cruise' && !!f.cruise && !f.isResale) || usesEvent(f)
/** Event with seating and shows: dates, stock, price and the event details come from the section designer. */
const usesEvent = (f: FormState) => f.category === 'Event' && !!f.event && !f.isResale
const cardFrom = (c: RateCardData) => Math.min(...c.options.map((o) => Number(o.price) || 0))

function tierPayload(f: FormState) {
  if (f.useRateCalendar || f.isResale || usesRateCard(f) || usesCruise(f)) {
    const r = (x: Rule) => ({ type: x.type, value: Number(x.value || 0) })
    const a = r(f.agentRule), h = r(f.handshakeRule), o = r(f.openRule)
    return { agentMarkupType: a.type, agentMarkup: a.value, handshakeMarkupType: h.type, handshakeMarkup: h.value, openMarkupType: o.type, openMarkup: o.value }
  }
  const base = Number(f.netPrice || 0)
  const add = (p: string) => (p === '' ? 0 : Number(p) - base)
  return { agentMarkupType: 'Fixed', agentMarkup: add(f.agentPrice), handshakeMarkupType: 'Fixed', handshakeMarkup: add(f.handshakePrice), openMarkupType: 'Fixed', openMarkup: add(f.openPrice) }
}

const VISIBILITY_OPTIONS: { value: Visibility; label: string; text: string; icon: typeof Lock; plan: PlanTier }[] = [
  { value: 'Private', label: 'Private', text: 'Use in-house only. Nobody else can see it.', icon: Lock, plan: 'BasicPlus' },
  { value: 'SelectedAgents', label: 'Selected agents', text: 'Only connected agents you pick.', icon: Users, plan: 'Premium' },
  { value: 'Marketplace', label: 'All agents', text: 'Every agent on the network sees it. Booking on request (handshake).', icon: Globe2, plan: 'PremiumPlus' },
]

export default function InventoryForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const copyFrom = params.get('from')
  const isEdit = !!id
  const { user } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [lowered, setLowered] = useState<{ from: Visibility; to: Visibility } | null>(null)
  const [f, setF] = useState<FormState>(() => ({ ...empty(), markets: [user?.marketCode ?? 'IN'], currency: user?.tradeCurrencies?.[0] ?? 'INR' }))
  const [loaded, setLoaded] = useState(!isEdit && !copyFrom)
  const [seatsOpen, setSeatsOpen] = useState(false)
  // The guide for the chosen product (header compass and "Guide me").
  // One step at a time (owner's boss, 10 Dec 2026: "inventory page looks messy"). Automated browsers and the guide see every step.
  const [showAll, setShowAll] = useState(() => { const v = localStorage.getItem('tg.inv.all'); return v === '1' ? true : v === '0' ? false : !!navigator.webdriver })
  const setAll = (v: boolean) => { localStorage.setItem('tg.inv.all', v ? '1' : '0'); setShowAll(v) }
  const [cur, setCur] = useState('product')
  const formRef = useRef<HTMLFormElement>(null)
  const startGuide = () => { setShowAll(true); window.setTimeout(() => void runTour(listingTour(f.category, CATEGORY_MAP[f.category].label, isEdit)), 80) }
  usePageGuide(startGuide)

  const sourceId = id ?? copyFrom
  const source = useQuery({ queryKey: ['inventory', 'one', sourceId], queryFn: () => api.get<Inventory>(`/inventory/${sourceId}`), enabled: !!sourceId })
  const agents = useQuery({ queryKey: ['selectable-agents'], queryFn: () => api.get<AgentSummary[]>('/inventory/selectable-agents') })

  useEffect(() => {
    if (source.data && !loaded) {
      const s = fromInventory(source.data)
      // Owner, 24 Nov 2026: "online / offline / request only need to allow all plan": a listing shared wider than the plan allows (e.g.
      // after a downgrade) is saved with the widest sharing the plan has, so any change, such as the booking mode, can always be saved.
      const r = planRank(user?.plan ?? 'Basic')
      // The server lowers it (to Selected agents = all connected agents, or Private when there are none); the form only says so.
      const tooWide = planRank(VISIBILITY_OPTIONS.find((o) => o.value === s.visibility)?.plan ?? 'BasicPlus') > r
      if (tooWide) setLowered({ from: s.visibility, to: r >= planRank('Premium') ? 'SelectedAgents' : 'Private' })
      if (s.apiDistribution && r < planRank('PremiumPlusApi')) s.apiDistribution = false
      setF(copyFrom ? { ...s, title: `${s.title} (copy)`, status: 'Active', isResale: false } : s)
      setLoaded(true)
    }
  }, [source.data, loaded, copyFrom])

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...f,
        totalQuantity: f.useRateCalendar ? 0 : usesEvent(f) ? Math.max(1, f.event!.sections.reduce((n, s) => n + sellable(s), 0) * f.event!.shows.length) : usesCruise(f) ? Math.max(1, f.cruise!.sailings.reduce((n, s) => n + s.fares.reduce((m, x) => m + (x.cabins || 0), 0), 0)) : Number(f.totalQuantity),
        netPrice: f.useRateCalendar ? 0 : usesRateCard(f) && f.rateCard!.options.length ? cardFrom(f.rateCard!) : Number(f.netPrice),
        rateCard: usesRateCard(f) ? f.rateCard : null,
        package: PACKAGE_CATS.includes(f.category) && !f.isResale ? f.pkg : null,
        bus: f.category === 'Bus' && !f.isResale ? f.bus : null,
        visa: f.category === 'Visa' && !f.isResale ? f.visa : null,
        cruise: f.category === 'Cruise' && usesCruise(f) ? f.cruise : null,
        hotel: f.category === 'Hotel' ? f.hotel : null,
        fareBuckets: usesBuckets(f) ? f.fareBuckets : null,
        ...(usesBuckets(f) && !f.useRateCalendar ? { totalQuantity: f.fareBuckets.reduce((n, b) => n + (Number(b.seats) || 0), 0), netPrice: Math.min(...f.fareBuckets.map((b) => Number(b.price) || 0)) } : {}),
        event: usesEvent(f) ? f.event : null,
        gstPercent: Number(f.gstPercent || 0),
        purchaseCost: f.purchaseCost === '' ? null : Number(f.purchaseCost),
        lowStockAlert: f.lowStockAlert === '' ? null : Number(f.lowStockAlert),
        marketReferencePrice: f.marketReferencePrice === '' ? null : Number(f.marketReferencePrice),
        feeFromBuyer: f.feeFromBuyer === 'default' ? null : f.feeFromBuyer === 'buyer',
        marketReferenceSource: f.marketReferenceSource || null,
        ...tierPayload(f),
        startDate: f.startDate || null,
        endDate: f.endDate || null,
        selectedAgentIds: f.visibility === 'SelectedAgents' ? f.selectedAgentIds : [],
        attributes: Object.fromEntries(Object.entries(f.attributes).filter(([, v]) => v !== '' && v != null)),
      }
      return isEdit ? api.put<Inventory>(`/inventory/${id}`, body) : api.post<Inventory>('/inventory', body)
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['inventory'] })
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
      // A new calendar listing has no dates yet: go straight to the calendar.
      nav(saved.useRateCalendar && (!isEdit || !source.data?.useRateCalendar) ? `/app/inventory/${saved.id}/rates` : '/app/inventory')
    },
  })

  const invalidSeen = useRef(false)
  // The checklist and the guide ask for a field that may be on another step.
  useEffect(() => {
    const on = (e: Event) => {
      const el = document.querySelector((e as CustomEvent<string>).detail)
      const box = el?.closest<HTMLElement>('[data-wiz]')
      if (box?.dataset.wiz) setCur(box.dataset.wiz)
    }
    window.addEventListener('tg-wiz-show', on)
    return () => window.removeEventListener('tg-wiz-show', on)
  }, [])
  if (!user) return null
  if (!loaded) return source.error ? <ErrorNote error={source.error} /> : <Spinner />

  const rank = planRank(user.plan)
  const def = CATEGORY_MAP[f.category]
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }))
  const setAttr = (k: string, v: string) => setF((s) => ({ ...s, attributes: { ...s.attributes, [k]: v } }))
  const changeCategory = (c: InventoryCategory) => setF((s) => ({ ...s, category: c, unit: CATEGORY_MAP[c].unit, attributes: {}, destination: CATEGORY_MAP[c].destination ? s.destination : '' }))

  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }
  const checks = checklist(f, def, { isEdit })
  const extra = usesRateCard(f) ? 'Rate card' : f.category === 'Visa' && !f.isResale ? 'Visa & documents' : f.category === 'Bus' && !f.isResale ? 'Seat map' : PACKAGE_CATS.includes(f.category) && !f.isResale ? 'Package page' : ''
  const steps: WizStep[] = [
    { id: 'product', label: 'Product', hint: def.label, icon: LayoutGrid },
    { id: 'basics', label: 'Basics', hint: 'Title, places, dates', icon: FileText },
    { id: 'details', label: 'Details', hint: `${def.label} facts`, icon: ListChecks },
    ...(extra ? [{ id: 'extra', label: extra, hint: 'What buyers see on the page', icon: extra === 'Rate card' ? Car : extra === 'Seat map' ? Bus : extra === 'Package page' ? BookOpen : Stamp }] : []),
    { id: 'stock', label: f.isResale ? 'Supply' : 'Stock & price', hint: 'Quantity and net price', icon: Boxes },
    { id: 'prices', label: 'Prices', hint: 'By customer type', icon: Tags },
    { id: 'photos', label: 'Photos', hint: 'Cover first', icon: ImagePlus },
    { id: 'policies', label: 'Policies', hint: 'Inclusions and rules', icon: ScrollText },
    { id: 'sharing', label: isEdit ? 'Sharing & save' : 'Sharing & publish', hint: 'Who sees it, how it books', icon: Send },
  ]
  const idx = Math.max(0, steps.findIndex((x) => x.id === cur))
  const wz = (id: string) => cx('space-y-6', !showAll && steps[idx].id !== id && 'hidden')
  const goTo = (id: string) => { setCur(id); window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 20) }
  const next = () => {
    const box = formRef.current?.querySelector(`[data-wiz="${steps[idx].id}"]`)
    const bad = box ? Array.from(box.querySelectorAll<HTMLInputElement>('input, select, textarea')).find((el) => !el.checkValidity()) : null
    if (bad) { bad.reportValidity(); return }
    goTo(steps[Math.min(steps.length - 1, idx + 1)].id)
  }
  // A required field on another step: open that step, then let the browser point at the field.
  const onInvalid = (e: FormEvent) => {
    if (showAll || invalidSeen.current) return
    const box = (e.target as HTMLElement).closest<HTMLElement>('[data-wiz]')
    if (!box?.dataset.wiz) return
    invalidSeen.current = true
    setCur(box.dataset.wiz)
    const el = e.target as HTMLInputElement
    window.setTimeout(() => { el.reportValidity?.(); invalidSeen.current = false }, 60)
  }

  return (
    <>
      <ListingHero title={isEdit ? 'Edit inventory' : 'Add inventory'} product={def.label} Icon={def.icon} checks={checks} onGuide={startGuide} />
      {isEdit && id ? <InvTabs listingId={Number(id)} rates={f.useRateCalendar && !f.isResale} /> : <InvTabs />}
      {isEdit && source.data && (
        <div className={cx('mb-4 rounded-lg border px-4 py-3 text-sm', source.data.trustHold ? 'border-red-200 bg-red-50 text-red-800' : source.data.contentScore >= 70 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900')}>
          <p><b>Listing {source.data.contentScore}% complete.</b>{source.data.trustHold && <> Not on the open network: {source.data.trustHoldReason}. Handshake buyers still see it. <Link to="/app/trust" className="underline">Trust & verification</Link></>}</p>
          {!!source.data.contentMissing?.length && <p className="mt-1 text-xs">Add: {source.data.contentMissing.join(', ')}.</p>}
        </div>
      )}
      {isEdit && id && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-4 py-3 text-sm">
          <span className="text-muted">Airline moved the flight, terminal changed or a departure is cancelled?</span>
          <ListingChangeButton inventoryId={Number(id)} />
          {!source.data?.resale && <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setSeatsOpen(true)} data-seats-open-edit>Seats: add / reduce / block</Button>}
        </div>
      )}
      {seatsOpen && id && <SeatsModal inventoryId={Number(id)} onClose={() => { setSeatsOpen(false); void source.refetch().then((r) => r.data && setF((s) => ({ ...s, totalQuantity: String(r.data!.totalQuantity), fareBuckets: r.data!.fareBuckets ?? s.fareBuckets }))) }} />}

      <form ref={formRef} onSubmit={submit} onInvalidCapture={onInvalid} className={cx('grid gap-6', !showAll && 'lg:grid-cols-[236px_minmax(0,1fr)]')} data-wizard={showAll ? 'all' : 'steps'}>
        {!showAll && <WizNav steps={steps} cur={cur} onGo={goTo} checks={checks} onAll={() => setAll(true)} />}
        <div className="min-w-0 space-y-6">
          {showAll && <p className="flex flex-wrap items-center gap-2 rounded-xl bg-paper px-4 py-2.5 text-sm text-muted">All steps on one page. <button type="button" className="font-semibold text-brand hover:underline" onClick={() => setAll(false)} data-wizard-steps>Show one step at a time</button></p>}
          <div data-wiz="product" className={wz('product')}>
          {/* Category */}
          <StepCard Icon={LayoutGrid} title="Product type" hint="Each product has its own form: pick it first." tour="inv-category">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {CATEGORIES.map((c) => (
                <button
                  type="button"
                  key={c.key}
                  disabled={isEdit}
                  onClick={() => changeCategory(c.key)}
                  aria-pressed={f.category === c.key}
                  className={cx('tg-cat relative flex items-center gap-2.5 rounded-xl border p-2.5 text-left text-xs font-semibold transition-all disabled:cursor-not-allowed',
                    f.category === c.key ? 'border-deep bg-deep text-white shadow-lift' : 'border-line bg-white text-ink hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-card', isEdit && f.category !== c.key && 'opacity-40')}
                >
                  <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-lg', f.category === c.key ? 'bg-accent text-deep' : 'bg-brand-light text-brand')}><c.icon className="size-4.5" /></span>
                  <span className="min-w-0 leading-tight">{c.label}</span>
                  {f.category === c.key && <CheckCircle2 className="absolute -top-1.5 -right-1.5 size-4.5 rounded-full bg-white text-emerald-600" />}
                </button>
              ))}
            </div>
          </StepCard>

          </div>
          <div data-wiz="basics" className={wz('basics')}>
          {/* Basic info */}
          <StepCard Icon={FileText} title="Basic information" hint="Title, places, dates and the story for the end customer." tour="inv-basic">
            <div className="space-y-4">
              <Tip text={TIPS[f.category]?.basic} />
              <Input label="Title" value={f.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} placeholder={titlePlaceholder(f.category)} />
              <div className="grid gap-4 sm:grid-cols-2">
                {def.origin && (def.origin.place
                  ? <PlaceInput mode={def.origin.place} label={def.origin.label} value={f.origin} onChange={(v) => set('origin', v)} placeholder={def.origin.placeholder} required />
                  : <Input label={def.origin.label} value={f.origin} onChange={(e) => set('origin', e.target.value)} placeholder={def.origin.placeholder} required />)}
                {def.destination && (def.destination.place
                  ? <PlaceInput mode={def.destination.place} label={def.destination.label} value={f.destination} onChange={(v) => set('destination', v)} placeholder={def.destination.placeholder} />
                  : <Input label={def.destination.label} value={f.destination} onChange={(e) => set('destination', e.target.value)} placeholder={def.destination.placeholder} />)}
                {!f.useRateCalendar && !f.isResale && !usesCruise(f) && <Input label={def.startLabel} type="date" min={!id || !f.startDate || f.startDate >= todayIso() ? todayIso() : undefined} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} required={f.category !== 'Visa'} />}
                {!f.useRateCalendar && !f.isResale && !usesCruise(f) && def.endLabel && <Input label={def.endLabel} type="date" min={f.startDate || todayIso()} value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />}
                {!f.isResale && <StopSaleField category={f.category} status={f.status} value={(f.attributes.stopSaleHours as string | undefined) ?? ''} onChange={(v) => setAttr('stopSaleHours', v)} />}
              </div>
              <Textarea label="Description" rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Highlight what makes this special for the end customer." />
            </div>
          </StepCard>

          </div>
          <div data-wiz="details" className={wz('details')}>
          {/* Category-specific */}
          <StepCard Icon={ListChecks} title={`${def.label} details`} hint="The facts buyers compare before they book." tour="inv-details">
            <Tip text={TIPS[f.category]?.details} />
            {f.category === 'Cruise' && !f.isResale && (
              <label data-tour="inv-cruise" className={cx('mb-4 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.cruise ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.cruise} onChange={(e) => setF((x) => ({ ...x, cruise: e.target.checked ? { ...newCruise(), line: x.attributes?.cruiseLine ?? '', ship: x.attributes?.shipName ?? '', embarkPort: x.origin } : null, useRateCalendar: e.target.checked ? false : x.useRateCalendar }))} />
                <span className="text-sm"><b>Full cruise page with sail dates and cabins</b><span className="block text-xs text-muted">Ship, day-by-day ports (arrive / depart, sea days, tips), cabin categories with photos, several sail dates with per-person fares (2 sharing, single, 3rd / 4th guest, child) and cabins for sale. Buyers pick a date, cabins and guests; cabins are held per sail date.</span></span>
              </label>
            )}
            {f.category === 'Event' && !f.isResale && (
              <label data-tour="inv-event" className={cx('mb-4 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.event ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.event} onChange={(e) => setF((x) => ({ ...x, event: e.target.checked ? { ...newEvent(), city: x.origin, venueName: x.destination || x.attributes?.venue || '' } : null, useRateCalendar: e.target.checked ? false : x.useRateCalendar }))} />
                <span className="text-sm"><b>Seating, shows and e-tickets</b><span className="block text-xs text-muted">Design the venue (seated rows, banquet tables, standing zones; templates for auditorium, hall, open ground and stadium), add shows, prices per section, early-bird and group offers. Buyers pick exact seats per show and get e-tickets with a QR code you scan at the gate.</span></span>
              </label>
            )}
            {usesEvent(f) ? <EventDesigner value={f.event!} onChange={(v) => set('event', v)} currency={f.currency} /> : usesCruise(f) ? <CruiseEditor value={f.cruise!} onChange={(v) => set('cruise', v)} currency={f.currency} /> : (
            <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {def.fields.map((field) => f.category === 'Airline' && !f.isResale && field.key === 'flightNumber'
                ? <FlightNumberField key={field.key} label={field.label} value={f.attributes[field.key] ?? ''} onChange={(v) => setAttr(field.key, v)} required={field.required} placeholder={field.placeholder}
                    origin={f.origin} destination={f.destination} attrs={f.attributes as Record<string, string>} setAttr={setAttr}
                    setPlace={(o, d) => setF((s) => ({ ...s, origin: o ?? s.origin, destination: d ?? s.destination }))} />
                : f.category === 'Airline' && !f.isResale && field.key === 'stops' && parseLegs(f.attributes.legs)
                  ? <Input key={field.key} label={field.label} value={f.attributes.stops ?? ''} readOnly hint="Set by the connections below." data-stops-readonly />
                : <AttrField key={field.key} field={field} value={f.attributes[field.key] ?? ''} onChange={(v) => setAttr(field.key, v)} />)}
            </div>
            {f.category === 'Airline' && !f.isResale && (
              <FlightHelper origin={f.origin} destination={f.destination} date={f.startDate} attrs={f.attributes as Record<string, string>} setAttr={setAttr}
                setPlace={(o, d) => setF((s) => ({ ...s, origin: o ?? s.origin, destination: d ?? s.destination }))} connections={!!parseLegs(f.attributes.legs)} />
            )}
            {/* Connecting flights (26 Nov 2026): up to 3 connections each way, layovers worked out from the airports' time zones. */}
            {f.category === 'Airline' && !f.isResale && (
              <ConnectionsEditor dir="out" origin={f.origin} destination={f.destination} date={f.startDate} attrs={f.attributes as Record<string, string>} setAttr={setAttr} />
            )}
            {f.category === 'Airline' && !f.isResale && f.attributes.tripType === 'Round trip' && (
              <ConnectionsEditor dir="back" origin={f.origin} destination={f.destination} date={f.endDate || f.startDate} attrs={f.attributes as Record<string, string>} setAttr={setAttr} />
            )}
            {def.fields.some((x) => x.key === 'latitude') && (
              <FindOnMap address={[f.attributes.hotelName, f.attributes.address, f.attributes.location, f.origin].filter(Boolean).join(', ')}
                lat={f.attributes.latitude ?? ''} lng={f.attributes.longitude ?? ''} onFound={(la, lo) => { setAttr('latitude', String(la)); setAttr('longitude', String(lo)) }} />
            )}
            {/* Insurance: price per traveller by trip length × age; rail: pass options by traveller type (25 Nov 2026). The lowest price is the "from" price. */}
            {f.category === 'Insurance' && !f.isResale && (
              <InsuranceRatesEditor value={readRates(f.attributes.insuranceRates)} currency={f.currency}
                onChange={(v) => { setAttr('insuranceRates', JSON.stringify(v)); const min = Math.min(...v.prices.flat().filter((p) => p > 0)); if (Number.isFinite(min)) set('netPrice', String(min)) }} />
            )}
            {/* Charter: per trip / hour / day, guests, extras (25 Nov 2026). The listing price is the rate. */}
            {f.category === 'Charter' && !f.isResale && (
              <CharterTermsEditor value={readCharterTerms(f.attributes.charter)} currency={f.currency} onChange={(v) => setAttr('charter', JSON.stringify(v))} />
            )}
            {f.category === 'Rail' && !f.isResale && (
              <RailOptionsEditor value={readRail<RailOpt>(f.attributes.railOptions)} currency={f.currency}
                onChange={(v) => { setAttr('railOptions', v.length ? JSON.stringify(v) : ''); const min = Math.min(...v.map((o) => o.adult).filter((p) => p > 0)); if (Number.isFinite(min)) set('netPrice', String(min)) }} />
            )}
            </>
            )}
          </StepCard>

          {/* Pricing */}
          </div>
          <div data-wiz="stock" className={wz('stock')}>
          {f.isResale && source.data?.resale ? (
            <StepCard Icon={Boxes} title="Supply (resale)" hint="What you take from your supplier.">
              <div className="grid gap-3 sm:grid-cols-3">
                <div><p className="label">Supplier</p><p className="font-semibold">{source.data.resale.supplierName}</p><p className="text-xs text-muted">{source.data.resale.chainDepth > 1 ? `${source.data.resale.chainDepth} levels up the chain` : 'Direct supplier'}</p></div>
                <div><p className="label">Your cost now</p><p className="font-semibold">{source.data.resale.costPrice != null ? money(source.data.resale.costPrice, f.currency) : '—'}</p><p className="text-xs text-muted">per {f.unit}{f.useRateCalendar ? ' (lowest date)' : ''}</p></div>
                <div><p className="label">Exchange rate</p><p className="font-semibold">1 {source.data.resale.sourceCurrency} = {source.data.resale.fxRate} {f.currency}</p><p className="text-xs text-muted">Available: {source.data.availableQuantity}</p></div>
              </div>
              {!source.data.resale.chainOk && <div className="mt-3"><Notice tone="amber">The supply chain is broken (a handshake was removed, or the supplier stopped resale). This listing is hidden from buyers until it's fixed.</Notice></div>}
              <p className="mt-3 text-xs text-muted">Stock, dates and cost come live from your supplier. Set your prices for each customer type below.</p>
            </StepCard>
          ) : (
          <StepCard Icon={Boxes} title="Stock & net price" hint="How many you sell and your own net price." tour="inv-stock">
            <Tip text={TIPS[f.category]?.stock} />
            {f.category === 'Car' && !f.isResale && (
              <label data-tour="inv-ratecard-toggle" className={cx('mb-3 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.rateCard ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.rateCard} onChange={(e) => setF((x) => ({ ...x, rateCard: e.target.checked ? { options: [], extras: [] } : null, useRateCalendar: e.target.checked ? false : x.useRateCalendar }))} />
                <span><span className="block text-sm font-semibold">Rate card (transfers, hourly hire, tours, extras)</span>
                  <span className="text-xs text-muted">Price each service: airport/station transfers by zone, full/half day, tours, day trips, and extras like meet &amp; assist. Buyers pick one and the price is worked out for them.</span></span>
              </label>
            )}
            {f.category === 'Hotel' && !f.isResale && (
              <div data-tour="inv-hotel" className={cx('mb-4 rounded-lg border p-3', f.hotel ? 'border-brand bg-brand-light/40' : 'border-line')}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 accent-brand" checked={!!f.hotel} onChange={(e) => set('hotel', e.target.checked ? newHotelRooms() : null)} />
                  <span className="text-sm"><b>Room prices by occupancy</b><span className="block text-xs text-muted">Single, double (the price below), extra adult, child with or without extra bed. Buyers book room by room with adults and children.</span></span>
                </label>
                {f.hotel && <div className="mt-3"><HotelRoomsEditor value={f.hotel} onChange={(v) => set('hotel', v)} currency={f.currency} /></div>}
              </div>
            )}
            {f.category === 'Airline' && !f.isResale && (
              <div data-tour="inv-buckets" className={cx('mb-4 rounded-lg border p-3', f.fareBuckets.length ? 'border-brand bg-brand-light/40' : 'border-line')}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 accent-brand" checked={f.fareBuckets.length > 0}
                    onChange={(e) => setF((x) => ({ ...x, fareBuckets: e.target.checked ? [{ id: '', name: 'Saver', seats: Number(x.totalQuantity) || 20, price: x.useRateCalendar ? 0 : Number(x.netPrice) || 0, pnr: x.attributes?.pnr ?? '' }] : [] }))} />
                  <span className="text-sm"><b>Fare buckets (seats at different prices)</b><span className="block text-xs text-muted">E.g. 50 seats: 20 at one price, 20 at a higher price and the last 10 higher still. Buyers always get the cheapest open bucket; when it is sold out the price moves up.</span></span>
                </label>
                {f.fareBuckets.length > 0 && <div className="mt-3"><FareBucketsEditor value={f.fareBuckets} onChange={(v) => set('fareBuckets', v)} currency={f.currency} steps={f.useRateCalendar} /></div>}
              </div>
            )}
            {usesEvent(f) ? <p className="mb-3 text-sm text-muted">Shows, seats and section prices are set in the event details above. The listing price is the cheapest section.</p> : usesCruise(f) && <p className="mb-3 text-sm text-muted">Sail dates, cabins for sale and fares are set in the cruise details above. The listing price is the cheapest cabin for 2.</p>}
            <label data-tour="inv-calendar" className={cx('mb-4 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.useRateCalendar ? 'border-brand bg-brand-light' : 'border-line', (usesRateCard(f) || usesCruise(f)) && 'hidden')}>
              <input type="checkbox" className="mt-1 accent-brand" checked={f.useRateCalendar} onChange={(e) => { const on = e.target.checked; setF((x) => {
                // Fare buckets: prices become steps over the date's fare (and back), e.g. 16,500 / 17,900 → +0 / +1,400.
                if (!x.fareBuckets.length) return { ...x, useRateCalendar: on }
                const base = on ? Math.min(...x.fareBuckets.map((b) => Number(b.price) || 0)) : Number(x.netPrice) || 0
                return { ...x, useRateCalendar: on, netPrice: on ? String(base) : x.netPrice, fareBuckets: x.fareBuckets.map((b) => ({ ...b, price: on ? Math.max(0, (Number(b.price) || 0) - base) : (Number(b.price) || 0) + base })) }
              }) }} />
              <span>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><CalendarDays className="size-4" /> Date-wise rates (rate calendar)</span>
                <span className="text-xs text-muted">Set a different price and {f.unit} count for each date, e.g. series fares on several departure dates or hotel night rates with weekend pricing.{def.key === 'Hotel' || def.key === 'Car' ? ` Buyers book a range of ${def.key === 'Car' ? 'days' : 'nights'}.` : ''}</span>
              </span>
            </label>
            <div className="grid gap-4 sm:grid-cols-5">
              {!f.useRateCalendar && !usesCruise(f) && !usesBuckets(f) && <Input label="Total quantity" type="number" min={1} value={f.totalQuantity} onChange={(e) => set('totalQuantity', e.target.value)} required hint={source.data?.blockedQuantity ? `+ ${source.data.blockedQuantity} blocked (Seats button)` : isEdit ? 'Or use the Seats button above' : undefined} />}
              <Input label="Unit" value={f.unit} onChange={(e) => set('unit', e.target.value)} required />
              <Select label="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value)}>
                {Array.from(new Set([...(user.tradeCurrencies ?? []), f.currency])).map((c) => <option key={c}>{c}</option>)}
              </Select>
              {!f.useRateCalendar && !usesRateCard(f) && !usesCruise(f) && !usesBuckets(f) && <Input label={`Net price / ${f.unit}${def.key === 'Hotel' ? ' / night' : def.key === 'Car' ? ' / day' : ''}`} type="number" min={0} step="0.01" value={f.netPrice} onChange={(e) => set('netPrice', e.target.value)} required
                hint={f.netPrice.trim() !== '' && Number(f.netPrice) === 0 ? (f.visibility === 'Private' ? 'Price 0: no price shown (e.g. booked on your own website from a mini-site).' : 'Price 0 can be booked for free: keep it Private (Sharing) or enter a price.') : undefined} />}
              <Input label="GST % (included)" type="number" min={0} max={28} step="0.01" value={f.gstPercent} onChange={(e) => set('gstPercent', e.target.value)} hint="For the invoice" />
            </div>
            <p className="mt-3 text-xs text-muted">
              {f.useRateCalendar
                ? isEdit && source.data?.useRateCalendar ? <>Base prices and stock per date are managed on the <Link to={`/app/inventory/${id}/rates`} className="font-semibold text-brand underline">rate calendar</Link>.</> : 'After you save, you will set base prices and stock per date on the rate calendar.'
                : 'Net price = your own (Mine) price. Set the price for each customer type below.'}
            </p>
            <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Input label={`Purchase cost / ${f.unit}${f.useRateCalendar && (def.key === 'Hotel' || def.key === 'Car') ? (def.key === 'Car' ? ' / day' : ' / night') : ''} (private)`} type="number" min={0} step="0.01"
                value={f.purchaseCost} onChange={(e) => set('purchaseCost', e.target.value)}
                hint="What you paid the airline, hotel or supplier. Only you see it; it powers the break-even chart." />
              <Input label={f.useRateCalendar ? 'Low-stock alert at (per date)' : 'Low-stock alert at'} type="number" min={0} step="1"
                value={f.lowStockAlert} onChange={(e) => set('lowStockAlert', e.target.value)}
                placeholder="Automatic (20%)"
                hint={`Alert me when ${f.unit}s left fall to this number. Blank = 20% of stock, 0 = no alerts.`} />
            </div>
          </StepCard>
          )}

          </div>
          <div data-wiz="extra" className={wz('extra')}>
          {usesRateCard(f) && (
            <StepCard Icon={Car} title="Rate card" hint="Services, extras, transfers and km prices." tour="inv-ratecard">
              <p className="mb-4 text-sm text-muted">Your own prices per {f.unit} in {f.currency}. The prices for each customer type below add the same amount or % to every service. The cheapest service is shown as the "from" price.</p>
              <RateCardEditor value={f.rateCard!} onChange={(v) => set('rateCard', v)} currency={f.currency} />
            </StepCard>
          )}

          {f.category === 'Visa' && !f.isResale && (
            <StepCard Icon={Stamp} title="Visa product and documents" hint="Fees, processing and the documents checklist." tour="inv-visa">
              <label className={cx('mb-3 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.visa ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.visa} onChange={(e) => set('visa', e.target.checked ? { ...newVisa(), country: f.attributes?.country ?? f.origin ?? '' } : null)} />
                <span className="text-sm"><b>Full visa product with application tracking</b><span className="block text-xs text-muted">Fees per adult / child, express service, the documents checklist and policies. After booking, each traveller gets a tracker: documents, embassy steps, e-visa delivery.</span></span>
              </label>
              {f.visa && <VisaEditor value={f.visa} onChange={(v) => set('visa', v)} currency={f.currency} />}
            </StepCard>
          )}

          {f.category === 'Bus' && !f.isResale && (
            <StepCard Icon={Bus} title="Seat map, boarding and dropping" hint="Draw the bus and its stops." tour="inv-bus">
              <label className={cx('mb-3 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.bus ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.bus} onChange={(e) => set('bus', e.target.checked ? newBus(f.attributes?.busType?.includes('Seater') ? '2+2 Seater' : '2+1 Sleeper', f.attributes?.busType?.includes('Seater') ? 10 : 6) : null)} />
                <span className="text-sm"><b>Sell with a seat map</b><span className="block text-xs text-muted">Buyers pick exact seats per date (lower / upper, sleeper / seater, ladies seats), a boarding and a dropping point. Seats are held per date.</span></span>
              </label>
              {f.bus && <BusLayoutEditor value={f.bus} onChange={(v) => set('bus', v)} currency={f.currency} />}
            </StepCard>
          )}

          {PACKAGE_CATS.includes(f.category) && !f.isResale && (
            <StepCard Icon={BookOpen} title="Package page" hint="Itinerary, hotels, choices, add-ons and payments." tour="inv-package" action={f.pkg ? <Button type="button" size="sm" variant="ghost" onClick={() => void runTour(packageTour())} data-guide-package><Compass className="size-4" /> Guide: package page</Button> : undefined}>
              <label className={cx('mb-3 flex cursor-pointer items-start gap-3 rounded-lg border p-3', f.pkg ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-1 accent-brand" checked={!!f.pkg} onChange={(e) => set('pkg', e.target.checked ? emptyPackage() : null)} />
                <span className="text-sm"><b>Build a full package page</b><span className="block text-xs text-muted">Quick facts, day-by-day itinerary, optional add-ons with a live total, FAQs and good-to-know. Buyers see it on the listing.</span></span>
              </label>
              {f.pkg && <PackageBuilder value={f.pkg} onChange={(v) => set('pkg', v)} currency={f.currency} light={f.category !== 'Holidays'} currencies={user?.tradeCurrencies ?? []} onCurrency={(c) => set('currency', c)} />}
            </StepCard>
          )}

          </div>
          <div data-wiz="prices" className={wz('prices')}>
          <StepCard Icon={Tags} title="Price by customer type" hint="Mine, My agent, Handshake and Open prices." tour="inv-prices">
            <CustomerPricing f={f} set={set} unit={f.unit} currency={f.currency} />
          </StepCard>

          {/* Images */}
          {!f.isResale && (
            <StepCard Icon={TrendingDown} title="Market price check" hint="Compare with the price buyers see elsewhere." tour="inv-market">
              {isEdit && <MarketCheck id={id!} currency={f.currency} />}
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Input label={`Market price / ${f.unit} you've seen (optional)`} type="number" min={0} step="0.01" value={f.marketReferencePrice}
                  onChange={(e) => set('marketReferencePrice', e.target.value)}
                  hint="Used when there's no current price-API check (or no API for this product)." />
                <Input label="Where you saw it" value={f.marketReferenceSource} onChange={(e) => set('marketReferenceSource', e.target.value)} placeholder="e.g. MakeMyTrip, Booking.com" maxLength={60} />
              </div>
            </StepCard>
          )}

          </div>
          <div data-wiz="photos" className={wz('photos')}>
          <StepCard Icon={ImagePlus} title="Photos" hint="Listings with good photos get more requests." tour="inv-photos">
            <ImageUploader images={f.images} onChange={(imgs) => set('images', imgs)} />
          </StepCard>

          {/* Policies */}
          </div>
          <div data-wiz="policies" className={wz('policies')}>
          <StepCard Icon={ScrollText} title="Inclusions & policies" hint="What is included, what is not, and the rules." tour="inv-policies">
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea label="Inclusions" hint="One per line" value={f.inclusions} onChange={(e) => set('inclusions', e.target.value)} />
              <Textarea label="Exclusions" hint="One per line" value={f.exclusions} onChange={(e) => set('exclusions', e.target.value)} />
              <Textarea label="Cancellation policy" value={f.cancellationPolicy} onChange={(e) => set('cancellationPolicy', e.target.value)} />
              <Textarea label="Terms" value={f.terms} onChange={(e) => set('terms', e.target.value)} />
            </div>
            {/* Travellers' documents (26 Nov 2026): the seller's own setting; resale listings follow the supplier's listing. */}
            <div className="mt-4 border-t border-line pt-4">
              {f.isResale
                ? <p className="text-xs text-muted" data-doc-setting="resale">Travellers' documents follow your supplier's listing.</p>
                : <DocRuleEditor category={f.category} origin={f.origin} destination={f.destination} packageType={f.pkg?.packageType ?? null}
                    places={(f.pkg?.destinations ?? []).map((d) => d.city).filter(Boolean)} value={(f.attributes.docRule as string | undefined) ?? ''} onChange={(v) => setAttr('docRule', v)} />}
            </div>
            {/* Before-travel checklist (3 Dec 2026): product default, the seller's own items or none; resale listings follow the supplier's. */}
            {!f.isResale && (
              <div className="mt-4 border-t border-line pt-4" data-tour="inv-tripchecks">
                <TripCheckEditor category={f.category} value={(f.attributes.tripChecks as string | undefined) ?? ''} onChange={(v) => setAttr('tripChecks', v)} />
              </div>
            )}
          </StepCard>
          </div>

          {/* Sharing, booking mode and the review (last step) */}
          <div data-wiz="sharing" className={wz('sharing')}>
          <div className="grid items-start gap-6 xl:grid-cols-2">
          <div className="space-y-6">
          <StepCard Icon={Eye} title="Who can see it" tour="inv-sharing">
            {lowered && (
              <p className="mb-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900" data-sharing-lowered>
                Your plan ({user.plan.replace(/([a-z])([A-Z])/g, '$1 $2')}) doesn't include <b>{VISIBILITY_OPTIONS.find((o) => o.value === lowered.from)?.label}</b> sharing, so this listing is saved as {lowered.to === 'SelectedAgents' && (agents.data?.length ?? 0) > 0 ? <><b>Selected agents</b> (your {agents.data!.length} connected agent{agents.data!.length === 1 ? '' : 's'})</> : <b>Private</b>}. Everything else, like the booking mode, saves as usual. <Link to="/app/plans" className="font-semibold underline">Plans</Link>
              </p>
            )}
            <div className="space-y-2">
              {VISIBILITY_OPTIONS.map((o) => {
                const locked = rank < planRank(o.plan)
                return (
                  <label key={o.value} className={cx('flex cursor-pointer gap-3 rounded-lg border p-3', f.visibility === o.value ? 'border-brand bg-brand-light' : 'border-line', locked && 'cursor-not-allowed opacity-55')}>
                    <input type="radio" name="vis" className="mt-1 accent-brand" disabled={locked} checked={f.visibility === o.value} onChange={() => set('visibility', o.value)} />
                    <div>
                      <p className="flex items-center gap-1.5 text-sm font-semibold"><o.icon className="size-4" /> {o.label} {locked && <Lock className="size-3.5 text-muted" />}</p>
                      <p className="text-xs text-muted">{o.text}</p>
                      {locked && <p className="mt-0.5 text-xs font-semibold text-accent">Needs {PLAN_NAMES[o.plan]}</p>}
                    </div>
                  </label>
                )
              })}

              <label className={cx('flex cursor-pointer gap-3 rounded-lg border p-3', f.apiDistribution ? 'border-accent bg-accent-light' : 'border-line', (rank < 5 || f.isResale) && 'cursor-not-allowed opacity-55')}>
                <input type="checkbox" className="mt-1 accent-accent" disabled={rank < 5 || f.isResale} checked={f.apiDistribution} onChange={(e) => set('apiDistribution', e.target.checked)} />
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-semibold"><Code2 className="size-4" /> API distribution {rank < 5 && <Lock className="size-3.5 text-muted" />}</p>
                  <p className="text-xs text-muted">Also publish to other portals through your API.</p>
                  {rank < 5 && <p className="mt-0.5 text-xs font-semibold text-accent">Needs Premium Plus API</p>}
                </div>
              </label>
              {rank < 5 && <Link to="/app/plans" className="block text-center text-xs font-semibold text-brand hover:underline">Compare plans</Link>}
            </div>

            {f.visibility === 'Marketplace' && (
              <div className="mt-4 space-y-2 border-t border-line pt-4">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" className="accent-brand" checked={f.allMarkets} onChange={(e) => set('allMarkets', e.target.checked)} /> 🌐 All markets
                </label>
                {!f.allMarkets && <MarketPicker value={f.markets} onChange={(v) => set('markets', v)} />}
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1 accent-brand" checked={f.advertiseDeal} onChange={(e) => set('advertiseDeal', e.target.checked)} />
                  <span><span className="flex items-center gap-1.5 font-semibold"><BadgePercent className="size-4 text-accent" /> Advertise in lowest-fare deals</span>
                    <span className="text-xs text-muted">If it's the lowest offer on its route, show it in the deals on the website and the network (at your Open price).</span></span>
                </label>
              </div>
            )}
            {f.visibility !== 'Private' && (
              <div className="mt-4 border-t border-line pt-4">
                <label className="label" htmlFor="fee-from-buyer">MP4 platform fee on sales of this listing</label>
                <select id="fee-from-buyer" className="input" value={f.feeFromBuyer} onChange={(e) => set('feeFromBuyer', e.target.value as FormState['feeFromBuyer'])}>
                  <option value="default">Use my default (Platform fees page)</option>
                  <option value="buyer">Collect it from the buyer (separate line in the booking)</option>
                  <option value="me">I pay it (on my monthly bill)</option>
                </select>
                <p className="mt-1 text-xs text-muted">Either way the fee is on your monthly bill. When the buyer pays it, they see it as its own line and you pass on what you collected.</p>
              </div>
            )}

            <label className="mt-4 flex cursor-pointer gap-3 rounded-lg border border-line p-3">
              <input type="checkbox" className="mt-1 accent-brand" checked={f.allowResale} onChange={(e) => set('allowResale', e.target.checked)} />
              <div>
                <p className="flex items-center gap-1.5 text-sm font-semibold"><Repeat className="size-4" /> Allow resale</p>
                <p className="text-xs text-muted">Connected agents on Premium or higher can resell this to their own buyers, in their market and currency. You still see them as your buyer.</p>
              </div>
            </label>

            {!f.isResale && (
              <label className="mt-3 flex cursor-pointer gap-3 rounded-lg border border-line p-3">
                <input type="checkbox" className="mt-1 accent-brand" checked={f.allowPartnerChannels} onChange={(e) => set('allowPartnerChannels', e.target.checked)} />
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-semibold"><Globe2 className="size-4" /> Allow in partner portals &amp; API</p>
                  <p className="text-xs text-muted">Agents connected to you can sell this on their own websites and through partner APIs, under their brand. Their customers' bookings reach you as their purchases on credit. Your own portal and API partners can sell it too.</p>
                </div>
              </label>
            )}

            {f.visibility === 'SelectedAgents' && (
              <div className="mt-4 border-t border-line pt-4">
                <p className="label">Share with</p>
                {agents.isLoading ? <Spinner /> : !agents.data?.length ? (
                  <Notice tone="amber">You have no connected buyers yet. <Link to="/app/network" className="font-semibold underline">Invite agents</Link> first.</Notice>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {agents.data.map((a) => (
                      <label key={a.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-paper">
                        <input
                          type="checkbox"
                          className="accent-brand"
                          checked={f.selectedAgentIds.includes(a.id)}
                          onChange={(e) => set('selectedAgentIds', e.target.checked ? [...f.selectedAgentIds, a.id] : f.selectedAgentIds.filter((x) => x !== a.id))}
                        />
                        <span className="flex-1">{a.agencyName}<span className="block text-xs text-muted">{a.city}</span></span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </StepCard>

          </div>
          <div className="space-y-6">
          <StepCard Icon={Zap} title="Booking confirmation" tour="inv-mode">
            <div className="grid gap-2">
              {([['Online', 'Online', Zap, 'Goes live at once. Handshake buyers book on credit; others pay your own Razorpay / Paytm or payment link.'], ['RequestOnly', 'Request only', MessageSquareReply, 'No money taken. You accept, counter with a new price, or decline.'], ['Offline', 'Offline', Clock, 'Handshake request; you confirm and send your payment link.']] as const).map(([v, l, Icon, t]) => (
                <button type="button" key={v} onClick={() => set('bookingMode', v)} className={cx('rounded-lg border p-3 text-left', f.bookingMode === v ? 'border-brand bg-brand-light' : 'border-line')}>
                  <p className="flex items-center gap-1 text-sm font-semibold"><Icon className="size-4" /> {l}</p>
                  <p className="mt-1 text-[11px] leading-4 text-muted">{t}</p>
                </button>
              ))}
            </div>
            <Select label="Status" className="mt-4" value={f.status} onChange={(e) => set('status', e.target.value as InventoryStatus)}>
              <option value="Active">Active</option>
              <option value="Paused">Paused</option>
              <option value="Draft">Draft</option>
            </Select>
          </StepCard>

          <ListingChecklist items={checks} />
          </div>
          </div>
          </div>

          <ErrorNote error={save.error} />
          <WizFooter steps={steps} cur={cur} showAll={showAll} isEdit={isEdit} saving={save.isPending} onBack={() => goTo(steps[Math.max(0, idx - 1)].id)} onNext={next} />
        </div>
      </form>
    </>
  )
}

const TIERS = [
  { key: 'agent', label: 'My agent', hint: 'Agents you already know (marked "My agent")' },
  { key: 'handshake', label: 'Handshake', hint: 'Agents connected through Marketplace4Travel' },
  { key: 'open', label: 'Open network', hint: 'Unknown agents booking open stock' },
] as const

function CustomerPricing({ f, set, unit, currency }: { f: FormState; set: <K extends keyof FormState>(k: K, v: FormState[K]) => void; unit: string; currency: string }) {
  const base = Number(f.netPrice || 0)
  if (f.useRateCalendar || f.isResale || usesRateCard(f) || usesCruise(f)) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">{usesEvent(f) ? 'Each section price is your own (Mine) price per ticket (offers come off it).' : usesCruise(f) ? 'Each cruise fare (per person, single, 3rd / 4th guest, child) is your own (Mine) price; port charges and gratuities are added at cost.' : usesRateCard(f) ? 'Each service price on the rate card is your own (Mine) price.' : f.isResale ? 'Your cost from the supplier is your own (Mine) price.' : "Each date's base price on the rate calendar is your own (Mine) price."} Add an amount or % for each customer type. Example: base ₹8,900 + ₹600 = ₹9,500 for Handshake agents.</p>
        {TIERS.map((t) => {
          const rule = f[`${t.key}Rule` as const]
          const setRule = (r: Rule) => set(`${t.key}Rule` as const, r)
          return (
            <div key={t.key} className="grid items-end gap-2 sm:grid-cols-[1fr_130px_140px]">
              <div><p className="text-sm font-semibold">{t.label}</p><p className="text-xs text-muted">{t.hint}</p></div>
              <Select aria-label={`${t.label} type`} value={rule.type} onChange={(e) => setRule({ ...rule, type: e.target.value as MarkupType })}>
                <option value="Fixed">+ {currency}</option>
                <option value="Percent">+ %</option>
              </Select>
              <Input aria-label={`${t.label} amount`} type="number" step="0.01" value={rule.value} onChange={(e) => setRule({ ...rule, value: e.target.value })} />
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <div className="grid items-center gap-2 rounded-lg bg-paper p-3 sm:grid-cols-[minmax(0,1fr)_200px]">
        <div><p className="text-sm font-semibold">Mine</p><p className="text-xs text-muted">Your own price, used for your in-house bookings</p></div>
        <p className="text-lg font-bold text-brand sm:text-right">{f.netPrice ? money(base, currency) : '—'} <span className="text-xs font-normal text-muted">/ {unit}</span></p>
      </div>
      {TIERS.map((t) => {
        const key = `${t.key}Price` as const
        const v = f[key]
        const diff = v === '' ? 0 : Number(v) - base
        return (
          <div key={t.key} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div><p className="text-sm font-semibold">{t.label}</p><p className="text-xs text-muted">{t.hint}</p></div>
            <div>
              <Input aria-label={`${t.label} price`} type="number" min={0} step="0.01" placeholder={f.netPrice ? `${base} (same as mine)` : 'Same as mine'} value={v} onChange={(e) => set(key, e.target.value)} />
              {v !== '' && base > 0 && <p className={cx('mt-0.5 text-right text-xs', diff >= 0 ? 'text-emerald-700' : 'text-red-600')}>{diff >= 0 ? '+' : '−'}{money(Math.abs(diff), currency)} ({((diff / base) * 100).toFixed(1)}%)</p>}
            </div>
          </div>
        )
      })}
      <p className="text-xs text-muted">Leave a price empty to use your own price. You can also add an extra markup for one particular agent on the Handshakes page.</p>
    </div>
  )
}

/** Address → map position with Google (Keys & Gateways → Google Maps), and a map preview with the pin. */
function FindOnMap({ address, lat, lng, onFound }: { address: string; lat: string; lng: string; onFound: (lat: number, lng: number) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [found, setFound] = useState<string | null>(null)
  const la = Number(lat), lo = Number(lng)
  const has = lat !== '' && lng !== '' && Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180
  const find = async () => {
    setBusy(true); setError(null); setFound(null)
    try { const r = await api.get<{ lat: number; lng: number; address: string }>(`/places/geocode?address=${encodeURIComponent(address)}`); onFound(r.lat, r.lng); setFound(r.address) }
    catch (e) { setError(e) } finally { setBusy(false) }
  }
  return (
    <div className="mt-4 space-y-2 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" loading={busy} disabled={address.trim().length < 3} onClick={() => void find()}><MapPin className="size-4" /> Find on map</Button>
        <span className="text-xs text-muted">{address.trim().length < 3 ? 'Type the address (and area / city) above first.' : `Looks up: ${address}`}</span>
      </div>
      {found && <p className="text-xs text-emerald-700">Found: {found}. Check the pin below; adjust the latitude / longitude if needed.</p>}
      <ErrorNote error={error} />
      {has && <LocationMap lat={la} lng={lo} />}
    </div>
  )
}

function AttrField({ field, value, onChange }: { field: FieldDef; value: string; onChange: (v: string) => void }) {
  if (field.type === 'select') {
    return (
      <Select label={field.label} value={value} onChange={(e) => onChange(e.target.value)} required={field.required}>
        <option value="">Select…</option>
        {field.options!.map((o) => <option key={o} value={o}>{field.optionLabels?.[o] ?? o}</option>)}
      </Select>
    )
  }
  if (field.type === 'multiselect') {
    const picked = value.split(',').map((s) => s.trim()).filter(Boolean)
    const extra = picked.filter((p) => !field.options!.includes(p)) // older free-text values are kept
    const toggle = (o: string) => onChange((picked.includes(o) ? picked.filter((p) => p !== o) : [...picked, o]).join(', '))
    return (
      <div className="sm:col-span-2 lg:col-span-3">
        <span className="label">{field.label} <span className="font-normal normal-case">· {picked.length} selected</span></span>
        <div className="flex flex-wrap gap-2">
          {[...field.options!, ...extra].map((o) => (
            <button type="button" key={o} onClick={() => toggle(o)} aria-pressed={picked.includes(o)}
              className={cx('rounded-full border px-3 py-1 text-xs font-semibold', picked.includes(o) ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white text-ink hover:border-brand/50')}>{o}</button>
          ))}
        </div>
      </div>
    )
  }
  if (field.type === 'themes') return <ThemePicker label={field.label} value={value} onChange={onChange} />
  if (field.type === 'country') return <PlaceInput mode="country" label={field.label} value={value} onChange={onChange} placeholder={field.placeholder} required={field.required} />
  if (field.type === 'textarea') {
    return <Textarea label={field.label} className="sm:col-span-2 lg:col-span-3" value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} required={field.required} />
  }
  return <Input label={field.label} type={field.type ?? 'text'} step={field.type === 'number' ? 'any' : undefined} value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} required={field.required} list={field.list} autoComplete={field.list ? 'off' : undefined} />
}

function ImageUploader({ images, onChange }: { images: string[]; onChange: (imgs: string[]) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const picMb = useUploadMb('pictures')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [url, setUrl] = useState('')

  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true); setError(null)
    try {
      const urls: string[] = []
      for (const file of Array.from(files).slice(0, 10 - images.length)) urls.push((await api.upload(file)).url)
      onChange([...images, ...urls])
    } catch (e) { setError(e) } finally { setBusy(false); if (ref.current) ref.current.value = '' }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {images.map((src, i) => (
          <div key={src} className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-line">
            <img src={src} alt="" className="h-full w-full object-cover" />
            {i === 0 && <span className="absolute bottom-1 left-1 rounded bg-ink/70 px-1.5 text-[10px] font-semibold text-white">Cover</span>}
            <button type="button" onClick={() => onChange(images.filter((x) => x !== src))} className="absolute top-1 right-1 rounded-full bg-white/90 p-0.5 text-red-600 shadow" aria-label="Remove image"><X className="size-3.5" /></button>
          </div>
        ))}
        {images.length < 10 && (
          <button type="button" onClick={() => ref.current?.click()} disabled={busy} className="flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line text-xs text-muted hover:border-brand hover:text-brand">
            <ImagePlus className="size-6" /> {busy ? 'Uploading…' : 'Upload'}
          </button>
        )}
      </div>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={(e) => void upload(e.target.files)} />
      <div className="flex gap-2">
        <input className="input" placeholder="…or paste an image URL" value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button type="button" variant="outline" disabled={!/^https?:\/\//.test(url) || images.length >= 10} onClick={() => { onChange([...images, url]); setUrl('') }}>Add</Button>
      </div>
      <p className="text-xs text-muted">Up to 10 images, {picMb} MB each. The first image is the cover.</p>
      <ErrorNote error={error} />
    </div>
  )
}

function titlePlaceholder(c: InventoryCategory) {
  return {
    Airline: 'DEL → DXB Series Fare | Emirates',
    Hotel: 'Taj Fort Aguada | Sea View Room',
    Holidays: 'Goa Beach Escape | 3N/4D',
    Bus: 'Bengaluru → Goa Volvo Sleeper',
    Car: 'Innova Crysta | Manali local & outstation',
    Visa: 'Dubai 30-day tourist visa',
    Activity: 'Solang Valley paragliding',
    Sightseeing: 'Rohtang Pass day tour',
    Helicopter: 'Kedarnath helicopter seats',
    Cruise: 'Cordelia | Mumbai → Goa → Mumbai',
    Event: 'The Big Laugh Tour | Stand-up Comedy Night',
    Insurance: 'Travel Shield Worldwide | single trip',
    Rail: 'Eurail Global Pass | 33 countries',
    Charter: 'Private jet | Mumbai base, per hour',
    Mice: 'Goa Conference | 2N/3D, per delegate',
    AirportService: 'Dubai Airport Meet & Greet | arrival, per person',
  }[c]
}

/** Shows how the listing compares with the market API (or why it can't), what a check costs, and featured placement. */
function MarketCheck({ id, currency }: { id: string; currency: string }) {
  const qc = useQueryClient()
  const check = useQuery({ queryKey: ['market-check', id], queryFn: () => api.get<ListingMarketCheck>(`/inventory/${id}/market-check`) })
  const run = useMutation({
    mutationFn: () => api.post<ListingMarketCheck>(`/inventory/${id}/market-check`, {}),
    onSuccess: (d) => { qc.setQueryData(['market-check', id], d); void qc.invalidateQueries({ queryKey: ['price-service'] }) },
  })
  const feature = useMutation({
    mutationFn: (payWith: 'Prepaid' | 'PayLater') => api.post<{ message: string }>(`/inventory/${id}/feature`, { payWith }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['market-check', id] }); void qc.invalidateQueries({ queryKey: ['price-service'] }) },
  })
  const c = check.data
  if (!c) return check.isLoading ? <Spinner /> : null
  const q = c.quote
  const diff = q?.lowestPrice != null ? q.lowestPrice - c.openPrice : null
  const featured = c.featuredUntil && new Date(c.featuredUntil) > new Date()
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-paper/60 p-3 text-sm">
        {q?.lowestPrice != null ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{c.label} lowest{q.carrier ? ` (${q.carrier})` : ''}: <b>{money(q.lowestPrice, q.currency)}</b></span>
              <span className="text-xs text-muted">Your Open price {money(c.openPrice, currency)}</span>
            </div>
            {diff != null && (
              <p className={cx('mt-1 font-semibold', diff > 0 ? 'text-emerald-700' : 'text-amber-700')}>
                {diff > 0 ? `You're ${money(diff, currency)} (${Math.round((diff / q.lowestPrice) * 100)}%) cheaper than ${c.label}, so it can be advertised.` : `You're ${money(-diff, currency)} dearer than ${c.label}, so it won't be advertised as a deal while the "only when cheaper" rule is on.`}
              </p>
            )}
            <p className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
              {q.priceLevel && <span>Google says prices are <b>{q.priceLevel}</b>{q.typicalLow != null && q.typicalHigh != null ? ` (typical ${money(q.typicalLow, q.currency)} – ${money(q.typicalHigh, q.currency)})` : ''}</span>}
              <span>Checked {ago(q.fetchedAt)}{q.source === 'Simulated' ? ' · simulated (test mode)' : ''}</span>
              {c.validUntil && <span>Shown to buyers until {new Date(c.validUntil).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
              {q.link && <a href={q.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-brand">View <ExternalLink className="size-3" /></a>}
            </p>
          </>
        ) : c.reason ? (
          <p className="text-muted">{c.reason}</p>
        ) : (
          <p className="text-muted">No current check. Buyers see your own market price (below) until this listing is checked.</p>
        )}
        {!c.reason && c.nextCheck && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => run.mutate()} loading={run.isPending} disabled={!c.nextCheck.allowed}><RefreshCw className="size-3.5" /> Check now</Button>
            <span className={cx('text-xs', c.nextCheck.allowed ? 'text-muted' : 'text-amber-800')}>{c.nextCheck.message}</span>
            {!c.nextCheck.allowed && <Link to="/app/price-service" className="text-xs font-semibold text-brand underline">Price service</Link>}
          </div>
        )}
        {c.chargeMessage && <p className="mt-1 text-xs font-semibold text-emerald-700">Checked: {c.chargeMessage}</p>}
        <ErrorNote error={run.error} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent-light/50 p-3 text-sm">
        <span className="flex items-center gap-1.5"><BadgePercent className="size-4 text-accent" />
          {featured ? <>Featured in the lowest-fare deals until <b>{new Date(c.featuredUntil!).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</b></> : <>Feature this listing at the top of the deals for {c.featuredDays} days</>}
        </span>
        <span className="flex flex-wrap gap-2">
          {c.featuredPrepaid === 0 ? <Button type="button" size="sm" variant="accent" onClick={() => feature.mutate('Prepaid')} loading={feature.isPending}>{featured ? 'Extend' : 'Feature'} (free)</Button> : <>
            {c.featuredPrepaid != null && <Button type="button" size="sm" variant="accent" onClick={() => feature.mutate('Prepaid')} loading={feature.isPending && feature.variables === 'Prepaid'}>{featured ? 'Extend' : 'Feature'} · ₹{c.featuredPrepaid} wallet</Button>}
            {c.featuredPayLater != null && <Button type="button" size="sm" variant="outline" onClick={() => feature.mutate('PayLater')} loading={feature.isPending && feature.variables === 'PayLater'}>₹{c.featuredPayLater} on bill</Button>}
          </>}
        </span>
        {feature.error ? <div className="w-full"><ErrorNote error={feature.error} /></div> : null}
      </div>
    </div>
  )
}

/** A one-line hint under a form section, for the chosen product. */
function Tip({ text }: { text?: string }) {
  if (!text) return null
  return <p className="mb-3 flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" data-form-tip><Lightbulb className="mt-0.5 size-3.5 shrink-0" /><span>{text}</span></p>
}

interface CheckItem { key: string; label: string; done: boolean; required: boolean; target: string }

/** What is filled and what is still missing on the listing form (owner, 26 Nov 2026: tips + checklist). */
function checklist(f: FormState, def: (typeof CATEGORY_MAP)[InventoryCategory], o: { isEdit: boolean }): CheckItem[] {
  const S = (t: string) => `[data-tour="${t}"]`
  const has = (v?: string | null) => !!v && String(v).trim() !== ''
  const attr = (k: string) => has(f.attributes?.[k] as string | undefined)
  const items: CheckItem[] = []
  const add = (key: string, label: string, done: boolean, required: boolean, target: string) => items.push({ key, label, done, required, target })
  add('category', `Product: ${def.label}`, true, true, S('inv-category'))
  add('title', 'Title (clear, 10+ letters)', f.title.trim().length >= 10, true, S('inv-basic'))
  if (def.origin) add('origin', def.origin.label, has(f.origin), true, S('inv-basic'))
  if (def.destination && f.category === 'Airline') add('destination', def.destination.label, has(f.destination), true, S('inv-basic'))
  if (!f.useRateCalendar && !f.isResale && !usesCruise(f) && f.category !== 'Visa') add('dates', def.startLabel, has(f.startDate), true, S('inv-basic'))
  const req = def.fields.filter((x) => x.required)
  if (req.length && !usesCruise(f)) add('required', `Required details: ${req.map((x) => x.label).join(', ')}`, req.every((x) => attr(x.key)), true, S('inv-details'))
  if (f.category === 'Airline' && !f.isResale) {
    add('flightno', 'Flight number + times', attr('flightNumber') && attr('departureTime'), false, S('inv-details'))
    add('baggage', 'Baggage and cabin class', attr('baggage') && attr('cabinClass'), false, S('inv-details'))
    // Connecting flights: a stop needs its via airport and times (26 Nov 2026).
    const stopsN = Number(String(f.attributes.stops ?? '').match(/\d+/)?.[0] ?? 0)
    const legs = parseLegs(f.attributes.legs)
    if (stopsN > 0 || legs) add('connections', 'Connections: via airport and times for each',
      !!legs && legs.length - 1 >= stopsN && legs.every((l, k) => !!l.to && !!l.departTime && !!l.arriveTime && (k === 0 || !!l.flightNumber)), false, S('inv-connections'))
  }
  if (f.category === 'Insurance') add('ins', 'Price table (trip days × age)', attr('insuranceRates'), true, S('inv-details'))
  // Stock and price
  if (usesBuckets(f)) add('buckets', 'Fare buckets: seats and a price each', f.fareBuckets.every((b) => (Number(b.seats) || 0) + (b.blocked ?? 0) > 0 && (f.useRateCalendar || Number(b.price) > 0)), true, S('inv-buckets'))
  else if (usesEvent(f)) add('event', 'Venue sections and shows', !!f.event?.sections.length && !!f.event?.shows.length, true, S('inv-details'))
  else if (usesCruise(f)) add('cruise', 'Sail dates with cabins and fares', !!f.cruise?.sailings.length, true, S('inv-details'))
  else if (usesRateCard(f)) add('ratecard', 'Rate card: at least one service with a price', !!f.rateCard?.options.length, true, S('inv-ratecard'))
  else if (f.useRateCalendar) add('calendar', o.isEdit ? 'Prices and stock per date (rate calendar)' : 'After saving: prices and stock per date on the rate calendar', o.isEdit, false, S('inv-calendar'))
  // Price 0 = no price shown (e.g. booked on the seller's own website from a mini-site): fine only while the listing is Private.
  else if (!f.isResale) add('price', 'Quantity and net price', Number(f.totalQuantity) >= 1 && (Number(f.netPrice) > 0 || (f.netPrice.trim() !== '' && Number(f.netPrice) === 0 && f.visibility === 'Private')), true, S('inv-stock'))
  // The product's own extras
  if (f.category === 'Holidays' && !f.isResale) {
    add('pkg', 'Package page: day-by-day itinerary', !!f.pkg?.itinerary?.length, false, S('inv-package'))
    add('pkgfares', 'Prices per room type (occupancy)', !!f.pkg?.fares, false, S('inv-package'))
    add('pkgpay', 'Payment milestones and cancellation', !!f.pkg?.payments?.length && !!f.pkg?.cancellation?.length, false, S('inv-package'))
  }
  if ((f.category === 'Activity' || f.category === 'Sightseeing' || f.category === 'Mice') && !f.isResale) add('pkg', 'Package / tour page', !!f.pkg, false, S('inv-package'))
  if (f.category === 'Hotel') add('hotel', 'Room prices by occupancy', !!f.hotel, false, S('inv-hotel'))
  if (f.category === 'Bus' && !f.isResale) add('bus', 'Seat map', !!f.bus, false, S('inv-bus'))
  if (f.category === 'Visa' && !f.isResale) add('visa', 'Visa product: fees and documents', !!f.visa, false, S('inv-visa'))
  if (f.category === 'Car' && !f.isResale) add('rc', 'Rate card (transfers, tours, per km)', !!f.rateCard, false, S('inv-ratecard-toggle'))
  const hl = def.fields.filter((x) => x.highlight && !x.required)
  if (hl.length) add('key', `Key details (${hl.filter((x) => attr(x.key)).length} of ${hl.length})`, hl.every((x) => attr(x.key)), false, S('inv-details'))
  add('desc', 'Description (2–3 lines)', f.description.trim().length >= 60, false, S('inv-basic'))
  add('photos', `Photos (${f.images.length} of 3)`, f.images.length >= 3, false, S('inv-photos'))
  add('incl', 'Inclusions and exclusions', has(f.inclusions) && has(f.exclusions), false, S('inv-policies'))
  add('cancel', 'Cancellation policy', has(f.cancellationPolicy) || !!f.pkg?.cancellation?.length, false, S('inv-policies'))
  if (!f.isResale) add('cost', 'Buying cost (private, for profit)', has(f.purchaseCost) || f.fareBuckets.some((b) => b.cost), false, S('inv-stock'))
  return items
}

function ListingChecklist({ items }: { items: CheckItem[] }) {
  const missingReq = items.filter((i) => i.required && !i.done)
  const done = items.filter((i) => i.done).length
  const go = (sel: string) => {
    window.dispatchEvent(new CustomEvent('tg-wiz-show', { detail: sel }))
    window.setTimeout(() => goScroll(sel), 60)
  }
  const goScroll = (sel: string) => {
    const el = document.querySelector(sel) as HTMLElement | null
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('ring-2', 'ring-amber-400'); window.setTimeout(() => el.classList.remove('ring-2', 'ring-amber-400'), 1600)
  }
  return (
    <Card title={<span className="flex items-center gap-2">Checklist <span className="text-xs font-normal text-muted">{done} of {items.length}</span></span>} tour="inv-checklist">
      <div className="mb-3 h-1.5 rounded-full bg-paper"><div className={cx('h-1.5 rounded-full', missingReq.length ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${Math.round((done / Math.max(1, items.length)) * 100)}%` }} /></div>
      <ul className="space-y-1" data-checklist={missingReq.length ? 'missing' : 'ready'}>
        {items.map((i) => (
          <li key={i.key}>
            <button type="button" onClick={() => go(i.target)} data-check={i.key} data-done={i.done ? 'yes' : 'no'}
              className={cx('flex w-full items-start gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-paper', i.done ? 'text-muted' : i.required ? 'font-semibold text-red-700' : 'text-amber-800')}>
              {i.done ? <CheckCircle2 className="mt-px size-3.5 shrink-0 text-emerald-600" /> : <Circle className="mt-px size-3.5 shrink-0" />}
              <span>{i.label}{!i.done && i.required ? ' (required)' : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted">{missingReq.length ? `${missingReq.length} required item(s) left.` : 'Ready to publish. The amber items make it better.'} Click an item to go to it.</p>
    </Card>
  )
}

/** TripGaruda listing form (9 Dec 2026): numbered step cards. */
function StepCard({ n, Icon, title, hint, tour, action, children }: { n?: number; Icon?: ComponentType<{ className?: string }>; title: ReactNode; hint?: string; tour?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cx('card scroll-mt-36', !!n && 'tg-step')} data-tour={tour} data-step={n}>
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-4">
        {n ? <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-deep text-sm font-extrabold tracking-tight text-accent">{String(n).padStart(2, '0')}</span>
          : <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-light text-brand">{Icon && <Icon className="size-5" />}</span>}
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-deep">{title}</h2>
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  )
}

/** Navy page banner with the product, the checklist progress and the guide button. */
function ListingHero({ title, product, Icon, checks, onGuide }: { title: string; product: string; Icon: ComponentType<{ className?: string }>; checks: CheckItem[]; onGuide: () => void }) {
  const done = checks.filter((c) => c.done).length
  const pct = Math.round((done / Math.max(1, checks.length)) * 100)
  const req = checks.filter((c) => c.required && !c.done).length
  return (
    <div className="relative mb-4 overflow-hidden rounded-2xl bg-deep px-5 py-5 text-white shadow-panel sm:px-7" data-page-header>
      <svg aria-hidden viewBox="0 0 200 120" className="pointer-events-none absolute -right-6 -bottom-10 h-48 text-accent/10"><path d="M10 110 C 60 20, 140 20, 190 110" fill="none" stroke="currentColor" strokeWidth="14" /><path d="M40 110 C 75 50, 125 50, 160 110" fill="none" stroke="currentColor" strokeWidth="10" /></svg>
      <div className="relative flex flex-wrap items-center gap-4">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-deep"><Icon className="size-6" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold tracking-[.16em] text-accent uppercase">{product}</p>
          <h1 className="text-2xl font-extrabold tracking-tight" data-page-title>{title}</h1>
        </div>
        <div className="w-full sm:w-56">
          <div className="flex justify-between text-xs text-white/70"><span>{done} of {checks.length} ready</span><span className="font-bold text-white">{pct}%</span></div>
          <div className="mt-1.5 h-2 rounded-full bg-white/10"><div className={cx('h-2 rounded-full transition-all', req ? 'bg-accent' : 'bg-emerald-400')} style={{ width: `${pct}%` }} /></div>
          <p className="mt-1 text-[11px] text-white/60">{req ? `${req} required left` : 'Ready to publish'}</p>
        </div>
        <button type="button" onClick={onGuide} data-guide-me className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/20 hover:bg-white/15"><Compass className="size-4" /> Guide me: {product}</button>
      </div>
    </div>
  )
}

interface WizStep { id: string; label: string; hint: string; icon: ComponentType<{ className?: string }> }
/** Which step a checklist item belongs to (by its data-tour target). */
const STEP_OF: Record<string, string> = {
  'inv-category': 'product', 'inv-basic': 'basics', 'inv-details': 'details', 'inv-connections': 'details', 'inv-ratecard': 'extra', 'inv-visa': 'extra', 'inv-bus': 'extra', 'inv-package': 'extra',
  'inv-stock': 'stock', 'inv-buckets': 'stock', 'inv-hotel': 'stock', 'inv-calendar': 'stock', 'inv-prices': 'prices', 'inv-market': 'prices', 'inv-photos': 'photos', 'inv-policies': 'policies', 'inv-tripchecks': 'policies', 'inv-sharing': 'sharing', 'inv-mode': 'sharing',
}

/** Left: the numbered steps with a tick when done and a red count of required items left. */
function WizNav({ steps, cur, onGo, checks, onAll }: { steps: WizStep[]; cur: string; onGo: (id: string) => void; checks: CheckItem[]; onAll: () => void }) {
  const left = (id: string) => checks.filter((c) => !c.done && c.required && STEP_OF[/inv-[a-z-]+/.exec(c.target)?.[0] ?? ''] === id).length
  const done = (id: string) => { const mine = checks.filter((c) => STEP_OF[/inv-[a-z-]+/.exec(c.target)?.[0] ?? ''] === id); return mine.length > 0 && mine.every((c) => c.done || !c.required) }
  const i = steps.findIndex((x) => x.id === cur)
  return (
    <nav className="lg:sticky lg:top-20 lg:self-start" aria-label="Listing steps" data-wiz-nav>
      <ol className="no-scrollbar flex gap-1.5 overflow-x-auto rounded-2xl border border-line-soft bg-white p-2 shadow-card lg:flex-col lg:gap-0.5 lg:overflow-visible">
        {steps.map((st, k) => {
          const on = st.id === cur, l = left(st.id), ok = done(st.id)
          return (
            <li key={st.id} className="shrink-0">
              <button type="button" onClick={() => onGo(st.id)} aria-current={on ? 'step' : undefined} data-wiz-go={st.id}
                className={cx('flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors', on ? 'bg-deep text-white' : 'hover:bg-paper')}>
                <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                  on ? 'bg-accent text-deep' : ok ? 'bg-emerald-100 text-emerald-700' : k < i ? 'bg-brand-light text-brand' : 'bg-paper text-muted')}>
                  {ok && !on ? <CheckCircle2 className="size-4" /> : k + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block text-sm font-semibold whitespace-nowrap', on ? 'text-white' : 'text-ink')}>{st.label}</span>
                  <span className={cx('hidden truncate text-[11px] lg:block', on ? 'text-white/60' : 'text-muted')}>{st.hint}</span>
                </span>
                {l > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white" title={`${l} required left`}>{l}</span>}
              </button>
            </li>
          )
        })}
      </ol>
      <button type="button" onClick={onAll} className="mt-2 hidden w-full rounded-xl px-3 py-2 text-left text-xs font-semibold text-muted hover:bg-paper hover:text-brand lg:block" data-wizard-all>Show all steps on one page</button>
    </nav>
  )
}

/** Bottom bar: Back, where you are, Next (or Publish / Save on the last step; Save is always there when editing). */
function WizFooter({ steps, cur, showAll, isEdit, saving, onBack, onNext }: { steps: WizStep[]; cur: string; showAll: boolean; isEdit: boolean; saving: boolean; onBack: () => void; onNext: () => void }) {
  const i = steps.findIndex((x) => x.id === cur)
  const last = showAll || i === steps.length - 1
  return (
    <div className="m4t-sticky-save sticky bottom-0 z-10 -mx-1 flex items-center gap-2 rounded-2xl border border-line-soft bg-white/95 px-3 py-2.5 shadow-float backdrop-blur sm:gap-3 sm:px-4 sm:py-3" data-wiz-footer>
      {!showAll && <Button type="button" variant="outline" onClick={onBack} disabled={i === 0} aria-label="Back"><ArrowLeft className="size-4" /><span className="max-sm:hidden">Back</span></Button>}
      {!showAll && <span className="text-sm text-muted"><span className="max-sm:hidden">Step </span><b className="text-ink">{i + 1}</b>/{steps.length}<span className="max-sm:hidden"> · {steps[i]?.label}</span></span>}
      <div className="ml-auto flex gap-2">
        {isEdit && !last && <Button type="submit" variant="outline" loading={saving}>Save<span className="max-sm:hidden"> changes</span></Button>}
        {last
          ? <Button type="submit" variant="accent" size="lg" loading={saving} data-tour="inv-submit">{isEdit ? 'Save changes' : 'Publish inventory'}</Button>
          : <Button type="button" onClick={onNext} data-wiz-next>Next<span className="max-sm:hidden">: {steps[i + 1]?.label}</span> <ArrowRight className="size-4" /></Button>}
      </div>
    </div>
  )
}
