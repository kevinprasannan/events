import { SupplierTag } from './Handshake'
import { Eye } from 'lucide-react'
import { isViewFirst } from './TripTemplate'
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CarFront, Check, ChevronDown, ChevronUp, Clock, Globe2, Lock, Zap } from 'lucide-react'
import { CATEGORY_MAP, categoryIcon } from '../lib/categories'
import { productOn } from '../lib/products'
import { money } from '../lib/format'
import { Fx } from '../lib/fx'
import type { InventoryCategory } from '../lib/types'
import { Button, Empty, ErrorNote, Spinner, cx } from './ui'
import { StockMeter, plural } from './StockMeter'
import { SlaLine, type TrustBadges } from './TrustBadges'
import { useT } from '../lib/i18n'
import { ThemeTiles, useThemes } from './Themes'

type TFn = ReturnType<typeof useT>['t']

// ---------------- Types (match ProductSearch.cs) ----------------
export interface SearchPlace { value: string; label: string; listings: number; dates?: string[] | null; units: number; unit: string }
export interface SearchRoute { from: string; to: string; dates?: string[] | null; units: number; unit: string }
export interface SearchOptions { category: InventoryCategory; mode: 'place' | 'route'; places: SearchPlace[]; routes: SearchRoute[] }
export interface ProductQuery { category: InventoryCategory; place?: string; from?: string; to?: string; date: string; nights?: number; quantity: number; theme?: string }
export interface ProductOffer { inventoryId: number; sellerName?: string | null; sellerId?: number | null; tier?: string | null; price?: number | null; total?: number | null; currency: string; how: string; instant: boolean; label: string; left?: number | null; creditAvailable?: number | null; rateCard: boolean; priceNote: string; capacity?: number | null; low: boolean; unit: string; trust?: TrustBadges | null
  /** Visas: this agency's own terms (compare agencies). */
  visa?: { processingDays: number; express: boolean; expressDays?: number | null; eVisa: boolean; mandatoryDocs: number; documents: string[]; entry: string; stayDays?: number | null; validityDays?: number | null; rejectionPolicy?: string | null } | null }
export interface ProductResult { key: string; category: InventoryCategory; title: string; subtitle?: string | null; place?: string | null; start?: string | null; end?: string | null; facts: { label: string; value: string }[]; facets: Record<string, string>; image?: string | null; offers: ProductOffer[]; totalLeft: number; unit: string; tour?: TourCard | null }
export interface TourCard { category?: string | null; duration?: string | null; badges: string[]; languages: string[]; times: string[]; highlights: string[]; stops: number; images: string[] }
export interface ProductResults { category: InventoryCategory; results: ProductResult[]; pricesHidden: boolean; canBook: boolean; nights: number; quantity: number; message?: string | null }

/** Wording per product: what "where", "when" and "how many" mean. */
export const PRODUCT_FORM: Record<string, { place: string; date: string; qty: string; nights?: string; maxQty: number }> = {
  Hotel: { place: 'City', date: 'Check-in', qty: 'Rooms', nights: 'Nights', maxQty: 10 },
  Holidays: { place: 'Destination', date: 'Travel date', qty: 'Travellers', maxQty: 30 },
  Bus: { place: '', date: 'Travel date', qty: 'Seats', maxQty: 20 },
  Car: { place: 'City', date: 'Pickup date', qty: 'Vehicles', nights: 'Days', maxQty: 10 },
  Visa: { place: 'Country', date: 'Apply from', qty: 'Applicants', maxQty: 30 },
  Activity: { place: 'City', date: 'Date', qty: 'People', maxQty: 30 },
  Sightseeing: { place: 'City', date: 'Date', qty: 'People', maxQty: 30 },
  Helicopter: { place: '', date: 'Flight date', qty: 'Seats', maxQty: 20 },
  Cruise: { place: 'Departure port', date: 'Sailing date', qty: 'Cabins', maxQty: 10 },
  Insurance: { place: 'Region / country', date: 'Travel from', qty: 'Travellers', maxQty: 30 },
  Rail: { place: 'Country / region', date: 'Travel from', qty: 'Travellers', maxQty: 30 },
  Charter: { place: 'Base / city', date: 'Date', qty: 'Charters', maxQty: 10 },
  Mice: { place: 'City', date: 'From', qty: 'Delegates', maxQty: 5000 },
  AirportService: { place: 'Airport', date: 'Date', qty: 'Passengers', maxQty: 20 },
}
const FACET_LABEL: Record<string, string> = { starRating: 'Stars', mealPlan: 'Meal plan', hotelCategory: 'Hotel category', busType: 'Bus type', vehicleType: 'Vehicle', vehicleClass: 'Class', visaType: 'Visa type', entry: 'Entry', difficulty: 'Level', tourType: 'Tour type', tripType: 'Trip', cabinType: 'Cabin', planType: 'Plan', region: 'Region', passType: 'Pass type', travelClass: 'Class', charterType: 'Charter', miceType: 'MICE type', serviceType: 'Service for', serviceLevel: 'Service' }
/** PRODUCT_FORM / FACET_LABEL words in the visitor's language (each written as a literal so the build lists it). */
function formWords(t: TFn): Record<string, string> {
  return {
    City: t('City'), 'Check-in': t('Check-in'), Rooms: t('Rooms'), Nights: t('Nights'), Destination: t('Destination'), 'Travel date': t('Travel date'),
    Travellers: t('Travellers'), Seats: t('Seats'), 'Pickup date': t('Pickup date'), Vehicles: t('Vehicles'), Days: t('Days'), Country: t('Country'),
    'Apply from': t('Apply from'), Applicants: t('Applicants'), Date: t('Date'), People: t('People'), 'Flight date': t('Flight date'),
    'Departure port': t('Departure port'), 'Sailing date': t('Sailing date'), Cabins: t('Cabins'), 'Region / country': t('Region / country'),
    'Travel from': t('Travel from'), 'Country / region': t('Country / region'), 'Base / city': t('Base / city'), Charters: t('Charters'),
    From: t('From'), Delegates: t('Delegates'), Airport: t('Airport'), Passengers: t('Passengers'),
    Stars: t('Stars'), 'Meal plan': t('Meal plan'), 'Hotel category': t('Hotel category'), 'Bus type': t('Bus type'), Vehicle: t('Vehicle'),
    Class: t('Class'), 'Visa type': t('Visa type'), Entry: t('Entry'), Level: t('Level'), 'Tour type': t('Tour type'), Trip: t('Trip'),
    Cabin: t('Cabin'), Plan: t('Plan'), Region: t('Region'), 'Pass type': t('Pass type'), Charter: t('Charter'), 'MICE type': t('MICE type'),
    'Service for': t('Service for'), Service: t('Service'), Morning: t('Morning'), Afternoon: t('Afternoon'), Evening: t('Evening'),
  }
}
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) }

export function productQueryFromParams(cat: InventoryCategory, sp: URLSearchParams): ProductQuery | null {
  if (!sp.get('date') || (!sp.get('place') && !sp.get('from') && !sp.get('theme'))) return null
  return { category: cat, theme: sp.get('theme') ?? undefined, place: sp.get('place') ?? undefined, from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined, date: sp.get('date')!, nights: Number(sp.get('nights')) || undefined, quantity: Math.max(1, Number(sp.get('qty')) || 1) }
}
export function productQueryToParams(q: ProductQuery): Record<string, string> {
  const p: Record<string, string> = { cat: q.category, date: q.date, qty: String(q.quantity) }
  if (q.place) p.place = q.place
  if (q.from) p.from = q.from
  if (q.to) p.to = q.to
  if (q.nights) p.nights = String(q.nights)
  if (q.theme) p.theme = q.theme
  return p
}

interface Props {
  category: InventoryCategory
  cacheKey: string
  loadOptions: (c: InventoryCategory) => Promise<SearchOptions>
  search: (q: ProductQuery) => Promise<ProductResults>
  onBook: (offer: ProductOffer, result: ProductResult, q: ProductQuery) => void
  /** Holidays / sightseeing / activities: open the trip's view page first (owner, 27 Nov 2026); Book stays as a shortcut. */
  onView?: (offer: ProductOffer, result: ProductResult, q: ProductQuery) => void
  /** Search results look: Showcase photo cards (agent Search, 27 Nov 2026). */
  showcase?: boolean
  initial?: ProductQuery | null
  onQueryChange?: (q: ProductQuery) => void
  bookLabel?: string
  hiddenPriceText?: string
}

export default function ProductSearch({ category, cacheKey, loadOptions, search, onBook, onView, showcase, initial, onQueryChange, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn == null || bookLabelIn === 'Select' ? t('Select') : bookLabelIn
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const opts = useQuery({ queryKey: ['search-options', cacheKey, category], queryFn: () => loadOptions(category), staleTime: 60_000 })
  const [submitted, setSubmitted] = useState<ProductQuery | null>(initial ?? null)
  const res = useQuery({ queryKey: ['product-search', cacheKey, submitted], queryFn: () => search(submitted!), enabled: !!submitted, retry: false, staleTime: 60_000 })
  return (
    <div className="space-y-5">
      <ProductSearchForm category={category} options={opts.data} loading={res.isFetching} initial={initial} onSubmit={(q) => { setSubmitted(q); onQueryChange?.(q) }} />
      <ErrorNote error={opts.error} />
      {submitted && (res.isLoading ? <Spinner label={t('Searching…')} /> : res.error ? <ErrorNote error={res.error} /> : res.data ? (
        <ResultList data={res.data} query={submitted} onBook={onBook} onView={onView} showcase={showcase} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />
      ) : null)}
    </div>
  )
}

/** The search box for one product. Only places / routes / dates on sale are offered. */
export function ProductSearchForm({ category, options, loading, initial, onSubmit }: { category: InventoryCategory; options?: SearchOptions; loading: boolean; initial?: ProductQuery | null; onSubmit: (q: ProductQuery) => void }) {
  const { t } = useT()
  const words = formWords(t)
  const w = (s?: string) => (s ? words[s] ?? s : s)
  const cfg = PRODUCT_FORM[category]
  const [place, setPlace] = useState(initial?.place ?? '')
  const [from, setFrom] = useState(initial?.from ?? '')
  const [to, setTo] = useState(initial?.to ?? '')
  const [date, setDate] = useState(initial?.date ?? plusDays(7))
  const [nights, setNights] = useState(initial?.nights ?? 1)
  const [qty, setQty] = useState(initial?.quantity ?? 1)
  const [theme, setTheme] = useState(initial?.theme ?? '')
  const themes = useThemes()
  const themed = !!themes.data?.onSearch && !!themes.data.categories.includes(category) && themes.data.themes.some((x) => (x.byCategory[category] ?? 0) > 0)
  const route = options?.mode === 'route' || category === 'Bus' || category === 'Helicopter'
  const froms = useMemo(() => [...new Set(options?.routes.map((r) => r.from) ?? [])], [options])
  const tos = useMemo(() => options?.routes.filter((r) => !from || r.from === from).map((r) => r.to) ?? [], [options, from])
  const dates = route ? options?.routes.find((r) => r.from === from && r.to === to)?.dates : options?.places.find((p) => p.value === place)?.dates
  const dateList = dates?.map((d) => d.slice(0, 10)) ?? null
  // Jump to the first date with stock when the chosen date has none.
  useEffect(() => { if (dateList?.length && !dateList.includes(date)) setDate(dateList[0]) }, [place, from, to, options]) // eslint-disable-line react-hooks/exhaustive-deps
  const empty = options && (route ? options.routes.length === 0 : options.places.length === 0)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit({ category, place: route ? undefined : place, from: route ? from : undefined, to: route ? to : undefined, date, nights: cfg.nights ? nights : undefined, quantity: qty, theme: themed && theme ? theme : undefined })
  }
  // Travel by theme: a tile searches at once (every place unless one is chosen).
  const pickTheme = (name: string | null) => {
    setTheme(name ?? '')
    if (name || place) onSubmit({ category, place: place || undefined, date, nights: cfg.nights ? nights : undefined, quantity: qty, theme: name ?? undefined })
  }
  return (
    <form onSubmit={submit} className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
      {themed && !route && <div className="mb-3" data-search-themes><p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t('Travel by theme')}</p><ThemeTiles data={themes.data} category={category} selected={theme || null} onPick={pickTheme} /></div>}
      <div className={cx('grid items-end gap-3', route ? 'lg:grid-cols-[1fr_1fr_1fr_auto_auto]' : cfg.nights ? 'lg:grid-cols-[1.4fr_1fr_110px_110px_auto]' : 'lg:grid-cols-[1.6fr_1fr_120px_auto]')}>
        {route ? <>
          <label className="block"><span className="label">{t('From')}</span>
            <select className="input py-3" required value={from} onChange={(e) => { setFrom(e.target.value); if (!options?.routes.some((r) => r.from === e.target.value && r.to === to)) setTo('') }}>
              <option value="">{t('Select')}</option>{froms.map((f) => <option key={f}>{f}</option>)}
            </select></label>
          <label className="block"><span className="label">{t('To')}</span>
            <select className="input py-3" required value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{t('Select')}</option>{[...new Set(tos)].map((to2) => { const r = options?.routes.find((x) => x.from === from && x.to === to2); return <option key={to2} value={to2}>{to2}{r && r.units > 0 ? ` (${r.units} ${plural(r.unit, r.units)})` : ''}</option> })}
            </select></label>
        </> : (
          <label className="block"><span className="label">{w(cfg.place)}</span>
            <select className="input py-3" required={!(themed && theme)} value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="">{themed && theme ? t('Anywhere') : options ? t('Select ({n} with availability)', { n: options.places.length }) : t('Loading…')}</option>
              {options?.places.map((p) => <option key={p.value} value={p.value}>{p.label}{p.listings > 0 ? ` · ${p.listings === 1 ? t('{n} listing', { n: p.listings }) : t('{n} listings', { n: p.listings })}` : ''}{p.units > 0 ? ` · ${p.units} ${plural(p.unit, p.units)}` : ''}</option>)}
            </select></label>
        )}
        <label className="block"><span className="label">{w(cfg.date)}</span><input type="date" className="input py-3" required min={plusDays(0)} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {cfg.nights && <label className="block"><span className="label">{w(cfg.nights)}</span><input type="number" className="input py-3" min={1} max={30} value={nights} onChange={(e) => setNights(Math.max(1, Number(e.target.value)))} /></label>}
        <label className="block"><span className="label">{w(cfg.qty)}</span><input type="number" className="input py-3" min={1} max={cfg.maxQty} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} /></label>
        <Button type="submit" size="lg" loading={loading} className="h-[50px] px-7" disabled={!!empty}>{t('Search')}</Button>
      </div>
      {dateList && dateList.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="text-xs sm:text-[11px] text-muted">{t('Dates available:')}</span>
          {dateList.slice(0, 10).map((d) => <button type="button" key={d} onClick={() => setDate(d)} className={cx('rounded-full border px-2 py-0.5 text-xs sm:text-[11px] font-semibold', d === date ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>{shortDate(d)}</button>)}
          {dateList.length > 10 && <span className="text-xs sm:text-[11px] text-muted">{t('+{n} more', { n: dateList.length - 10 })}</span>}
        </div>
      )}
      {empty && <p className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm text-muted">{t('Nothing is on sale for {product} right now.', { product: CATEGORY_MAP[category]?.label.toLowerCase() ?? '' })}</p>}
    </form>
  )
}

function ResultList({ data, query, onBook, onView, showcase, bookLabel, hiddenPriceText }: { data: ProductResults; query: ProductQuery; onBook: Props['onBook']; onView?: Props['onView']; showcase?: boolean; bookLabel: string; hiddenPriceText: string }) {
  const { t } = useT()
  const words = formWords(t)
  const prices = data.results.map((r) => r.offers[0]?.price).filter((p): p is number => p != null)
  const ceiling = prices.length ? Math.ceil(Math.max(...prices)) : 0
  const floor = prices.length ? Math.floor(Math.min(...prices)) : 0
  const [maxPrice, setMaxPrice] = useState(ceiling)
  const facetKeys = [...new Set(data.results.flatMap((r) => Object.keys(r.facets)))]
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const allHow = [...new Set(data.results.flatMap((r) => r.offers.map((o) => o.label)))]
  const [how, setHow] = useState<string[]>(allHow)
  const [sort, setSort] = useState<'cheapest' | 'name' | 'stars' | 'stock'>('cheapest')
  // Supplier filter + handshake marking (owner, 24 Nov 2026: "need a filter supplier and hints of indicator of handshake agents").
  const allSellers = [...new Map(data.results.flatMap((r) => r.offers).filter((o) => o.sellerName).map((o) => [o.sellerName!, o.creditAvailable != null])).entries()]
    .sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
  const [seller, setSeller] = useState('')
  const ownNames = new Set(data.results.flatMap((r) => r.offers).flatMap((o) => o.how === 'Own' && o.sellerName ? [o.sellerName] : []))
  const [hsOnly, setHsOnly] = useState(false)
  // Tours: time of day and duration filters (the tour type is a normal facet), shown as photo cards.
  const tours = data.results.some((r) => r.tour)
  const [tDay, setTDay] = useState<string[]>([])
  const [tLen, setTLen] = useState('')
  const hours = (d?: string | null) => { const m = /([\d.]+)\s*(hour|hr|h)/i.exec(d ?? ''); return m ? Number(m[1]) : /full day/i.test(d ?? '') ? 8 : /half day/i.test(d ?? '') ? 4 : null }
  const dayPart = (t: string) => { const h = Number(t.slice(0, 2)); return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening' }
  useEffect(() => { setMaxPrice(ceiling); setPicked({}); setHow(allHow) }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data.results.length) return <Empty title={t('Nothing found')}>{data.message}</Empty>
  const shown = data.results
    .map((r) => ({ ...r, offers: r.offers.filter((o) => how.includes(o.label) && (!seller || o.sellerName === seller) && (!hsOnly || o.creditAvailable != null)) }))
    .filter((r) => r.offers.length > 0 && (data.pricesHidden || r.offers[0].price == null || r.offers[0].price <= maxPrice))
    .filter((r) => facetKeys.every((k) => !picked[k]?.length || picked[k].includes(r.facets[k])))
    .filter((r) => !tDay.length || (r.tour?.times ?? []).some((t) => tDay.includes(dayPart(t))))
    .filter((r) => { if (!tLen) return true; const h = hours(r.tour?.duration); return h == null ? false : tLen === 'short' ? h <= 4 : tLen === 'half' ? h > 4 && h < 8 : h >= 8 })
    .sort((a, b) => sort === 'stock' ? b.totalLeft - a.totalLeft : sort === 'name' ? a.title.localeCompare(b.title) : sort === 'stars' ? Number(b.facets.starRating ?? 0) - Number(a.facets.starRating ?? 0) : (a.offers[0].price ?? 0) - (b.offers[0].price ?? 0))
  const toggle = (k: string, v: string) => setPicked((p) => ({ ...p, [k]: p[k]?.includes(v) ? p[k].filter((x) => x !== v) : [...(p[k] ?? []), v] }))
  const currency = data.results[0]?.offers[0]?.currency ?? 'INR'
  return (
    <div className="grid gap-5 lg:grid-cols-[250px_1fr]">
      <aside className="space-y-5 rounded-2xl border border-line bg-white p-5 lg:self-start">
        <p className="font-bold">{t('Filters')}</p>
        {!data.pricesHidden && ceiling > floor && (
          <div><p className="text-sm">{t('Max price')} <b>{money(maxPrice, currency)}</b></p>
            <input type="range" className="mt-2 w-full accent-brand" min={floor} max={ceiling} value={maxPrice} onChange={(e) => setMaxPrice(Number(e.target.value))} aria-label={t('Maximum price')} /></div>
        )}
        {facetKeys.map((k) => {
          const values = [...new Set(data.results.map((r) => r.facets[k]).filter(Boolean))].sort()
          return values.length > 1 ? (
            <div key={k}><p className="label">{FACET_LABEL[k] ? words[FACET_LABEL[k]] ?? FACET_LABEL[k] : k}</p>
              {values.map((v) => <label key={v} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={!!picked[k]?.includes(v)} onChange={() => toggle(k, v)} /> {k === 'starRating' ? `${v}★` : v}</label>)}
            </div>
          ) : null
        })}
        {tours && <>
          <div><p className="label">{t('Time of day')}</p>{['Morning', 'Afternoon', 'Evening'].map((c) => <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={tDay.includes(c)} onChange={() => setTDay((x) => x.includes(c) ? x.filter((y) => y !== c) : [...x, c])} /> {words[c] ?? c}</label>)}</div>
          <div><p className="label">{t('Duration')}</p><select className="input" value={tLen} onChange={(e) => setTLen(e.target.value)}><option value="">{t('Any')}</option><option value="short">{t('Up to 4 hours')}</option><option value="half">{t('4 to 8 hours')}</option><option value="full">{t('Full day')}</option></select></div>
        </>}
        {allSellers.length > 0 && (
          <div data-supplier-filter><p className="label">{t('Supplier')}</p>
            <select className="input" value={seller} onChange={(e) => setSeller(e.target.value)} aria-label={t('Supplier')}>
              <option value="">{t('All suppliers ({n})', { n: allSellers.length })}</option>
              {allSellers.map(([n, hs]) => <option key={n} value={n}>{ownNames.has(n) ? '★ ' : hs ? '🤝 ' : ''}{n}{ownNames.has(n) ? ` ${t('(my own stock)')}` : ''}</option>)}
            </select>
            {allSellers.some(([, hs]) => hs) && <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={hsOnly} onChange={(e) => setHsOnly(e.target.checked)} /> 🤝 {t('Handshake suppliers only')}</label>}
          </div>
        )}
        {allHow.length > 1 && (
          <div><p className="label">{t('How it books')}</p>
            {allHow.map((h) => <label key={h} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={how.includes(h)} onChange={() => setHow((x) => x.includes(h) ? x.filter((y) => y !== h) : [...x, h])} /> {h}</label>)}
          </div>
        )}
      </aside>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{shown.length === 1 ? t('{n} option', { n: shown.length }) : t('{n} options', { n: shown.length })}{shown.some((r) => r.totalLeft > 0) ? ` · ${t('{n} {unit} on sale', { n: shown.reduce((s, r) => s + r.totalLeft, 0), unit: plural(shown[0].unit, 2) })}` : ''}{query.place ? ` · ${query.place}` : query.from ? ` · ${query.from} → ${query.to}` : ''} · {shortDate(query.date)}{data.nights > 1 ? ` · ${data.nights} ${(words[PRODUCT_FORM[data.category]?.nights ?? ''] ?? PRODUCT_FORM[data.category]?.nights)?.toLowerCase()}` : ''}</p>
          <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('Sort')}>
            <option value="cheapest">{t('Cheapest')}</option><option value="stock">{t('Most available')}</option><option value="name">{t('Name')}</option>{data.category === 'Hotel' && <option value="stars">{t('Star rating')}</option>}
          </select>
        </div>
        {!shown.length ? <Empty title={t('No results match')}>{t('Change the filters to see more.')}</Empty> : showcase ? (
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3" data-search-look="showcase">{shown.map((r, k) => <ShowcaseCard key={r.key} index={k} r={r} data={data} query={query} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />)}</div>
        ) : tours ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{shown.map((r) => <TourResultCard key={r.key} r={r} data={data} query={query} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />)}</div>
        ) : shown.map((r) => <ResultCard key={r.key} r={r} data={data} query={query} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />)}
      </div>
    </div>
  )
}

/** Sightseeing / activities: a photo card (photo, label, badges, duration, highlights, times, from-price). */
function TourResultCard({ r, data, query, onBook, onView, bookLabel, hiddenPriceText }: { r: ProductResult; data: ProductResults; query: ProductQuery; onBook: Props['onBook']; onView?: Props['onView']; bookLabel: string; hiddenPriceText: string }) {
  const { t, tc } = useT()
  const best = r.offers[0]
  const tour = r.tour
  const img = tour?.images[0] ?? r.image
  const Icon = categoryIcon(r.category)
  const hidden = data.pricesHidden || best.price == null
  const view = !!onView && isViewFirst(r.category)
  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm transition-shadow hover:shadow-md">
      <div className={cx('relative h-36 overflow-hidden', view && 'cursor-pointer')} onClick={view ? () => onView!(best, r, query) : undefined}>
        {img ? <img src={img} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" loading="lazy" />
          : <div className="flex h-full items-center justify-center bg-brand-light text-brand"><Icon className="size-10" /></div>}
        {tour?.category && <span className="absolute top-3 left-3 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-bold text-brand shadow">{tour.category}</span>}
        {tour?.badges.includes('Free cancellation') && <span className="absolute right-3 bottom-3 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow">{t('Free cancellation')}</span>}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="line-clamp-2 font-bold leading-snug">{tc(r.title)}</p>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted">{tour?.duration && <span className="inline-flex items-center gap-1"><Clock className="size-3" />{tour.duration}</span>}{!!tour?.languages.length && <span className="inline-flex items-center gap-1"><Globe2 className="size-3" />{tour.languages.slice(0, 2).join(', ')}{tour.languages.length > 2 ? ` +${tour.languages.length - 2}` : ''}</span>}{r.place && <span>{r.place}</span>}</p>
        {!!tour?.highlights.length && <ul className="space-y-0.5 text-xs">{tour.highlights.slice(0, 2).map((h) => <li key={h} className="flex items-start gap-1"><Check className="mt-0.5 size-3 shrink-0 text-emerald-600" />{tc(h)}</li>)}</ul>}
        {!!tour?.badges.length && <div className="flex flex-wrap gap-1">{tour.badges.filter((b) => b !== 'Free cancellation').slice(0, 3).map((b) => <span key={b} className="rounded bg-paper px-1.5 py-0.5 text-[10px] font-semibold">{b}</span>)}</div>}
        {!!tour?.times.length && <div className="flex flex-wrap gap-1">{tour.times.map((x) => <span key={x} className="rounded-full border border-line px-2 py-0.5 text-xs sm:text-[11px]">{x}</span>)}</div>}
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <div>{hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
            <span className="block text-xs sm:text-[11px] text-muted">{t('from')}</span><b className="text-xl">{money(best.price, best.currency)}</b><span className="text-xs text-muted"> {t('/ person')}</span>
            <Fx amount={best.price} currency={best.currency} className="block text-xs sm:text-[11px] text-muted" />
          </>}
            {best.sellerName && <span className="flex flex-wrap items-center gap-1 text-xs sm:text-[11px] text-muted"><SupplierTag sellerId={best.sellerId} tier={best.tier} name={best.sellerName} credit={best.creditAvailable} currency={best.currency} price={best.total ?? best.price} instant={best.instant} label={best.label} compact />{!best.instant && <SlaLine trust={best.trust} />}</span>}
          </div>
          {view ? (
            <span className="flex flex-col items-end gap-1">
              <Button size="sm" className="rounded-full px-4" onClick={() => onView!(best, r, query)} data-view-trip><Eye className="size-3.5" /> {t('View details')}</Button>
              <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(best, r, query)} data-book-shortcut>{best.instant ? '⚡ ' : ''}{bookLabel === t('Select') ? t('Book now') : bookLabel}</button>
            </span>
          ) : <Button size="sm" className="rounded-full px-4" onClick={() => onBook(best, r, query)}>{best.instant ? <><Zap className="size-3.5" /> {bookLabel}</> : bookLabel}</Button>}
        </div>
      </div>
    </div>
  )
}

function ResultCard({ r, data, query, onBook, onView, bookLabel, hiddenPriceText }: { r: ProductResult; data: ProductResults; query: ProductQuery; onBook: Props['onBook']; onView?: Props['onView']; bookLabel: string; hiddenPriceText: string }) {
  const { t, tc } = useT()
  const [open, setOpen] = useState(false)
  const best = r.offers[0]
  const Icon = categoryIcon(r.category)
  const hidden = data.pricesHidden || best.price == null
  const view = !!onView && isViewFirst(r.category)
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white">
      <div className="grid gap-4 p-4 sm:grid-cols-[140px_1fr_auto] sm:p-5">
        {r.image ? <img src={r.image} alt="" className="h-28 w-full rounded-xl object-cover sm:h-full" loading="lazy" />
          : <div className="flex h-24 items-center justify-center rounded-xl bg-brand-light text-brand sm:h-full"><Icon className="size-9" /></div>}
        <div className="min-w-0">
          {view ? <button type="button" className="block max-w-full truncate text-left text-lg font-bold hover:text-brand" onClick={() => onView!(best, r, query)}>{tc(r.title)}</button> : <p className="truncate text-lg font-bold">{tc(r.title)}</p>}
          {r.subtitle && <p className="text-sm text-muted">{r.subtitle}</p>}
          {r.totalLeft > 0 && <p className="mt-1 text-sm"><b>{r.totalLeft}</b> {plural(r.unit, r.totalLeft)} {t('available')}{r.offers.length > 1 ? ` ${t('from {n} sellers', { n: r.offers.length })}` : ''} {t('for')} {shortDate(query.date)}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">{r.facts.map((f) => <span key={f.label} className="rounded-full bg-paper px-2 py-0.5 text-xs"><span className="text-muted">{f.label}:</span> {f.value}</span>)}</div>
        </div>
        <div className="flex flex-col items-end justify-center gap-1 text-right">
          <span className="flex items-center gap-1 text-xs text-muted">{best.instant && <Zap className="size-3 text-emerald-600" />}{best.label}</span>
          {hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
            <b className="text-2xl">{money(best.price, best.currency)}</b>
            <Fx amount={best.price} currency={best.currency} className="text-xs sm:text-[11px] text-muted" />
            <span className="text-xs text-muted">{best.priceNote}{data.quantity > 1 && best.total != null ? ` · ${t('{amount} for {n}', { amount: money(best.total, best.currency), n: data.quantity })}` : ''}</span>
          </>}
          <StockMeter left={best.left} total={best.capacity} low={best.low} unit={best.unit} className="mt-1" />
          {view ? <>
            <Button size="sm" className="mt-1 rounded-full px-5" onClick={() => onView!(best, r, query)} data-view-trip><Eye className="size-3.5" /> {t('View details')}</Button>
            <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(best, r, query)} data-book-shortcut>{bookLabel === t('Select') ? t('Book now') : bookLabel}</button>
          </> : <Button size="sm" className="mt-1 rounded-full px-5" onClick={() => onBook(best, r, query)}>{bookLabel}</Button>}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 px-5 py-2 text-sm text-muted">
        <span className="flex flex-wrap items-center gap-2">{best.sellerName ? <SupplierTag sellerId={best.sellerId} tier={best.tier} name={best.sellerName} credit={best.creditAvailable} currency={best.currency} price={best.total ?? best.price} instant={best.instant} label={best.label} /> : CATEGORY_MAP[r.category]?.label}{!best.instant && <SlaLine trust={best.trust} />}</span>
        {r.offers.length > 1 && <button className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => setOpen((o) => !o)}>{open ? t('Hide {n} sellers', { n: r.offers.length }) : t('Compare {n} sellers', { n: r.offers.length })} {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</button>}
      </div>
      {open && (
        <div className="divide-y divide-line/70 border-t border-line">
          {r.offers.map((o) => (
            <div key={o.inventoryId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
              <div><p className="flex flex-wrap items-center gap-2 font-semibold"><SupplierTag sellerId={o.sellerId} tier={o.tier} name={o.sellerName ?? t('Seller')} credit={o.creditAvailable} currency={o.currency} price={o.total ?? o.price} instant={o.instant} label={o.label} compact /></p><p className="text-xs text-muted">{o.label}{o.creditAvailable != null ? ` · ${t('credit {amount} available', { amount: money(o.creditAvailable, o.currency) })}` : ''}</p>{!o.instant && <SlaLine trust={o.trust} />}</div>
              <div className="flex items-center gap-4">
                <StockMeter left={o.left} total={o.capacity} low={o.low} unit={o.unit} compact />
                <span className="text-right">{data.pricesHidden || o.price == null ? <span className="text-muted">{hiddenPriceText}</span> : <><b className="block">{money(o.price, o.currency)}</b><span className="text-xs text-muted">{o.priceNote}</span></>}</span>
                <Button size="sm" onClick={() => onBook(o, r, query)}>{bookLabel}</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** "Sat, 05 Sep" for date chips and result lines. */
export const shortDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })

/** A Search page tab: a product, or Transfers (car rate cards searched by route). */
export type SearchTab = InventoryCategory | 'Transfer'
/** The product tabs of the Search page (Flights first). */
// Search tabs in the order the market needs them (owner, 25 Nov 2026): transfers right after holidays.
const ALL_SEARCH_TABS: { key: SearchTab; label: string }[] = [
  { key: 'Airline', label: 'Flights' }, { key: 'Hotel', label: 'Hotels' }, { key: 'Holidays', label: 'Holidays' }, { key: 'AirportService', label: 'Airport services' }, { key: 'Transfer', label: 'Transfers' }, { key: 'Visa', label: 'Visa' },
  { key: 'Activity', label: 'Activities' }, { key: 'Sightseeing', label: 'Sightseeing' }, { key: 'Insurance', label: 'Insurance' }, { key: 'Car', label: 'Car' }, { key: 'Bus', label: 'Bus' },
  { key: 'Rail', label: 'Rail' }, { key: 'Cruise', label: 'Cruise' }, { key: 'Event', label: 'Events' }, { key: 'Mice', label: 'MICE' }, { key: 'Charter', label: 'Charter' },
  { key: 'Helicopter', label: 'Helicopter' },
]
/** The tabs of the products that are on (lib/products.ts); Transfers follows Car. */
export const SEARCH_TABS = ALL_SEARCH_TABS.filter((t) => productOn(t.key === 'Transfer' ? 'Car' : t.key))
/** The tab a search opens on when nothing else is asked for. */
export const FIRST_TAB: SearchTab = SEARCH_TABS[0]?.key ?? 'Event'
/**
 * The product tabs as equal tiles, icon above the name (owner, 24 Nov 2026: the one-line strip showed a horizontal scroll bar on laptops):
 * all in one row on wide screens, two rows of up to 6 on narrower ones (container width, so it fits beside the portal menu too),
 * a swipe row without a scroll bar on phones.
 */
export function SearchTabs({ value, onChange, allowed, deck }: { value: SearchTab; onChange: (c: SearchTab) => void; allowed?: (t: SearchTab) => boolean; deck?: boolean }) {
  const { t } = useT()
  const tabWord: Record<string, string> = { Flights: t('Flights'), Hotels: t('Hotels'), Holidays: t('Holidays'), 'Airport services': t('Airport services'), Transfers: t('Transfers'), Visa: t('Visa'), Activities: t('Activities'), Sightseeing: t('Sightseeing'), Insurance: t('Insurance'), Car: t('Car'), Bus: t('Bus'), Rail: t('Rail'), Cruise: t('Cruise'), Events: t('Events'), MICE: t('MICE'), Charter: t('Charter'), Helicopter: t('Helicopter') }
  const tabs = SEARCH_TABS.filter((x) => !allowed || allowed(x.key))
  const vars = { '--n': tabs.length, '--n6': Math.min(tabs.length, 6) } as CSSProperties
  /** TripGaruda search deck (10 Dec 2026): product pills on the navy banner, the chosen one in gold. */
  if (deck) return (
    <div role="tablist" data-search-tabs data-deck className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
      {tabs.map((tab) => {
        const Icon = tab.key === 'Transfer' ? CarFront : categoryIcon(tab.key)
        const on = value === tab.key
        return (
          <button key={tab.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tab.key)}
            className={cx('inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors',
              on ? 'bg-accent text-deep shadow-[0_8px_18px_-10px_rgb(242_159_5/.95)]' : 'bg-white/[.07] text-white/80 ring-1 ring-white/10 hover:bg-white/15 hover:text-white')}>
            <Icon className={cx('size-4', on ? 'text-deep' : 'text-accent')} /> {tabWord[tab.label] ?? tab.label}
          </button>
        )
      })}
    </div>
  )
  return (
    <div className="@container mb-4">
      <div role="tablist" data-search-tabs style={vars}
        className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 @lg:mx-0 @lg:grid @lg:overflow-visible @lg:px-0 @lg:[grid-template-columns:repeat(var(--n6),minmax(0,1fr))] @5xl:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]">
        {tabs.map((tab) => {
          const Icon = tab.key === 'Transfer' ? CarFront : categoryIcon(tab.key)
          const on = value === tab.key
          return (
            <button key={tab.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tab.key)}
              className={cx('flex min-w-[70px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 py-1.5 text-center text-xs leading-tight font-semibold transition-colors @lg:min-w-0',
                tab.label.includes(' ') ? 'whitespace-normal' : 'whitespace-nowrap',
                on ? 'border-brand bg-brand text-on-brand shadow-card' : 'border-line bg-white text-ink hover:border-brand/50 hover:bg-brand-light/40')}>
              <Icon className="size-[18px]" /> {tabWord[tab.label] ?? tab.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
export const tabFromParams = (sp: URLSearchParams): SearchTab => (SEARCH_TABS.find((t) => t.key === sp.get('cat'))?.key ?? FIRST_TAB)

/** Search results · Showcase look (owner, 27 Nov 2026: "new theme for all the products" → search results): a photo-led card for every product. */
function ShowcaseCard({ r, data, query, onBook, onView, bookLabel, hiddenPriceText, index }: { r: ProductResult; data: ProductResults; query: ProductQuery; onBook: Props['onBook']; onView?: Props['onView']; bookLabel: string; hiddenPriceText: string; index: number }) {
  const best = r.offers[0]
  const Icon = categoryIcon(r.category)
  const hidden = data.pricesHidden || best.price == null
  const view = !!onView && isViewFirst(r.category)
  const { t, tc } = useT()
  const img = r.tour?.images[0] ?? r.image
  const chips = r.tour ? [r.tour.duration, ...(r.tour.languages.length ? [r.tour.languages.slice(0, 2).join(', ')] : [])].filter((x): x is string => !!x) : r.facts.slice(0, 3).map((f) => `${f.label}: ${f.value}`)
  const open = () => (view ? onView!(best, r, query) : onBook(best, r, query))
  return (
    <article className="sr-card tt-rise group flex flex-col overflow-hidden rounded-3xl border border-line-soft bg-white shadow-card transition duration-300 hover:-translate-y-1 hover:shadow-lift" style={{ ['--d' as string]: `${Math.min(index, 8) * 70}ms` }} data-sr-card>
      <button type="button" onClick={open} className="relative block h-40 overflow-hidden text-left" aria-label={tc(r.title)}>
        {img ? <img src={img} alt="" loading="lazy" className="size-full object-cover transition duration-700 group-hover:scale-110" />
          : <div className="grid size-full place-items-center bg-gradient-to-br from-brand to-deep text-white/90"><Icon className="size-14" /></div>}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold text-brand shadow"><Icon className="size-3.5" />{r.tour?.category ?? CATEGORY_MAP[r.category]?.label}</span>
        {best.instant && <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-white shadow"><Zap className="size-3" /> {t('Instant')}</span>}
        <div className="absolute inset-x-3 bottom-3 text-white">
          <p className="line-clamp-2 text-lg leading-snug font-extrabold drop-shadow">{tc(r.title)}</p>
          {(r.subtitle || r.place) && <p className="truncate text-xs text-white/85">{r.subtitle ?? r.place}</p>}
        </div>
      </button>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        {chips.length > 0 && <div className="flex flex-wrap gap-1.5">{chips.map((c) => <span key={c} className="rounded-full bg-paper px-2.5 py-0.5 text-xs">{c}</span>)}</div>}
        {!!r.tour?.highlights.length && <ul className="space-y-0.5 text-xs">{r.tour.highlights.slice(0, 2).map((h) => <li key={h} className="flex items-start gap-1"><Check className="mt-0.5 size-3 shrink-0 text-emerald-600" />{tc(h)}</li>)}</ul>}
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted"><SupplierTag sellerId={best.sellerId} tier={best.tier} name={best.sellerName} credit={best.creditAvailable} currency={best.currency} price={best.total ?? best.price} instant={best.instant} label={best.label} compact />{!best.instant && <SlaLine trust={best.trust} />}</div>
        <StockMeter left={best.left} total={best.capacity} low={best.low} unit={best.unit} compact />
        <div className="mt-auto flex items-end justify-between gap-2 border-t border-line/70 pt-3">
          <div className="min-w-0">{hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
            <span className="block text-[11px] text-muted">{r.offers.length > 1 ? t('from {n} sellers', { n: r.offers.length }) : best.label}</span>
            <b className="text-2xl text-brand">{money(best.price, best.currency)}</b>
            <span className="block text-xs text-muted">{best.priceNote}</span>
            <Fx amount={best.price} currency={best.currency} className="block text-xs text-muted" />
          </>}</div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {view ? <>
              <Button size="sm" className="rounded-full px-4" onClick={() => onView!(best, r, query)} data-view-trip><Eye className="size-3.5" /> {t('View details')}</Button>
              <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(best, r, query)} data-book-shortcut>{bookLabel === t('Select') ? t('Book now') : bookLabel}</button>
            </> : <Button size="sm" className="rounded-full px-5" onClick={() => onBook(best, r, query)}>{best.instant ? <><Zap className="size-3.5" /> {bookLabel}</> : bookLabel}</Button>}
          </div>
        </div>
      </div>
    </article>
  )
}
