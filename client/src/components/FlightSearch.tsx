import { SupplierTag } from './Handshake'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, ChevronDown, ChevronUp, Clock, Lock, Minus, Plane, Plus, Trash2, Zap } from 'lucide-react'
import { airport, searchAirports } from '../lib/airports'
import { money } from '../lib/format'
import { Fx } from '../lib/fx'
import { Button, Empty, ErrorNote, Spinner, cx } from './ui'
import { StockMeter } from './StockMeter'
import { FlightJourney, stopsCount, stopsSummary, viaCodes, type FlightLeg as JourneyLeg } from './FlightJourney'
import { SlaLine, type TrustBadges } from './TrustBadges'
import { useT } from '../lib/i18n'

// ---------------- Types (match FlightService on the server) ----------------

export type TripType = 'OneWay' | 'Return' | 'MultiCity'
export interface LegQuery { from: string; to: string; date: string }
export interface FlightQuery { tripType: TripType; legs: LegQuery[]; adults: number; children: number; infants: number; cabin: string }
export interface FlightOffer {
  offerId: string; source: 'Seller' | 'Api'; sellerName?: string | null; tier?: string | null; sellerId?: number | null; price?: number | null; total?: number | null; currency: string
  how: 'Online' | 'Request' | 'Offline' | 'Own'; instant: boolean; label: string; baggage?: string | null; refund?: string | null; fareType?: string | null; cabin: string
  seatsLeft?: number | null; creditAvailable?: number | null; access?: string | null; inventoryId?: number | null; seatsTotal?: number | null; low?: boolean; trust?: TrustBadges | null
}
export interface FlightSegment {
  airline?: string | null; code?: string | null; flightNumber?: string | null; aircraft?: string | null; from: string; to: string
  fromName?: string | null; toName?: string | null; date: string; depart?: string | null; arrive?: string | null; arrivalDayOffset: number; durationMin?: number | null; stops: string
  /** Connecting flights: every flight with its layover (null = non-stop, or only a stops count on API fares). */
  legs?: JourneyLeg[] | null
}
export interface Flight { key: string; out: FlightSegment; back?: FlightSegment | null; offers: FlightOffer[] }
export interface FlightLeg { index: number; from: string; to: string; date: string; flights: Flight[] }
export type FlightPublicMode = 'Off' | 'LoginToSee' | 'Prices'
export interface FlightOptions { enabled: boolean; roundTripFares: boolean; separateLegs: boolean; multiCity: boolean; portalSearch: boolean; publicMode: FlightPublicMode; maxPassengers: number }
export interface FlightResult { tripType: TripType; legs: FlightLeg[]; roundTrips: Flight[]; pricesHidden: boolean; canBook: boolean; message?: string | null; options: FlightOptions; teaser?: boolean; more?: number }
export interface FlightPick { legIndex: number; flight: Flight; offer: FlightOffer }
/** A route with seats on sale, and its dates (feeds the From / To pickers). */
export interface FlightRoute { from: string; to: string; fromName?: string | null; toName?: string | null; dates: string[]; seats: number }
interface PlaceOption { code: string; city: string; name: string }
const placeOf = (code: string, fallback?: string | null): PlaceOption => { const a = airport(code); return a ? { code, city: a.city, name: a.name } : { code, city: fallback || code, name: fallback ? `${fallback} (${code})` : code } }
const uniqueBy = <T,>(xs: T[], key: (x: T) => string) => [...new Map(xs.map((x) => [key(x), x])).values()]
export type FlightSelection = { kind: 'legs'; picks: FlightPick[] } | { kind: 'roundtrip'; pick: FlightPick }

const CABINS = ['Economy', 'Premium Economy', 'Business', 'First']
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) }
export const paxSeats = (q: FlightQuery) => q.adults + q.children

export function defaultQuery(): FlightQuery {
  return { tripType: 'OneWay', legs: [{ from: '', to: '', date: addDays(7) }, { from: '', to: '', date: addDays(14) }], adults: 1, children: 0, infants: 0, cabin: 'Economy' }
}

/** Search in the address bar, so results can be shared, refreshed or carried through login. */
export function queryToParams(q: FlightQuery): string {
  const p = new URLSearchParams()
  p.set('trip', q.tripType)
  p.set('legs', legsFor(q).map((l) => `${l.from}-${l.to}-${l.date}`).join(','))
  p.set('pax', `${q.adults}-${q.children}-${q.infants}`)
  p.set('cabin', q.cabin)
  return p.toString()
}

export function queryFromParams(sp: URLSearchParams): FlightQuery | null {
  const legs = (sp.get('legs') ?? '').split(',').map((s) => s.match(/^([A-Z]{3})-([A-Z]{3})-(\d{4}-\d{2}-\d{2})$/i)).filter(Boolean)
    .map((m) => ({ from: m![1].toUpperCase(), to: m![2].toUpperCase(), date: m![3] }))
  if (!legs.length) return null
  const trip = (['OneWay', 'Return', 'MultiCity'] as TripType[]).find((t) => t === sp.get('trip')) ?? 'OneWay'
  const [a, c, i] = (sp.get('pax') ?? '1-0-0').split('-').map((x) => Math.max(0, Number(x) || 0))
  if (trip === 'Return' && legs.length === 1) legs.push({ from: legs[0].to, to: legs[0].from, date: legs[0].date })
  return { tripType: trip, legs, adults: Math.max(1, a), children: c ?? 0, infants: i ?? 0, cabin: sp.get('cabin') || 'Economy' }
}

function legsFor(q: FlightQuery): LegQuery[] {
  if (q.tripType === 'OneWay') return [q.legs[0]]
  if (q.tripType === 'Return') return [q.legs[0], { from: q.legs[0].to, to: q.legs[0].from, date: q.legs[1]?.date ?? q.legs[0].date }]
  return q.legs
}

export const toRequest = (q: FlightQuery) => ({ tripType: q.tripType, legs: legsFor(q), adults: q.adults, children: q.children, infants: q.infants, cabin: q.cabin })

export const fmtDuration = (m?: number | null) => (m == null ? null : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`)
export const shortDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })
type TFn = ReturnType<typeof useT>['t']
const howLabel = (h: FlightOffer['how'], t: TFn) => (h === 'Own' ? t('Your stock') : h === 'Online' ? t('Online') : h === 'Offline' ? t('Seller confirms') : t('Request'))

// ---------------- Main component ----------------

interface Props {
  /** Runs the search (agent, portal or public endpoint). */
  search: (req: ReturnType<typeof toRequest>) => Promise<FlightResult>
  cacheKey: string
  /** When given, the From / To pickers offer only routes with seats on sale. */
  routes?: () => Promise<FlightRoute[]>
  options?: FlightOptions
  initial?: FlightQuery | null
  onQueryChange?: (q: FlightQuery) => void
  onBook: (s: FlightSelection, q: FlightQuery) => void
  bookLabel?: string
  hiddenPriceText?: string
}

export default function FlightSearch({ search, cacheKey, routes, options, initial, onQueryChange, onBook, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Select')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const routeList = useQuery({ queryKey: ['flight-routes', cacheKey], queryFn: () => routes!(), enabled: !!routes, staleTime: 60_000 })
  const [form, setForm] = useState<FlightQuery>(() => initial ?? defaultQuery())
  const [submitted, setSubmitted] = useState<FlightQuery | null>(initial ?? null)
  const result = useQuery({
    queryKey: ['flights', cacheKey, submitted && toRequest(submitted)],
    queryFn: () => search(toRequest(submitted!)),
    enabled: !!submitted,
    retry: false,
    staleTime: 60_000,
  })

  const run = (e: FormEvent) => {
    e.preventDefault()
    const q = { ...form, legs: form.legs.map((l) => ({ ...l, from: l.from.toUpperCase(), to: l.to.toUpperCase() })) }
    setSubmitted(q)
    onQueryChange?.(q)
  }

  return (
    <div className="space-y-5">
      <SearchForm form={form} setForm={setForm} onSubmit={run} options={options} loading={result.isFetching} routes={routes ? routeList.data ?? [] : undefined} />
      {submitted && (
        result.isLoading ? <Spinner label={t('Searching flights…')} /> :
        result.error ? <ErrorNote error={result.error} /> :
        result.data ? <Results data={result.data} query={submitted} onBook={onBook} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} /> : null
      )}
    </div>
  )
}

// ---------------- Search form ----------------

function SearchForm({ form, setForm, onSubmit, options, loading, routes }: { form: FlightQuery; setForm: (f: FlightQuery) => void; onSubmit: (e: FormEvent) => void; options?: FlightOptions; loading: boolean; routes?: FlightRoute[] }) {
  const fromOptions = routes && uniqueBy(routes.map((r) => placeOf(r.from, r.fromName)), (p) => p.code)
  const toOptions = (from: string) => routes && uniqueBy(routes.filter((r) => !from || r.from === from).map((r) => placeOf(r.to, r.toName)), (p) => p.code)
  const datesFor = (from: string, to: string) => routes?.find((r) => r.from === from && r.to === to)?.dates.map((d) => d.slice(0, 10)) ?? []
  // When the chosen date has no seats on that route, jump to the first date that has.
  const l0 = form.legs[0], l1 = form.legs[1]
  useEffect(() => {
    if (!routes || !l0.from || !l0.to) return
    const onward = datesFor(l0.from, l0.to)
    const patch: LegQuery[] = [...form.legs]
    let changed = false
    if (onward.length && !onward.includes(l0.date)) { patch[0] = { ...l0, date: onward[0] }; changed = true }
    if (form.tripType === 'Return' && l1) {
      const back = datesFor(l0.to, l0.from).filter((d) => d >= patch[0].date)
      if (back.length && !back.includes(l1.date)) { patch[1] = { ...l1, date: back[0] }; changed = true }
    }
    if (changed) setForm({ ...form, legs: patch })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, l0.from, l0.to, form.tripType])
  const { t } = useT()
  const set = (patch: Partial<FlightQuery>) => setForm({ ...form, ...patch })
  const setLeg = (i: number, patch: Partial<LegQuery>) => set({ legs: form.legs.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const trips: [TripType, string][] = [['OneWay', t('One way')], ['Return', t('Return')], ...(options?.multiCity === false ? [] : [['MultiCity', t('Multi-city')] as [TripType, string]])]
  const switchTrip = (t: TripType) => {
    let legs = form.legs
    if (t === 'MultiCity' && legs.length < 2) legs = [...legs, { from: legs[0].to, to: '', date: legs[0].date }]
    if (t === 'MultiCity' && legs[1] && !legs[1].from) legs = legs.map((l, j) => (j === 1 ? { ...l, from: legs[0].to } : l))
    if (t !== 'MultiCity' && legs.length < 2) legs = [...legs, { from: '', to: '', date: legs[0].date }]
    set({ tripType: t, legs })
  }
  const legCount = form.tripType === 'MultiCity' ? form.legs.length : 1
  return (
    <form onSubmit={onSubmit} className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-line p-1">
          {trips.map(([t, l]) => (
            <button key={t} type="button" onClick={() => switchTrip(t)} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', form.tripType === t ? 'bg-brand text-on-brand' : 'text-ink hover:bg-paper')}>{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <select className="input w-auto" value={form.cabin} onChange={(e) => set({ cabin: e.target.value })} aria-label={t('Cabin class')}>
            {CABINS.map((c) => <option key={c} value={c}>{c === 'Economy' ? t('Economy') : c === 'Premium Economy' ? t('Premium Economy') : c === 'Business' ? t('Business') : t('First')}</option>)}
          </select>
          <PaxPicker form={form} set={set} max={options?.maxPassengers ?? 9} />
        </div>
      </div>

      <div className="space-y-3">
        {Array.from({ length: legCount }, (_, i) => {
          const l = form.legs[i]
          return (
            <div key={i} className="grid items-end gap-3 lg:grid-cols-[1fr_auto_1fr_minmax(0,0.9fr)_auto]">
              <AirportField label={t('From')} value={l.from} allowed={fromOptions} onChange={(v) => setLeg(i, { from: v, ...(routes && l.to && !routes.some((r) => r.from === v && r.to === l.to) ? { to: '' } : {}) })} />
              <button type="button" onClick={() => setLeg(i, { from: l.to, to: l.from })} className="mx-auto mb-4 flex size-10 items-center justify-center rounded-full border border-line bg-white text-ink hover:bg-paper max-lg:hidden" aria-label={t('Swap From and To')}><ArrowLeftRight className="size-4" /></button>
              <AirportField label={t('To')} value={l.to} allowed={toOptions(l.from)} onChange={(v) => { setLeg(i, { to: v }); if (form.tripType === 'MultiCity' && form.legs[i + 1] && !form.legs[i + 1].from) set({ legs: form.legs.map((x, j) => (j === i ? { ...x, to: v } : j === i + 1 ? { ...x, from: v } : x)) }) }} />
              <div className={cx('grid gap-3', form.tripType === 'Return' ? 'grid-cols-2' : 'grid-cols-1')}>
                <label className="block"><span className="label">{t('Depart')}</span>
                  <input type="date" className="input py-3" required min={i > 0 && form.legs[i - 1]?.date ? form.legs[i - 1].date : addDays(0)} value={l.date} onChange={(e) => setLeg(i, { date: e.target.value })} /></label>
                {form.tripType === 'Return' && (
                  <label className="block"><span className="label">{t('Return')}</span>
                    <input type="date" className="input py-3" required min={l.date} value={form.legs[1]?.date ?? ''} onChange={(e) => setLeg(1, { date: e.target.value })} /></label>
                )}
                {routes && l.from && l.to && (
                  <DateChips dates={datesFor(l.from, l.to)} value={l.date} onPick={(d) => setLeg(i, { date: d })} label={form.tripType === 'Return' ? t('Onward') : undefined} className={form.tripType === 'Return' ? 'col-span-2' : ''} />
                )}
                {routes && form.tripType === 'Return' && l.from && l.to && (
                  <DateChips dates={datesFor(l.to, l.from).filter((d) => d >= l.date)} value={form.legs[1]?.date ?? ''} onPick={(d) => setLeg(1, { date: d })} label={t('Return')} className="col-span-2" />
                )}
              </div>
              {i === 0 && legCount === 1 ? (
                <Button type="submit" size="lg" loading={loading} className="h-[50px] px-7">{t('Search')}</Button>
              ) : form.tripType === 'MultiCity' && legCount > 2 ? (
                <button type="button" className="mb-3 p-2 text-muted hover:text-red-600" onClick={() => set({ legs: form.legs.filter((_, j) => j !== i) })} aria-label={t('Remove flight')}><Trash2 className="size-4" /></button>
              ) : <span className="max-lg:hidden" />}
            </div>
          )
        })}
      </div>
      {routes && routes.length === 0 && <p className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm text-muted">{t("No flights are on sale right now. Agencies' flights appear here as soon as they're listed.")}</p>}
      {form.tripType === 'MultiCity' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {form.legs.length < 6 ? <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-brand" onClick={() => { const last = form.legs[form.legs.length - 1]; set({ legs: [...form.legs, { from: last.to, to: '', date: last.date }] }) }}><Plus className="size-4" /> {t('Add another flight')}</button> : <span />}
          <Button type="submit" size="lg" loading={loading}>{t('Search')}</Button>
        </div>
      )}
    </form>
  )
}

function DateChips({ dates, value, onPick, label, className }: { dates: string[]; value: string; onPick: (d: string) => void; label?: string; className?: string }) {
  const { t } = useT()
  return (
    <div className={cx('-mt-1 flex flex-wrap items-center gap-1', className)}>
      <span className="text-[11px] text-muted">{label ? t('{label} dates with seats:', { label }) : t('Dates with seats:')}</span>
      {dates.length === 0 ? <span className="text-[11px] text-muted">{t('none')}</span> : dates.slice(0, 8).map((d) => (
        <button type="button" key={d} onClick={() => onPick(d)} className={cx('rounded-full border px-2 py-0.5 text-[11px] font-semibold', d === value ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>{shortDate(d)}</button>
      ))}
      {dates.length > 8 && <span className="text-[11px] text-muted">{t('+{n} more', { n: dates.length - 8 })}</span>}
    </div>
  )
}

function AirportField({ label, value, onChange, allowed }: { label: string; value: string; onChange: (code: string) => void; allowed?: PlaceOption[] }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const a = airport(value) ?? allowed?.find((x) => x.code === value)
  const list = useMemo(() => {
    if (!allowed) return searchAirports(q)
    const t = q.trim().toLowerCase()
    return allowed.filter((x) => !t || `${x.code} ${x.city} ${x.name}`.toLowerCase().includes(t))
  }, [q, allowed])
  const typedOk = (code: string) => !allowed || allowed.some((x) => x.code === code)
  const close = useRef<number | null>(null)
  const pick = (code: string) => { onChange(code); setOpen(false); setQ('') }
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(true)} className={cx('block w-full rounded-xl border bg-white px-4 py-2.5 text-left', open ? 'border-brand ring-2 ring-brand/20' : 'border-line hover:border-brand/50')}>
        <span className="label mb-0">{label}</span>
        {open ? (
          <input autoFocus className="w-full bg-transparent py-1 text-lg font-bold outline-none" placeholder={t('City or airport code')} value={q}
            onChange={(e) => { setQ(e.target.value); setHi(0) }}
            onBlur={() => { close.current = window.setTimeout(() => { setOpen(false); if (/^[a-z]{3}$/i.test(q.trim()) && !list.length && typedOk(q.trim().toUpperCase())) onChange(q.trim().toUpperCase()); setQ('') }, 150) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
              if (e.key === 'Enter') { e.preventDefault(); if (list[hi]) pick(list[hi].code); else if (/^[a-z]{3}$/i.test(q.trim()) && typedOk(q.trim().toUpperCase())) pick(q.trim().toUpperCase()) }
              if (e.key === 'Escape') setOpen(false)
            }} />
        ) : (
          <>
            <span className={cx('block text-xl font-bold', !value && 'text-muted/60')}>{value || t('Select')}</span>
            <span className="block truncate text-xs text-muted">{a ? `${a.city} · ${a.name}` : value ? t('Airport code') : allowed ? t('{n} with flights on sale', { n: allowed.length }) : t('City or airport')}</span>
          </>
        )}
      </button>
      {open && (
        <ul className="hx-pop absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-white py-1 shadow-lg" onMouseDown={() => { if (close.current) clearTimeout(close.current) }}>
          {list.map((x, k) => (
            <li key={x.code}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x.code)} className={cx('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', k === hi ? 'bg-brand-light' : 'hover:bg-paper')}>
                <span className="w-10 font-mono font-bold text-brand">{x.code}</span>
                <span className="min-w-0"><span className="block font-semibold">{x.city}</span><span className="block truncate text-xs text-muted">{x.name}</span></span>
              </button>
            </li>
          ))}
          {!list.length && <li className="px-3 py-2 text-sm text-muted">{allowed ? (allowed.length ? t('No flights on sale from/to here.') : t('No flights on sale yet.')) : /^[a-z]{3}$/i.test(q.trim()) ? t('Press Enter to use {code}', { code: q.trim().toUpperCase() }) : t('No airport found. Type a 3-letter code.')}</li>}
        </ul>
      )}
    </div>
  )
}

function PaxPicker({ form, set, max }: { form: FlightQuery; set: (p: Partial<FlightQuery>) => void; max: number }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  const { t } = useT()
  const seats = form.adults + form.children
  const rows: [keyof Pick<FlightQuery, 'adults' | 'children' | 'infants'>, string, string, number, number][] = [
    ['adults', t('Adults'), t('12+ years'), 1, max - form.children],
    ['children', t('Children'), t('2–11 years'), 0, max - form.adults],
    ['infants', t('Infants'), t('Under 2, on lap'), 0, form.adults],
  ]
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="input w-auto text-left whitespace-nowrap" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {form.adults > 1 ? t('{n} adults', { n: form.adults }) : t('{n} adult', { n: form.adults })} · {t('{n} child', { n: form.children })} · {t('{n} infant', { n: form.infants })}
      </button>
      {open && (
        <div className="hx-pop absolute right-0 z-30 mt-1 w-64 space-y-3 rounded-xl border border-line bg-white p-4 shadow-lg">
          {rows.map(([k, l, hint, min, mx]) => (
            <div key={k} className="flex items-center justify-between">
              <span><span className="block text-sm font-semibold">{l}</span><span className="text-xs text-muted">{hint}</span></span>
              <span className="flex items-center gap-2">
                <button type="button" className="flex size-7 items-center justify-center rounded-full border border-line disabled:opacity-30" disabled={form[k] <= min} onClick={() => set({ [k]: form[k] - 1, ...(k === 'adults' && form.infants > form.adults - 1 ? { infants: form.adults - 1 } : {}) })} aria-label={t('Fewer {what}', { what: l })}><Minus className="size-3.5" /></button>
                <span className="w-5 text-center font-semibold">{form[k]}</span>
                <button type="button" className="flex size-7 items-center justify-center rounded-full border border-line disabled:opacity-30" disabled={form[k] >= mx} onClick={() => set({ [k]: form[k] + 1 })} aria-label={t('More {what}', { what: l })}><Plus className="size-3.5" /></button>
              </span>
            </div>
          ))}
          <p className="text-xs text-muted">{seats > 1 ? t('{n} seats.', { n: seats }) : t('{n} seat.', { n: seats })} {t('Up to {max} passengers per search.', { max })}</p>
          <Button type="button" size="sm" className="w-full" onClick={() => setOpen(false)}>{t('Done')}</Button>
        </div>
      )}
    </div>
  )
}

// ---------------- Results ----------------

type Sort = 'cheapest' | 'fastest' | 'earliest' | 'latest'
const TIME_SLOTS: [string, string, number, number][] = [['early', 'Before 6 AM', 0, 6], ['morning', '6 AM – 12 PM', 6, 12], ['afternoon', '12 PM – 6 PM', 12, 18], ['night', 'After 6 PM', 18, 24]]
const hourOf = (t?: string | null) => (t ? Number(t.slice(0, 2)) : -1)

function Results({ data, query, onBook, bookLabel, hiddenPriceText }: { data: FlightResult; query: FlightQuery; onBook: Props['onBook']; bookLabel: string; hiddenPriceText: string }) {
  const separate = data.legs.length > 0
  const [mode, setMode] = useState<'legs' | 'roundtrip'>(separate ? 'legs' : 'roundtrip')
  const { t } = useT()
  const [step, setStep] = useState(0)
  const [picks, setPicks] = useState<(FlightPick | undefined)[]>([])
  useEffect(() => { setStep(0); setPicks([]); setMode(data.legs.length > 0 ? 'legs' : 'roundtrip') }, [data])

  if (data.message && !data.legs.some((l) => l.flights.length) && !data.roundTrips.length)
    return <Empty title={t('No flights found')}>{data.message}</Empty>

  const legs = data.legs
  const flights = mode === 'roundtrip' ? data.roundTrips : legs[step]?.flights ?? []
  const multi = legs.length > 1
  const choose = (flight: Flight, offer: FlightOffer) => {
    if (mode === 'roundtrip') return onBook({ kind: 'roundtrip', pick: { legIndex: 0, flight, offer } }, query)
    if (!multi) return onBook({ kind: 'legs', picks: [{ legIndex: 0, flight, offer }] }, query)
    const next = [...picks]; next[step] = { legIndex: step, flight, offer }; setPicks(next)
    const missing = legs.findIndex((_, k) => !next[k])
    if (missing >= 0) setStep(missing)
  }
  const title = mode === 'roundtrip' ? `${legs[0]?.from ?? query.legs[0].from} ⇄ ${legs[0]?.to ?? query.legs[0].to}` : legs[step] ? t('{from} to {to}', { from: airport(legs[step].from)?.city ?? legs[step].from, to: airport(legs[step].to)?.city ?? legs[step].to }) : ''

  return (
    <div className="space-y-4">
      {data.tripType === 'Return' && data.roundTrips.length > 0 && separate && (
        <div className="inline-flex rounded-full border border-line bg-white p-1">
          <button onClick={() => setMode('legs')} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', mode === 'legs' ? 'bg-brand text-on-brand' : 'hover:bg-paper')}>{t('Pick onward + return')}</button>
          <button onClick={() => setMode('roundtrip')} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', mode === 'roundtrip' ? 'bg-brand text-on-brand' : 'hover:bg-paper')}>{t('Round-trip fares ({n})', { n: data.roundTrips.length })}</button>
        </div>
      )}
      {mode === 'legs' && multi && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {legs.map((l, k) => {
            const p = picks[k]
            return (
              <button key={k} onClick={() => setStep(k)} className={cx('rounded-xl border bg-white p-3 text-left', step === k ? 'border-brand ring-2 ring-brand/20' : 'border-line')}>
                <span className="text-xs font-semibold text-muted uppercase">{data.tripType === 'Return' ? (k === 0 ? t('Onward') : t('Return')) : t('Flight {n}', { n: k + 1 })} · {shortDate(l.date)}</span>
                <span className="block font-bold">{l.from} → {l.to}</span>
                <span className={cx('block text-xs', p ? 'text-emerald-700' : 'text-muted')}>{p ? `${p.flight.out.airline ?? ''} ${p.flight.out.flightNumber ?? ''} · ${p.flight.out.depart ?? ''} · ${p.offer.price != null ? money(p.offer.price, p.offer.currency) : ''}` : (l.flights.length === 1 ? t('{n} option · choose one', { n: l.flights.length }) : t('{n} options · choose one', { n: l.flights.length }))}</span>
              </button>
            )
          })}
        </div>
      )}
      <FlightList key={`${mode}-${step}-${flights.length}-${flights[0]?.key ?? ""}-${data.legs.map((l) => l.date).join()}`} flights={flights} title={title} query={query} hidden={data.pricesHidden} hiddenPriceText={hiddenPriceText}
        onSelect={choose} bookLabel={multi && mode === 'legs' ? t('Choose') : bookLabel} selectedKey={mode === 'legs' ? picks[step]?.offer.offerId : undefined} roundTrip={mode === 'roundtrip'} />
      {mode === 'legs' && multi && picks.some(Boolean) && (
        <PickBar picks={picks} legs={legs} query={query} hidden={data.pricesHidden} onContinue={() => onBook({ kind: 'legs', picks: picks as FlightPick[] }, query)} bookLabel={bookLabel} />
      )}
    </div>
  )
}

function PickBar({ picks, legs, query, hidden, onContinue, bookLabel }: { picks: (FlightPick | undefined)[]; legs: FlightLeg[]; query: FlightQuery; hidden: boolean; onContinue: () => void; bookLabel: string }) {
  const { t } = useT()
  const done = legs.every((_, k) => picks[k])
  const totals = new Map<string, number>()
  for (const p of picks) if (p?.offer.total != null) totals.set(p.offer.currency, (totals.get(p.offer.currency) ?? 0) + p.offer.total)
  return (
    <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/30 bg-white p-4 shadow-xl">
      <div className="text-sm">
        <p className="font-semibold">{t('{n} of {total} flights chosen', { n: picks.filter(Boolean).length, total: legs.length })}</p>
        {!hidden && totals.size > 0 && <p className="text-muted">{paxSeats(query) > 1 ? t('Total for {n} seats:', { n: paxSeats(query) }) : t('Total for {n} seat:', { n: paxSeats(query) })} <b className="text-ink">{[...totals].map(([c, v]) => money(v, c)).join(' + ')}</b></p>}
      </div>
      <Button variant="accent" disabled={!done} onClick={onContinue}>{done ? t('{action} {n} flights', { action: bookLabel, n: legs.length }) : t('Choose every flight')}</Button>
    </div>
  )
}

function FlightList({ flights, title, query, hidden, hiddenPriceText, onSelect, bookLabel, selectedKey, roundTrip }: {
  flights: Flight[]; title: string; query: FlightQuery; hidden: boolean; hiddenPriceText: string; onSelect: (f: Flight, o: FlightOffer) => void; bookLabel: string; selectedKey?: string; roundTrip: boolean
}) {
  const { t } = useT()
  const prices = flights.map((f) => f.offers[0]?.price).filter((p): p is number => p != null)
  const ceiling = prices.length ? Math.ceil(Math.max(...prices)) : 0
  const floor = prices.length ? Math.floor(Math.min(...prices)) : 0
  const currency = flights[0]?.offers[0]?.currency ?? 'INR'
  const [maxFare, setMaxFare] = useState(ceiling)
  // Stops in three groups (owner, 26 Nov 2026), from the legs or the stops text (API fares), on both directions of a round trip.
  const stopGroup = (f: Flight) => { const n = Math.max(stopsCount(f.out), f.back ? stopsCount(f.back) : 0); return n === 0 ? '0' : n === 1 ? '1' : '2' }
  const STOP_LABEL: Record<string, string> = { '0': t('Non-stop'), '1': t('1 stop'), '2': t('2+ stops') }
  const allStops = [...new Set(flights.map(stopGroup))].sort()
  const viaOf = (f: Flight) => [...viaCodes(f.out), ...(f.back ? viaCodes(f.back) : [])]
  const allVia = [...new Set(flights.flatMap(viaOf))].sort()
  const [via, setVia] = useState<string[]>([])
  const allHow = [...new Set(flights.flatMap((f) => f.offers.map((o) => o.how)))]
  const allAirlines = [...new Set(flights.map((f) => f.out.airline ?? 'Other'))].sort()
  const [stops, setStops] = useState<string[]>(allStops)
  const [how, setHow] = useState<string[]>(allHow)
  const [airlines, setAirlines] = useState<string[]>(allAirlines)
  const [slots, setSlots] = useState<string[]>([])
  const [sort, setSort] = useState<Sort>('cheapest')
  const [showFilters, setShowFilters] = useState(false)
  // Supplier filter + handshake marking (owner, 24 Nov 2026).
  const allSellers = [...new Map(flights.flatMap((f) => f.offers).filter((o) => o.source === 'Seller' && o.sellerName).map((o) => [o.sellerName!, o.creditAvailable != null])).entries()]
    .sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
  const [seller, setSeller] = useState('')
  const ownNames = new Set(flights.flatMap((f) => f.offers).flatMap((o) => o.how === 'Own' && o.sellerName ? [o.sellerName] : []))
  const [hsOnly, setHsOnly] = useState(false)

  const shown = flights
    .map((f) => ({ ...f, offers: f.offers.filter((o) => how.includes(o.how) && (!seller || o.sellerName === seller) && (!hsOnly || o.creditAvailable != null)) }))
    .filter((f) => f.offers.length > 0 && stops.includes(stopGroup(f)) && airlines.includes(f.out.airline ?? 'Other'))
    .filter((f) => !via.length || viaOf(f).some((v) => via.includes(v)))
    .filter((f) => hidden || f.offers[0].price == null || f.offers[0].price <= maxFare)
    .filter((f) => !slots.length || slots.some((s) => { const t = TIME_SLOTS.find((x) => x[0] === s)!; const h = hourOf(f.out.depart); return h >= t[2] && h < t[3] }))
    .sort((a, b) => {
      if (sort === 'fastest') return (a.out.durationMin ?? 9999) - (b.out.durationMin ?? 9999)
      if (sort === 'earliest') return (a.out.depart ?? '99').localeCompare(b.out.depart ?? '99')
      if (sort === 'latest') return (b.out.depart ?? '').localeCompare(a.out.depart ?? '')
      return (a.offers[0].price ?? 0) - (b.offers[0].price ?? 0)
    })
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const filters = (
    <div className="space-y-5 rounded-2xl border border-line bg-white p-5">
      <p className="font-bold">{t('Filters')}</p>
      {!hidden && ceiling > floor && (
        <div>
          <p className="text-sm">{t('Max fare')} <b>{money(maxFare, currency)}</b></p>
          <input type="range" className="mt-2 w-full accent-brand" min={floor} max={ceiling} step={Math.max(1, Math.round((ceiling - floor) / 100))} value={maxFare} onChange={(e) => setMaxFare(Number(e.target.value))} aria-label={t('Maximum fare')} />
        </div>
      )}
      {allSellers.length > 0 && (
        <div data-supplier-filter><p className="label">{t('Supplier')}</p>
          <select className="input" value={seller} onChange={(e) => setSeller(e.target.value)} aria-label={t('Supplier')}>
            <option value="">{t('All suppliers ({n})', { n: allSellers.length })}</option>
            {allSellers.map(([n, hs]) => <option key={n} value={n}>{ownNames.has(n) ? '★ ' : hs ? '🤝 ' : ''}{n}{ownNames.has(n) ? ` ${t('(my own stock)')}` : ''}</option>)}
          </select>
          {allSellers.some(([, hs]) => hs) && <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={hsOnly} onChange={(e) => setHsOnly(e.target.checked)} /> 🤝 {t('Handshake suppliers only')}</label>}
        </div>
      )}
      <div data-stops-filter><FilterGroup title={t('Stops')} items={allStops.map((s) => [s, STOP_LABEL[s]])} checked={stops} onToggle={(v) => toggle(stops, setStops, v)} /></div>
      {allVia.length > 0 && <div data-via-filter><FilterGroup title={t('Via airport')} items={allVia.map((v) => [v, `${v}${airport(v) ? ` · ${airport(v)!.city}` : ''}`])} checked={via} onToggle={(v) => toggle(via, setVia, v)} /></div>}
      <FilterGroup title={t('How it books')} items={allHow.map((h) => [h, howLabel(h as FlightOffer['how'], t)])} checked={how} onToggle={(v) => toggle(how, setHow, v)} />
      {allAirlines.length > 1 && <FilterGroup title={t('Airlines')} items={allAirlines.map((a) => [a, a])} checked={airlines} onToggle={(v) => toggle(airlines, setAirlines, v)} />}
      <FilterGroup title={t('Departure')} items={TIME_SLOTS.map((x) => [x[0], x[0] === 'early' ? t('Before 6 AM') : x[0] === 'morning' ? t('6 AM – 12 PM') : x[0] === 'afternoon' ? t('12 PM – 6 PM') : t('After 6 PM')])} checked={slots} onToggle={(v) => toggle(slots, setSlots, v)} />
    </div>
  )

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      <aside className={cx('lg:block', showFilters ? 'block' : 'hidden')}>{filters}</aside>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{shown.length === 1 ? t('{n} option', { n: shown.length }) : t('{n} options', { n: shown.length })} · {title}</p>
          <div className="flex gap-2">
            <button className="input w-auto lg:hidden" onClick={() => setShowFilters((s) => !s)}>{showFilters ? t('Hide filters') : t('Filters')}</button>
            <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('Sort')}>
              <option value="cheapest">{t('Cheapest')}</option><option value="fastest">{t('Fastest')}</option><option value="earliest">{t('Earliest departure')}</option><option value="latest">{t('Latest departure')}</option>
            </select>
          </div>
        </div>
        {!shown.length ? <Empty title={t('No flights match')}>{t('Change the filters to see more options.')}</Empty> :
          shown.map((f) => <FlightCard key={f.key} flight={f} query={query} hidden={hidden} hiddenPriceText={hiddenPriceText} onSelect={onSelect} bookLabel={bookLabel} selectedKey={selectedKey} roundTrip={roundTrip} />)}
      </div>
    </div>
  )
}

function FilterGroup({ title, items, checked, onToggle }: { title: string; items: [string, string][]; checked: string[]; onToggle: (v: string) => void }) {
  return (
    <div>
      <p className="label">{title}</p>
      <div className="space-y-1.5">
        {items.map(([v, l]) => (
          <label key={v} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-brand" checked={checked.includes(v)} onChange={() => onToggle(v)} /> {l}
          </label>
        ))}
      </div>
    </div>
  )
}

function Segment({ s }: { s: FlightSegment }) {
  const { t } = useT()
  return (
    <div className="grid grid-cols-[auto_1fr] items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-brand text-sm font-bold text-on-brand">{s.code ?? <Plane className="size-5" />}</span>
        <span className="min-w-0">
          <span className="block truncate font-bold">{s.airline ?? t('Airline')}</span>
          <span className="block truncate text-xs text-muted">{[s.flightNumber, s.aircraft].filter(Boolean).join(' · ') || t('Flight details from the seller')}</span>
        </span>
      </div>
      <div className="col-span-2 flex items-center justify-center gap-4 sm:col-span-1">
        <span className="text-center"><b className="block text-xl">{s.depart ?? '--:--'}</b><span className="text-sm">{s.from}</span></span>
        <span className="flex min-w-24 flex-col items-center text-xs text-muted">
          <Plane className="size-4" />
          <span>{fmtDuration(s.durationMin) ?? ''}</span>
          <span className="w-full border-t border-dashed border-line" />
          <span className={cx(s.legs && s.legs.length > 1 && 'font-semibold text-amber-800')} data-stops-summary>{stopsSummary(s)}</span>
        </span>
        <span className="text-center"><b className="block text-xl">{s.arrive ?? '--:--'}{s.arrivalDayOffset > 0 && <sup className="ml-0.5 text-xs text-accent">+{s.arrivalDayOffset}</sup>}</b><span className="text-sm">{s.to}</span></span>
      </div>
    </div>
  )
}

function FlightCard({ flight, query, hidden, hiddenPriceText, onSelect, bookLabel, selectedKey, roundTrip }: {
  flight: Flight; query: FlightQuery; hidden: boolean; hiddenPriceText: string; onSelect: (f: Flight, o: FlightOffer) => void; bookLabel: string; selectedKey?: string; roundTrip: boolean
}) {
  const [open, setOpen] = useState(false)
  const { t } = useT()
  const [details, setDetails] = useState(false)
  const hasLegs = !!(flight.out.legs?.length || flight.back?.legs?.length)
  const best = flight.offers[0]
  const seats = paxSeats(query)
  const sellers = flight.offers.length
  const selected = flight.offers.some((o) => o.offerId === selectedKey)
  return (
    <div className={cx('rounded-2xl border bg-white p-4 sm:p-5', selected ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-line')}>
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          {roundTrip && <p className="text-xs font-semibold text-muted uppercase">{t('Onward')} · {shortDate(flight.out.date)}</p>}
          <Segment s={flight.out} />
          {flight.back && <><p className="text-xs font-semibold text-muted uppercase">{t('Return')} · {shortDate(flight.back.date)}</p><Segment s={flight.back} /></>}
        </div>
        <div className="flex flex-col items-end justify-center gap-1 text-right">
          <span className="flex items-center gap-1 text-xs text-muted">{best.instant && <Zap className="size-3 text-emerald-600" />}{best.label}</span>
          {hidden || best.price == null ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
            <b className="text-2xl text-ink">{money(best.price, best.currency)}</b>
            <Fx amount={best.price} currency={best.currency} className="text-[11px] text-muted" />
            <span className="text-xs text-muted">{roundTrip ? `${t('return,')} ` : ''}{t('per seat')}{seats > 1 ? ` · ${t('{amount} for {n}', { amount: money(best.total, best.currency), n: seats })}` : ''}</span>
          </>}
          <StockMeter left={best.seatsLeft} total={best.seatsTotal} low={best.low} unit="seat" className="mt-1" />
          {sellers > 1 && <span className="text-[11px] text-muted">{flight.offers.reduce((s, o) => s + (o.seatsLeft ?? 0), 0)} {t('seats from {n} sellers', { n: sellers })}</span>}
          <Button size="sm" className="mt-1 rounded-full px-5" variant={selected ? 'outline' : 'primary'} onClick={() => onSelect(flight, best)}>{selected && selectedKey === best.offerId ? t('Chosen') : bookLabel}</Button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3 text-sm text-muted">
        <span className="flex flex-wrap items-center gap-2">{[best.baggage, best.refund].filter(Boolean).join(' · ') || (best.source === 'Seller' && best.sellerName ? null : best.cabin)}{best.sellerName && best.source === 'Seller' && <SupplierTag sellerId={best.sellerId} tier={best.tier} name={best.sellerName} credit={best.creditAvailable} currency={best.currency} price={best.total ?? best.price} instant={best.instant} label={best.label} compact />}{!best.instant && best.source === 'Seller' && <SlaLine trust={best.trust} />}</span>
        {hasLegs && (
          <button className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => setDetails((d) => !d)} data-flight-details>
            {details ? t('Hide details') : t('Flight details')} {details ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        )}
        {sellers > 1 && (
          <button className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => setOpen((o) => !o)}>
            {open ? t('Hide {n} sellers', { n: sellers }) : t('Compare {n} sellers', { n: sellers })} {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        )}
      </div>
      {details && hasLegs && (
        <div className="mt-3 space-y-3 rounded-xl bg-paper p-3">
          {flight.out.legs && flight.out.legs.length > 1 && <FlightJourney legs={flight.out.legs} title={flight.back ? t('Onward') : undefined} />}
          {flight.back?.legs && flight.back.legs.length > 1 && <FlightJourney legs={flight.back.legs} title={t('Return')} />}
        </div>
      )}
      {open && (
        <div className="mt-3 divide-y divide-line/70 rounded-xl border border-line">
          {flight.offers.map((o) => (
            <OfferRow key={o.offerId} offer={o} seats={seats} hidden={hidden} hiddenPriceText={hiddenPriceText} chosen={o.offerId === selectedKey}
              action={<Button size="sm" variant={o.offerId === selectedKey ? 'outline' : 'primary'} onClick={() => onSelect(flight, o)}>{o.offerId === selectedKey ? t('Chosen') : bookLabel}</Button>} />
          ))}
        </div>
      )}
    </div>
  )
}

function OfferRow({ offer: o, seats, hidden, hiddenPriceText, chosen, action }: { offer: FlightOffer; seats: number; hidden: boolean; hiddenPriceText: string; chosen: boolean; action: ReactNode }) {
  const { t } = useT()
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-3 p-3 text-sm', chosen && 'bg-emerald-50')}>
      <div className="min-w-0">
        {o.source === 'Seller' ? <SupplierTag sellerId={o.sellerId} tier={o.tier} name={o.sellerName ?? t('Seller')} credit={o.creditAvailable} currency={o.currency} price={o.total ?? o.price} instant={o.instant} label={o.label} />
          : <p className="font-semibold">{o.sellerName ?? t('Airline')}</p>}
        <p className="text-xs text-muted">{[o.label, o.baggage, o.refund].filter(Boolean).join(' · ')}</p>
        {!o.instant && o.source === 'Seller' && <SlaLine trust={o.trust} />}
      </div>
      <div className="flex items-center gap-4">
        <StockMeter left={o.seatsLeft} total={o.seatsTotal} low={o.low} unit="seat" compact />
        <span className="text-right">
          {hidden || o.price == null ? <span className="text-muted">{hiddenPriceText}</span> : <>
            <b className="block">{money(o.price, o.currency)}</b>
            <span className="text-xs text-muted">{seats > 1 ? t('{amount} total', { amount: money(o.total, o.currency) }) : t('per seat')}</span>
          </>}
        </span>
        {action}
      </div>
    </div>
  )
}

export function SelectionSummary({ selection, query }: { selection: FlightSelection; query: FlightQuery }) {
  const { t } = useT()
  const picks = selection.kind === 'roundtrip' ? [selection.pick] : selection.picks
  return (
    <div className="space-y-2">
      {picks.map((p, k) => (
        <div key={k} className="rounded-lg bg-paper p-3 text-sm">
          <p className="font-semibold">
            {p.flight.out.from} → {p.flight.out.to}{p.flight.back ? ` ⇄ ${t('return')} ${shortDate(p.flight.back.date)}` : ''} · {shortDate(p.flight.out.date)}
          </p>
          <p className="flex flex-wrap items-center gap-x-2 text-muted">
            <span>{p.flight.out.airline} {p.flight.out.flightNumber}</span>
            {p.flight.out.depart && <span className="flex items-center gap-1"><Clock className="size-3" /> {p.flight.out.depart}–{p.flight.out.arrive}</span>}
            <span>· {p.offer.sellerName ?? t('Seller')} · {howLabel(p.offer.how, t)}</span>
          </p>
          {p.flight.out.legs && p.flight.out.legs.length > 1 && <FlightJourney legs={p.flight.out.legs} compact className="mt-2" />}
          {p.flight.back?.legs && p.flight.back.legs.length > 1 && <FlightJourney legs={p.flight.back.legs} title={t('Return')} compact className="mt-2" />}
          {p.offer.total != null && <p className="mt-1">{paxSeats(query) > 1 ? t('{amount} for {n} seats', { amount: money(p.offer.total, p.offer.currency), n: paxSeats(query) }) : t('{amount} for {n} seat', { amount: money(p.offer.total, p.offer.currency), n: paxSeats(query) })}</p>}
        </div>
      ))}
    </div>
  )
}

/** Just the search box (home page): sends the search somewhere else to show results. */
export function FlightSearchBox({ options, onSearch, routes }: { options?: FlightOptions; onSearch: (q: FlightQuery) => void; routes?: () => Promise<FlightRoute[]> }) {
  const [form, setForm] = useState<FlightQuery>(defaultQuery)
  const routeList = useQuery({ queryKey: ['flight-routes', 'box'], queryFn: () => routes!(), enabled: !!routes, staleTime: 60_000 })
  return <SearchForm form={form} setForm={setForm} options={options} loading={false} routes={routes ? routeList.data ?? [] : undefined} onSubmit={(e) => { e.preventDefault(); onSearch(form) }} />
}
