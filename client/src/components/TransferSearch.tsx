import { confirmBox } from './Dialogs'
import { SupplierTag } from './Handshake'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Briefcase, CarFront, Gauge, Lock, Moon, Send, Users, Zap } from 'lucide-react'
import { ApiError, api } from '../lib/api'
import { PlaceInput } from './PlaceInput'
import { money } from '../lib/format'
import { Fx } from '../lib/fx'
import { Button, Empty, ErrorNote, Input, Spinner, Textarea, cx } from './ui'
import { TransferFacts, type TransferTrip } from './RateCard'
import { SlaLine, type TrustBadges } from './TrustBadges'
import { MapPickButton, RouteMap, placeLabel } from './TransferMap'
import { useT } from '../lib/i18n'

// ---------------- Types (match ProductSearch.cs) ----------------

export interface TransferPlace { from: string; kind: string; to: string[] }
export interface TransferOptions { pickups: TransferPlace[] }
export interface TransferQuery { from: string; to: string; pickupAt: string; adults: number; children: number; infants: number; bags: number; return: boolean; returnAt?: string | null }
export interface TransferOffer {
  inventoryId: number; optionId: string; title: string; vehicleType?: string | null; vehicleClass?: string | null; model?: string | null; image?: string | null
  seats?: number | null; bags?: number | null; shared: boolean; minutes?: number | null; freeWaitMinutes?: number | null; meetGreet: boolean; vehicles: number
  price?: number | null; total?: number | null; currency: string; how: string; instant: boolean; label: string; sellerName?: string | null; tier?: string | null; sellerId?: number | null; creditAvailable?: number | null
  trust?: TrustBadges | null; freeCancelHours?: number | null; from: string; to: string; reverse: boolean; nightSurcharge: boolean; extras: string[]; vehicleId?: string | null
}
export interface TransferDistance { km: number; minutes: number; source: string; fromCity?: string | null; toCity?: string | null; fromLat?: number | null; fromLng?: number | null; toLat?: number | null; toLng?: number | null }
export interface ApproxFare { type: string; seats: number; vehicles: number; price: number; currency: string }
/** Transfer limits (2 Dec 2026): different country / too far. ok / warn (go on, with care) / block (refused) + the reasons. */
export interface TransferLimit { level: 'ok' | 'warn' | 'block'; reasons: string[]; fromCountry?: string | null; toCountry?: string | null; km?: number | null }
export interface TransferResults { offers: TransferOffer[]; pricesHidden: boolean; canBook: boolean; message?: string | null; distance?: TransferDistance | null; canRequest?: boolean; approx?: ApproxFare[] | null; limit?: TransferLimit | null }

/** The warning / block note for a trip (amber = warn, red = block). */
export function LimitNotice({ limit }: { limit?: TransferLimit | null }) {
  const { t } = useT()
  if (!limit || limit.level === 'ok' || !limit.reasons.length) return null
  const block = limit.level === 'block'
  return (
    <div className={cx('rounded-xl border px-3 py-2 text-sm', block ? 'border-red-200 bg-red-50 text-red-900' : 'border-amber-200 bg-amber-50 text-amber-900')} role={block ? 'alert' : 'status'} data-transfer-limit={limit.level}>
      <p className="font-semibold">{block ? t('This transfer is not allowed') : t('Please check before booking')}</p>
      <ul className="mt-0.5 list-disc ps-5">{limit.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
    </div>
  )
}

/** The journey to carry into the booking (the link's ?transfer=...). */
export function tripFor(q: TransferQuery, o: TransferOffer): TransferTrip {
  return { return: q.return, pickupAt: q.pickupAt, flightNumber: '', adults: q.adults, children: q.children, infants: q.infants, bags: q.bags, pickupAddress: '', dropAddress: '', returnAt: q.return ? q.returnAt ?? null : null, returnFlightNumber: '', reverse: o.reverse,
    ...(o.optionId === 'km' ? { from: q.from, to: q.to } : {}) }
}
export const transferParam = (q: TransferQuery, o: TransferOffer) => encodeURIComponent(JSON.stringify({ optionId: o.optionId, trip: tripFor(q, o), vehicleId: o.vehicleId ?? null }))

const tomorrow = () => { const t = new Date(); t.setDate(t.getDate() + 1); return t.toISOString().slice(0, 10) }

interface Props {
  cacheKey: string
  loadOptions: () => Promise<TransferOptions>
  search: (q: TransferQuery) => Promise<TransferResults>
  onBook: (o: TransferOffer, q: TransferQuery) => void
  bookLabel?: string
  hiddenPriceText?: string
  /** 'agent': the transfer request form (logged-in agency); 'login': a link to log in; none: no requests (agency websites). */
  request?: 'agent' | 'login'
}

/**
 * Transfers search: airport / station → zone (or back), date and time, passengers and bags, one way or return.
 * Lists every vehicle that serves the route and fits the group, with the price for the whole journey.
 */
export default function TransferSearch({ cacheKey, loadOptions, search, onBook, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn, request }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Select')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const opts = useQuery({ queryKey: ['transfer-options', cacheKey], queryFn: loadOptions, staleTime: 60_000 })
  const [q, setQ] = useState<TransferQuery | null>(null)
  const res = useQuery({ queryKey: ['transfers', cacheKey, q], queryFn: () => search(q!), enabled: !!q, retry: false })
  return (
    <div className="space-y-4">
      <TransferForm options={opts.data} loading={res.isFetching} onSubmit={setQ} />
      {opts.isLoading && <Spinner />}
      {res.error && <ErrorNote error={res.error} />}
      {res.isFetching && !res.data ? <Spinner label={t('Finding vehicles…')} /> : res.data && q && <>
        <LimitNotice limit={res.data.limit} />
        <TripCard data={res.data} query={q} />
        <TransferList data={res.data} query={q} onBook={onBook} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />
        {res.data.canRequest && request && <RequestPanel query={q} data={res.data} mode={request} prominent={res.data.offers.length === 0} />}
      </>}
    </div>
  )
}

function TransferForm({ options, loading, onSubmit }: { options?: TransferOptions; loading: boolean; onSubmit: (q: TransferQuery) => void }) {
  const { t } = useT()
  const onSale = (options?.pickups ?? []).filter((p) => p.kind !== 'Zone').slice(0, 6)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [day, setDay] = useState(tomorrow())
  const [time, setTime] = useState('10:00')
  const [adults, setAdults] = useState(2)
  const [children, setChildren] = useState(0)
  const [infants, setInfants] = useState(0)
  const [bags, setBags] = useState(2)
  const [ret, setRet] = useState(false)
  const [rDay, setRDay] = useState('')
  const [rTime, setRTime] = useState('18:00')
  const swap = () => { setFrom(to); setTo(from) }
  // Checked as soon as both places are chosen (typed, picked from the list or on the map): another country / too far.
  const lim = useQuery({ queryKey: ['transfer-limit', from.trim(), to.trim()], queryFn: () => api.post<TransferLimit>('/transfer-limits/check', { from: from.trim(), to: to.trim() }), enabled: from.trim().length > 2 && to.trim().length > 2, staleTime: 60_000, retry: false })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit({ from: from.trim(), to: to.trim(), pickupAt: `${day}T${time}`, adults, children, infants, bags, return: ret, returnAt: ret ? `${rDay || day}T${rTime}` : null })
  }
  const n = (v: string, min = 0) => Math.max(min, Number(v) || 0)
  return (
    <form onSubmit={submit} className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-3 flex gap-2">
        {([false, true] as const).map((r) => (
          <button key={String(r)} type="button" onClick={() => setRet(r)} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', ret === r ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{r ? t('Return') : t('One way')}</button>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-[1fr_auto_1fr]">
        <div><PlaceInput mode="point" label={t('Pickup')} required value={placeLabel(from)} onChange={setFrom} placeholder={t('Airport, station, hotel area or city')} />
          <MapPickButton label={t('Pickup')} value={from} onPick={setFrom} /></div>
        <button type="button" onClick={swap} className="mt-7 self-start rounded-full border border-line p-2.5 text-muted hover:text-brand max-lg:hidden" aria-label={t('Swap pickup and drop')}><ArrowLeftRight className="size-4" /></button>
        <div><PlaceInput mode="point" label={t('Drop')} required value={placeLabel(to)} onChange={setTo} placeholder={t('Where to')} />
          <MapPickButton label={t('Drop')} value={to} onPick={setTo} /></div>
      </div>
      {lim.data && lim.data.level !== 'ok' && <div className="mt-3"><LimitNotice limit={lim.data} /></div>}
      {onSale.length > 0 && !from && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">{t('Popular pickups:')}
          {onSale.map((p) => <button key={p.from} type="button" className="rounded-full border border-line px-2 py-0.5 hover:border-brand hover:text-brand" onClick={() => setFrom(p.from)}>{p.from}</button>)}
        </p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <label className="col-span-1 text-sm lg:col-span-2"><span className="label">{t('Pickup date')}</span><input className="input" type="date" required min={new Date().toISOString().slice(0, 10)} value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label className="text-sm"><span className="label">{t('Time')}</span><input className="input" type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className="text-sm"><span className="label">{t('Adults')}</span><input className="input" type="number" min={1} max={60} value={adults} onChange={(e) => setAdults(n(e.target.value, 1))} /></label>
        <label className="text-sm"><span className="label">{t('Children')}</span><input className="input" type="number" min={0} max={60} value={children} onChange={(e) => setChildren(n(e.target.value))} /></label>
        <label className="text-sm"><span className="label">{t('Infants')}</span><input className="input" type="number" min={0} max={20} value={infants} onChange={(e) => setInfants(n(e.target.value))} /></label>
        <label className="text-sm"><span className="label">{t('Bags')}</span><input className="input" type="number" min={0} max={100} value={bags} onChange={(e) => setBags(n(e.target.value))} /></label>
        {!ret && <div className="col-span-2 flex items-end sm:col-span-1"><Button type="submit" className="w-full" loading={loading}>{t('Search')}</Button></div>}
      </div>
      {ret && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          <label className="text-sm lg:col-span-2"><span className="label">{t('Return date')}</span><input className="input" type="date" required min={day} value={rDay || day} onChange={(e) => setRDay(e.target.value)} /></label>
          <label className="text-sm"><span className="label">{t('Time')}</span><input className="input" type="time" required value={rTime} onChange={(e) => setRTime(e.target.value)} /></label>
          <div className="col-span-2 flex items-end sm:col-span-1 sm:col-start-4 lg:col-start-8"><Button type="submit" className="w-full" loading={loading}>{t('Search')}</Button></div>
        </div>
      )}
    </form>
  )
}

interface Estimate { distance?: TransferDistance | null; rates: { type: string; seats: number; price?: number | null }[]; quoteMinutes: number; firstAcceptMinutes: number }

/** No price for the route (or the buyer wants more): ask suppliers in the city, by quotes or first to accept a suggested price. */
function RequestPanel({ query, data, mode, prominent }: { query: TransferQuery; data: TransferResults; mode: 'agent' | 'login'; prominent: boolean }) {
  const { t } = useT()
  const pax = query.adults + query.children + query.infants
  const est = useQuery({
    queryKey: ['transfer-estimate', query.from, query.to, pax, query.return],
    queryFn: () => api.get<Estimate>(`/transfer-requests/estimate?from=${encodeURIComponent(query.from)}&to=${encodeURIComponent(query.to)}&pax=${pax}&ret=${query.return}`),
    enabled: mode === 'agent',
  })
  const [open, setOpen] = useState(prominent)
  const [how, setHow] = useState<'Quotes' | 'FirstAccept'>('Quotes')
  const [vehicle, setVehicle] = useState('')
  const [f, setF] = useState({ pickupAddress: '', dropAddress: '', flightNumber: '', notes: '' })
  const send = useMutation({
    // A warning from the transfer limits (428) is asked once; "Send anyway" sends it again with acceptWarning.
    mutationFn: async () => {
      const body = { ...query, mode: how, vehicleType: vehicle || null, ...f }
      try { return await api.post<{ reference: string; suppliersAlerted: number }>('/transfer-requests', body) }
      catch (e) {
        if (e instanceof ApiError && e.status === 428 && await confirmBox(e.message, { okLabel: t('Send anyway') }))
          return await api.post<{ reference: string; suppliersAlerted: number }>('/transfer-requests', { ...body, acceptWarning: true })
        throw e
      }
    },
  })
  const rates = est.data?.rates ?? []
  const pickRate = rates.find((r) => r.type === vehicle) ?? rates.find((r) => r.seats >= pax) ?? rates[rates.length - 1]
  const canFirst = !!est.data?.distance && !!pickRate?.price
  if (mode === 'login') return (
    <div className="rounded-2xl border border-dashed border-brand/40 bg-brand-light/40 p-4 text-sm">
      <b>{t("Didn't find the right vehicle?")}</b> {t('Agencies can send a transfer request and get prices from suppliers in the city.')} <Link to="/login" className="font-semibold text-brand">{t('Log in to send a request')}</Link>
    </div>
  )
  if (send.data) return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
      <b>{t('Request {ref} sent', { ref: send.data.reference })}</b> {send.data.suppliersAlerted === 1 ? t('to {n} supplier in the city.', { n: send.data.suppliersAlerted }) : t('to {n} suppliers in the city.', { n: send.data.suppliersAlerted })} {how === 'Quotes' ? t('Their prices appear on Transfer requests as they come in.') : t('The first supplier to accept gets the booking; you get an alert.')}{' '}
      <Link to="/app/transfer-requests" className="font-semibold underline">{t('Open Transfer requests')}</Link>
    </div>
  )
  return (
    <div className={cx('rounded-2xl border p-4 sm:p-5', prominent ? 'border-brand bg-brand-light/30' : 'border-line bg-white')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 font-semibold"><Send className="size-4 text-brand" /> {prominent ? t('Send a transfer request') : t('Want more choice? Send a transfer request')}</p>
          <p className="text-sm text-muted">{t('Suppliers with cars in {city} get an alert (app, WhatsApp) and answer with their price.', { city: data.distance?.fromCity ?? t('the city') })}</p>
        </div>
        {!open && <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{t('Send a request')}</Button>}
      </div>
      {open && (
        <div className="mt-4 space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {(['Quotes', 'FirstAccept'] as const).map((m) => (
              <button key={m} type="button" disabled={m === 'FirstAccept' && !canFirst} onClick={() => setHow(m)}
                className={cx('rounded-xl border p-3 text-left text-sm disabled:opacity-50', how === m ? 'border-brand bg-white ring-2 ring-brand/30' : 'border-line bg-white')}>
                <b>{m === 'Quotes' ? t('Get quotes') : t('First to accept')}</b>
                <span className="block text-xs text-muted">{m === 'Quotes'
                  ? t('Suppliers send their prices within {h} h; you compare and book one.', { h: Math.round((est.data?.quoteMinutes ?? 120) / 60 * 10) / 10 })
                  : canFirst ? t('Offer {amount} ({type}, by km). The first supplier who accepts gets the booking at once.', { amount: money(pickRate!.price!, 'INR'), type: pickRate!.type }) : t('Needs a known distance: choose places from the list.')}</span>
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-sm"><span className="label">{t('Vehicle')}</span>
              <select className="input" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
                <option value="">{how === 'FirstAccept' ? t('Best fit ({type})', { type: pickRate?.type ?? '…' }) : t('Any vehicle')}</option>
                {rates.map((r) => <option key={r.type} value={r.type}>{r.type} · {t('up to {n}', { n: r.seats })}{how === 'FirstAccept' && r.price ? ` · ${money(r.price, 'INR')}` : ''}</option>)}
              </select></label>
            <Input label={t('Flight / train no.')} value={f.flightNumber} onChange={(e) => setF({ ...f, flightNumber: e.target.value })} />
            <Input label={t('Pickup address')} className="sm:col-span-2" value={f.pickupAddress} onChange={(e) => setF({ ...f, pickupAddress: e.target.value })} placeholder={t('Terminal, hotel or street')} />
            <Input label={t('Drop address')} className="sm:col-span-2" value={f.dropAddress} onChange={(e) => setF({ ...f, dropAddress: e.target.value })} placeholder={t('Hotel or street')} />
            <Textarea label={t('Notes for the supplier')} rows={1} className="sm:col-span-2" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder={t('Child seat, luggage carrier…')} />
          </div>
          <ErrorNote error={send.error} />
          <Button onClick={() => send.mutate()} loading={send.isPending}><Send className="size-4" /> {t('Send request')}</Button>
        </div>
      )}
    </div>
  )
}

/** The trip at a glance: the route on a map, the km and time, and approximate fares per vehicle type from the km rates. */
function TripCard({ data, query }: { data: TransferResults; query: TransferQuery }) {
  const { t } = useT()
  const d = data.distance
  if (!d) return null
  const time = d.minutes >= 60 ? `${Math.floor(d.minutes / 60)} h${d.minutes % 60 ? ` ${d.minutes % 60} min` : ''}` : `${d.minutes} min`
  const approx = data.approx ?? []
  return (
    <div className="grid gap-4 rounded-2xl border border-line bg-white p-4 sm:p-5 lg:grid-cols-[1.3fr_1fr]">
      <RouteMap from={query.from} to={query.to} points={d} />
      <div className="min-w-0">
        <p className="text-sm text-muted">{placeLabel(query.from)} → {placeLabel(query.to)}</p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-2xl font-bold" data-trip-km>
          <span className="inline-flex items-center gap-1.5"><Gauge className="size-5 text-brand" />{t('about {n} km', { n: Math.round(d.km) })}</span>
          <span className="text-base font-semibold text-muted">{t('{time} by road', { time })}{query.return ? ` ${t('(each way)')}` : ''}</span>
        </p>
        <p className="text-xs text-muted">{d.source === 'Estimate' ? t('Estimated from the map (straight line × road factor)') : t('From Google Maps')}</p>
        {approx.length > 0 && (
          <div className="mt-3" data-approx>
            <p className="label">{query.return ? t('Approximate fare, return') : t('Approximate fare, one way')}</p>
            <ul className="divide-y divide-line/70 rounded-xl border border-line">
              {approx.map((a) => (
                <li key={a.type} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0"><b>{a.type}</b> <span className="text-muted">· {t('up to {n}', { n: a.seats })}{a.vehicles > 1 ? ` · ${t('{n} vehicles', { n: a.vehicles })}` : ''}</span></span>
                  <span className="text-right"><b>≈ {money(a.price, a.currency)}</b><Fx amount={a.price} currency={a.currency} className="block text-[11px] text-muted" /></span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11px] text-muted">{data.offers.length ? t("A guide from Marketplace4Travel's km rates. Suppliers' own prices below are what you book.") : t("A guide from Marketplace4Travel's km rates. Suppliers' own prices are what you book.")}</p>
          </div>
        )}
      </div>
    </div>
  )
}

function TransferList({ data, query, onBook, bookLabel, hiddenPriceText }: { data: TransferResults; query: TransferQuery; onBook: Props['onBook']; bookLabel: string; hiddenPriceText: string }) {
  const { t } = useT()
  const [kind, setKind] = useState<'all' | 'private' | 'shared'>('all')
  const [type, setType] = useState('')
  const [sort, setSort] = useState<'price' | 'time'>('price')
  const types = [...new Set(data.offers.map((o) => o.vehicleType).filter(Boolean))] as string[]
  const shown = data.offers
    .filter((o) => (kind === 'all' || (kind === 'shared') === o.shared) && (!type || o.vehicleType === type))
    .sort((a, b) => sort === 'time' ? (a.minutes ?? 999) - (b.minutes ?? 999) : (a.total ?? 1e12) - (b.total ?? 1e12))
  const pax = query.adults + query.children + query.infants
  const dist = data.distance
  const distLine = dist && <span className="inline-flex items-center gap-1"><Gauge className="size-3.5" /> {t('about {n} km', { n: Math.round(dist.km) })}, {dist.minutes >= 60 ? `${Math.floor(dist.minutes / 60)} h ${dist.minutes % 60 ? `${dist.minutes % 60} min` : ''}` : `${dist.minutes} min`}{dist.source === 'Estimate' ? ` ${t('(estimate)')}` : ''}</span>
  if (data.offers.length === 0) return <Empty title={t('No vehicles with a price yet')}>{distLine && <span className="mb-1 block">{placeLabel(query.from)} → {placeLabel(query.to)} · {distLine}</span>}{data.message}</Empty>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">{shown.length === 1 ? t('{n} vehicle option', { n: shown.length }) : t('{n} vehicle options', { n: shown.length })} · {placeLabel(query.from)} → {placeLabel(query.to)}{distLine && <> · {distLine}</>} · {pax === 1 ? t('{n} passenger', { n: pax }) : t('{n} passengers', { n: pax })}, {query.bags === 1 ? t('{n} bag', { n: query.bags }) : t('{n} bags', { n: query.bags })}{query.return ? ` · ${t('return')}` : ''}</p>
        <div className="flex flex-wrap gap-2 text-sm">
          <select className="input w-auto py-1.5" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label={t('Private or shared')}><option value="all">{t('Private and shared')}</option><option value="private">{t('Private only')}</option><option value="shared">{t('Shared only')}</option></select>
          {types.length > 1 && <select className="input w-auto py-1.5" value={type} onChange={(e) => setType(e.target.value)} aria-label={t('Vehicle type')}><option value="">{t('All vehicles')}</option>{types.map((x) => <option key={x}>{x}</option>)}</select>}
          <select className="input w-auto py-1.5" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('Sort')}><option value="price">{t('Cheapest')}</option><option value="time">{t('Fastest')}</option></select>
        </div>
      </div>
      {shown.map((o) => {
        const hidden = data.pricesHidden || o.total == null
        return (
          <div key={`${o.inventoryId}-${o.optionId}`} className="overflow-hidden rounded-2xl border border-line bg-white">
            <div className="grid gap-4 p-4 sm:grid-cols-[140px_1fr_auto] sm:p-5">
              {o.image ? <img src={o.image} alt="" className="h-28 w-full rounded-xl object-cover sm:h-full" loading="lazy" />
                : <div className="flex h-24 items-center justify-center rounded-xl bg-brand-light text-brand sm:h-full"><CarFront className="size-9" /></div>}
              <div className="min-w-0">
                <p className="truncate text-lg font-bold">{o.model ?? o.title}</p>
                <p className="text-sm text-muted">{[o.vehicleType, o.vehicleClass].filter(Boolean).join(' · ')}{o.model ? ` · ${o.title.split('|')[1]?.trim() ?? ''}` : ''}</p>
                <p className="mt-1 flex flex-wrap gap-x-4 text-sm">
                  {o.seats && <span className="inline-flex items-center gap-1"><Users className="size-4 text-muted" />{t('{n} seats', { n: o.seats })}</span>}
                  {o.bags && <span className="inline-flex items-center gap-1"><Briefcase className="size-4 text-muted" />{t('{n} bags', { n: o.bags })}</span>}
                  {o.vehicles > 1 && <span className="font-semibold text-amber-800">{t('{n} vehicles for your group', { n: o.vehicles })}</span>}
                </p>
                <TransferFacts o={o} className="mt-1" />
                <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                  {o.freeCancelHours ? <span className="text-emerald-700">{t('Free cancellation up to {n} h before', { n: o.freeCancelHours })}</span> : null}
                  {o.nightSurcharge && <span className="inline-flex items-center gap-1"><Moon className="size-3" />{t('Night surcharge included')}</span>}
                  {o.extras.length > 0 && <span>{t('Extras:')} {o.extras.join(', ')}</span>}
                </p>
              </div>
              <div className="flex flex-col items-end justify-center gap-1 text-right">
                <span className="flex items-center gap-1 text-xs text-muted">{o.instant && <Zap className="size-3 text-emerald-600" />}{o.label}{o.optionId === 'km' && <span className="ml-1 rounded bg-brand-light px-1.5 py-0.5 font-semibold text-brand">{t('By km')}</span>}</span>
                {hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
                  <b className="text-2xl">{money(o.total, o.currency)}</b>
                  <Fx amount={o.total} currency={o.currency} className="text-[11px] text-muted" />
                  <span className="text-xs text-muted">{query.return ? t('return') : t('one way')}{o.shared ? `, ${query.adults + query.children === 1 ? t('{n} passenger', { n: 1 }) : t('{n} passengers', { n: query.adults + query.children })}` : o.vehicles > 1 ? `, ${o.vehicles} × ${money(o.price, o.currency)}` : `, ${t('whole vehicle')}`}</span>
                </>}
                <Button size="sm" className="mt-1 rounded-full px-5" onClick={() => onBook(o, query)}>{bookLabel}</Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line/70 px-5 py-2 text-sm text-muted">
              {o.sellerName ? <SupplierTag sellerId={o.sellerId} tier={o.tier} name={o.sellerName} credit={o.creditAvailable} currency={o.currency} price={o.total ?? o.price} instant={o.instant} label={o.label} /> : t('Transfer')}{!o.instant && <SlaLine trust={o.trust} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}
