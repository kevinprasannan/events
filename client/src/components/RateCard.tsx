import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { ArrowLeftRight, Baby, Briefcase, ChevronDown, ChevronUp, Clock, Hand, Moon, Plus, Timer, Trash2, Users } from 'lucide-react'
import { money } from '../lib/format'
import { Button, cx } from './ui'
import { PlaceInput } from './PlaceInput'

// ---------------- Types (match RateCards.cs) ----------------

export const RATE_GROUPS = ['Airport transfer', 'Train station', 'Bus station', 'Hourly hire', 'Tour', 'Day trip', 'Other'] as const
export const TRANSFER_GROUPS = ['Airport transfer', 'Train station', 'Bus station']
export const isTransferGroup = (g?: string | null) => !!g && TRANSFER_GROUPS.includes(g)
export interface RateOption {
  id: string; group: string; place?: string | null; title: string; price: number; guidedPrice?: number | null
  hours?: number | null; km?: number | null; description?: string | null; inclusions?: string | null; exclusions?: string | null
  /** Transfers: price for the return trip (empty = twice one way), shared = per person, journey and free waiting minutes, meet & greet. */
  returnPrice?: number | null; shared?: boolean; minutes?: number | null; freeWaitMinutes?: number | null; meetGreet?: boolean
}
export interface RateExtra { id: string; label: string; price: number }
export interface TransferRules { nightPercent: number; nightFrom?: string | null; nightTo?: string | null; freeCancelHours?: number | null; minNoticeHours?: number | null }
/** Price by km (Ola / Uber style) for this vehicle: base fare covers the included km, then per km, never below the minimum fare. */
export interface KmRate { baseFare: number; perKm: number; minFare: number; includedKm: number; maxKm: number; cities?: string[] | null; freeWaitMinutes?: number | null; meetGreet: boolean }
/** Another vehicle on the same car listing, with its own seats, bags, price per service (service id → price) and price per km. */
export interface VehicleChoice { id: string; name: string; seats: number; bags: number; prices?: Record<string, number> | null; km?: KmRate | null }
export interface RateCardData { options: RateOption[]; extras: RateExtra[]; transfer?: TransferRules | null; km?: KmRate | null; vehicles?: VehicleChoice[] | null }
/** Viewer prices may be hidden (null). */
export interface RateCardView {
  options: (Omit<RateOption, 'price' | 'guidedPrice' | 'returnPrice'> & { price?: number | null; guidedPrice?: number | null; returnPrice?: number | null })[]
  extras: (Omit<RateExtra, 'price'> & { price?: number | null })[]
  transfer?: TransferRules | null
  km?: { cities: string[]; maxKm: number; freeWaitMinutes?: number | null; meetGreet: boolean } | null
  vehicles?: { id: string; name: string; seats: number; bags: number; prices: Record<string, number | null>; km: boolean }[] | null
}
/** The journey of a transfer booking. Times are local at the pickup ("2026-12-20T14:30"). Reverse = zone → airport / station. */
export interface TransferTrip {
  return: boolean; pickupAt: string; flightNumber?: string | null; adults: number; children: number; infants: number; bags: number
  pickupAddress?: string | null; dropAddress?: string | null; returnAt?: string | null; returnFlightNumber?: string | null; reverse: boolean
  /** Price by km: the pickup and drop places (the server works out the km). */
  from?: string | null; to?: string | null; km?: number | null
}
export interface RateSelection { optionId: string; guided: boolean; extras: string[]; trip?: TransferTrip | null; bus?: import('./Bus').BusPick | null; tour?: import('./TourView').TourPick | null; visa?: import('./Visa').VisaPick | null; cruise?: import('./Cruise').CruisePick | null; event?: import('./Event').EventPick | null; package?: import('./PackageView').PackagePick | null; hotel?: { rooms: import('./HotelRooms').HotelRoomPick[] } | null; vehicleId?: string | null; insurance?: { days: number; ages: number[] } | null; rail?: import('./InsuranceRail').RailPick | null; charter?: import('./Charter').CharterPick | null; choices?: Record<string, string> | null }

const hasPlace = (g: string) => isTransferGroup(g)
const hasGuided = (g: string) => g === 'Tour' || g === 'Day trip'
const hasHours = (g: string) => g === 'Hourly hire'
const newId = () => Math.random().toString(36).slice(2, 8)
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** A new journey: tomorrow 10:00, one adult with one bag. */
export function emptyTrip(reverse = false): TransferTrip {
  const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(10, 0, 0, 0)
  return { return: false, pickupAt: localInput(t), flightNumber: '', adults: 1, children: 0, infants: 0, bags: 1, pickupAddress: '', dropAddress: '', returnAt: null, returnFlightNumber: '', reverse }
}

/** Keeps the selection right for the chosen service: transfers carry a journey, other services don't. */
export function withTrip(card: RateCardView | null | undefined, s: RateSelection, prev?: RateSelection | null): RateSelection {
  const o = card?.options.find((x) => x.id === s.optionId)
  return { ...s, trip: isTransferGroup(o?.group) || s.optionId === 'km' ? s.trip ?? prev?.trip ?? emptyTrip() : null }
}
/** The price-by-km service shown like a transfer (pickup → drop chosen by the buyer). */
export function kmOption(card: RateCardView | null | undefined, trip?: TransferTrip | null) {
  return { id: 'km', group: 'Airport transfer', place: trip?.from ?? '', title: trip?.to ?? '', shared: false, minutes: null, freeWaitMinutes: card?.km?.freeWaitMinutes ?? null, meetGreet: !!card?.km?.meetGreet, price: null }
}
/** Selection from a search result link (?transfer=...). */
export function selectionFromParam(v: string | null): RateSelection | null {
  if (!v) return null
  try { const x = JSON.parse(v) as { optionId: string; trip: TransferTrip; vehicleId?: string | null }; return x.optionId ? { optionId: x.optionId, guided: false, extras: [], trip: x.trip, vehicleId: x.vehicleId ?? null } : null } catch { return null }
}

/** The London chauffeur sample, so sellers can see how a full rate card looks. */
export const SAMPLE_RATE_CARD: RateCardData = {
  options: [
    { id: 'lhr-hou', group: 'Airport transfer', place: 'Heathrow (LHR)', title: 'Hounslow', price: 45, returnPrice: 85, minutes: 20, freeWaitMinutes: 60, meetGreet: true },
    { id: 'lhr-cen', group: 'Airport transfer', place: 'Heathrow (LHR)', title: 'Central London', price: 85, returnPrice: 160, minutes: 60, freeWaitMinutes: 60, meetGreet: true },
    { id: 'lhr-we', group: 'Airport transfer', place: 'Heathrow (LHR)', title: 'West End', price: 95, returnPrice: 180, minutes: 60, freeWaitMinutes: 60, meetGreet: true },
    { id: 'stp', group: 'Train station', place: 'St Pancras', title: 'Central London', price: 70, returnPrice: 130, minutes: 20, freeWaitMinutes: 30 },
    { id: 'vic', group: 'Bus station', place: 'Victoria Coach Station', title: 'Central London', price: 75, minutes: 20, freeWaitMinutes: 30 },
    { id: 'full', group: 'Hourly hire', title: 'Full day', price: 350, hours: 8, km: 80 },
    { id: 'half', group: 'Hourly hire', title: 'Half day', price: 220, hours: 4, km: 40 },
    { id: 'tour', group: 'Tour', title: 'City tour', price: 90, guidedPrice: 180 },
    { id: 'windsor', group: 'Day trip', title: 'Windsor and Eton', price: 240, guidedPrice: 320, description: 'Central London pickup, drive to Windsor Castle, time in Eton, return by early evening.', inclusions: 'Car, chauffeur, parking and bottled water.', exclusions: 'Castle tickets, lunch and a guide unless the guided price is chosen.' },
  ],
  extras: [
    { id: 'assist', label: 'Meet & assist (airport)', price: 25 }, { id: 'seat', label: 'Child seat', price: 10 }, { id: 'stop', label: 'Extra stop', price: 15 },
    { id: 'allowance', label: 'Driver allowance', price: 25 }, { id: 'stay', label: 'Driver accommodation', price: 80 },
  ],
  transfer: { nightPercent: 20, nightFrom: '22:00', nightTo: '06:00', freeCancelHours: 24, minNoticeHours: 4 },
}

export const optionName = (o: { group: string; place?: string | null; title: string }) => (o.place ? `${o.place} → ${o.title}` : o.title)

const GROUP_TITLE: Record<string, string> = { 'Airport transfer': 'Airport transfers', 'Train station': 'Train station transfers', 'Bus station': 'Bus station transfers', 'Hourly hire': 'Hourly hire (full / half day)', Tour: 'Tours', 'Day trip': 'Day trips', Other: 'Other services' }

// ---------------- Editor (seller) ----------------

export function RateCardEditor({ value, onChange, currency }: { value: RateCardData; onChange: (v: RateCardData) => void; currency: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const setOpt = (id: string, patch: Partial<RateOption>) => onChange({ ...value, options: value.options.map((o) => (o.id === id ? { ...o, ...patch } : o)) })
  const setExtra = (id: string, patch: Partial<RateExtra>) => onChange({ ...value, extras: value.extras.map((e) => (e.id === id ? { ...e, ...patch } : e)) })
  const num = (v: string) => (v === '' ? null : Number(v))
  const addOpt = (group: string) => {
    const id = newId()
    onChange({ ...value, options: [...value.options, isTransferGroup(group) ? { id, group, title: '', price: 0, freeWaitMinutes: group === 'Airport transfer' ? 60 : 30, meetGreet: group === 'Airport transfer' } : { id, group, title: '', price: 0 }] })
    if (group === 'Day trip') setOpen(id)
  }
  const hasTransfers = value.options.some((o) => isTransferGroup(o.group)) || !!value.km
  const km = value.km
  const setKm = (p: Partial<KmRate>) => onChange({ ...value, km: { ...(km ?? { baseFare: 0, perKm: 0, minFare: 0, includedKm: 0, maxKm: 300, cities: [], meetGreet: false }), ...p } })
  const [cityDraft, setCityDraft] = useState('')
  const addCity = (c: string) => { const t = c.trim(); if (t && !(km?.cities ?? []).some((x) => x.toLowerCase() === t.toLowerCase())) setKm({ cities: [...(km?.cities ?? []), t] }); setCityDraft('') }
  // Transfer limits (2 Dec 2026): MP4's longest trip / other-country rule, shown next to the seller's own longest trip.
  const lim = useQuery({ queryKey: ['transfer-limits'], queryFn: () => api.get<{ enabled: boolean; crossBorder: string; warnKm: number; blockKm: number }>('/transfer-limits'), enabled: hasTransfers, staleTime: 300_000, retry: false })
  const limBlock = lim.data?.enabled ? lim.data.blockKm : 0
  const rules: TransferRules = value.transfer ?? { nightPercent: 0, nightFrom: '22:00', nightTo: '06:00', freeCancelHours: 24, minNoticeHours: 4 }
  const setRules = (p: Partial<TransferRules>) => onChange({ ...value, transfer: { ...rules, ...p } })
  return (
    <div className="space-y-5">
      {RATE_GROUPS.map((g) => {
        const rows = value.options.filter((o) => o.group === g)
        const transfer = isTransferGroup(g)
        return (
          <div key={g}>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-semibold">{GROUP_TITLE[g]}</p>
              <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => addOpt(g)}><Plus className="size-3.5" /> Add</button>
            </div>
            {rows.length > 0 && (
              <div className="space-y-2">
                {rows.map((o) => (
                  <div key={o.id} className="rounded-lg border border-line p-2">
                    <div className={cx('grid items-center gap-2', transfer ? 'sm:grid-cols-[1fr_1fr_110px_110px_auto]' : hasHours(g) ? 'sm:grid-cols-[1fr_80px_80px_120px_auto]' : hasGuided(g) ? 'sm:grid-cols-[1fr_120px_120px_auto]' : 'sm:grid-cols-[1fr_120px_auto]')}>
                      {hasPlace(g) && <PlaceInput mode="point" kinds={g === 'Airport transfer' ? ['Airport'] : g === 'Train station' ? ['Railway'] : ['Bus']} placeholder={g === 'Airport transfer' ? 'Airport, e.g. Goa Mopa Airport (GOX)' : g === 'Train station' ? 'Station, e.g. Madgaon Station (MAO)' : 'Bus stand'} value={o.place ?? ''} onChange={(v) => setOpt(o.id, { place: v })} />}
                      {hasPlace(g)
                        ? <PlaceInput mode="point" kinds={['Area', 'City']} placeholder="Zone / drop, e.g. Calangute" value={o.title} onChange={(v) => setOpt(o.id, { title: v })} />
                        : <input className="input" placeholder={hasHours(g) ? 'e.g. Full day' : 'Name, e.g. Windsor and Eton'} value={o.title} onChange={(e) => setOpt(o.id, { title: e.target.value })} aria-label="Service name" />}
                      {hasHours(g) && <input className="input" type="number" min={0} placeholder="Hours" value={o.hours ?? ''} onChange={(e) => setOpt(o.id, { hours: num(e.target.value) })} aria-label="Hours" />}
                      {hasHours(g) && <input className="input" type="number" min={0} placeholder="Km" value={o.km ?? ''} onChange={(e) => setOpt(o.id, { km: num(e.target.value) })} aria-label="Km" />}
                      <input className="input" type="number" min={0} step="0.01" placeholder={hasGuided(g) ? `Non-guided ${currency}` : transfer ? `One way ${currency}` : `Price ${currency}`} value={o.price || ''} onChange={(e) => setOpt(o.id, { price: Number(e.target.value) })} aria-label={transfer ? 'One-way price' : 'Price'} />
                      {transfer && <input className="input" type="number" min={0} step="0.01" placeholder={`Return ${currency}`} title="Price for the return trip. Empty = twice the one-way price." value={o.returnPrice ?? ''} onChange={(e) => setOpt(o.id, { returnPrice: num(e.target.value) })} aria-label="Return price" />}
                      {hasGuided(g) && <input className="input" type="number" min={0} step="0.01" placeholder={`Guided ${currency}`} value={o.guidedPrice ?? ''} onChange={(e) => setOpt(o.id, { guidedPrice: num(e.target.value) })} aria-label="Guided price" />}
                      <span className="flex items-center gap-1">
                        {(g === 'Day trip' || g === 'Tour' || g === 'Other') && <button type="button" className="p-1.5 text-muted hover:text-brand" onClick={() => setOpen(open === o.id ? null : o.id)} aria-label="Details">{open === o.id ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</button>}
                        <button type="button" className="p-1.5 text-muted hover:text-red-600" onClick={() => onChange({ ...value, options: value.options.filter((x) => x.id !== o.id) })} aria-label="Remove"><Trash2 className="size-4" /></button>
                      </span>
                    </div>
                    {transfer && (
                      <div className="mt-2 grid items-center gap-2 text-sm sm:grid-cols-[190px_120px_130px_1fr]">
                        <select className="input" value={o.shared ? 'shared' : 'private'} onChange={(e) => setOpt(o.id, { shared: e.target.value === 'shared' })} aria-label="Private or shared">
                          <option value="private">Private (per vehicle)</option><option value="shared">Shared (per person)</option>
                        </select>
                        <input className="input" type="number" min={0} placeholder="Journey min" value={o.minutes ?? ''} onChange={(e) => setOpt(o.id, { minutes: num(e.target.value) })} aria-label="Journey time in minutes" />
                        <input className="input" type="number" min={0} placeholder="Free wait min" value={o.freeWaitMinutes ?? ''} onChange={(e) => setOpt(o.id, { freeWaitMinutes: num(e.target.value) })} aria-label="Free waiting minutes" />
                        <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={!!o.meetGreet} onChange={(e) => setOpt(o.id, { meetGreet: e.target.checked })} /> Meet &amp; greet with name board</label>
                      </div>
                    )}
                    {open === o.id && (
                      <div className="mt-2 grid gap-2">
                        <textarea className="input" rows={2} placeholder="Description (route, timings)" value={o.description ?? ''} onChange={(e) => setOpt(o.id, { description: e.target.value })} />
                        <div className="grid gap-2 sm:grid-cols-2">
                          <textarea className="input" rows={2} placeholder="Inclusions" value={o.inclusions ?? ''} onChange={(e) => setOpt(o.id, { inclusions: e.target.value })} />
                          <textarea className="input" rows={2} placeholder="Exclusions" value={o.exclusions ?? ''} onChange={(e) => setOpt(o.id, { exclusions: e.target.value })} />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}

      <VehiclesEditor value={value} onChange={onChange} currency={currency} />

      <div className={cx('rounded-lg border p-3', km ? 'border-brand bg-brand-light/40' : 'border-line')}>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 accent-brand" checked={!!km} onChange={(e) => onChange({ ...value, km: e.target.checked ? { baseFare: 150, perKm: 16, minFare: 400, includedKm: 4, maxKm: 300, cities: [], freeWaitMinutes: 30, meetGreet: false } : null })} />
          <span><b>Price by km (like Ola / Uber)</b><span className="block text-xs text-muted">Buyers pick any pickup and drop in your cities; the price is worked out from the distance. Works next to the zone prices above.</span></span>
        </label>
        {lim.data?.enabled && lim.data.crossBorder === 'block' && <p className="mt-2 text-xs text-muted" data-limit-note>Routes with pickup and drop in different countries are not accepted on MP4.</p>}
        {km && <>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-5">
            <label><span className="label">Base fare ({currency})</span><input className="input" type="number" min={0} value={km.baseFare || ''} onChange={(e) => setKm({ baseFare: Number(e.target.value) || 0 })} /></label>
            <label><span className="label">Km in base fare</span><input className="input" type="number" min={0} value={km.includedKm || ''} placeholder="0" onChange={(e) => setKm({ includedKm: Number(e.target.value) || 0 })} /></label>
            <label><span className="label">Per km ({currency})</span><input className="input" type="number" min={0} step="0.5" value={km.perKm || ''} onChange={(e) => setKm({ perKm: Number(e.target.value) || 0 })} /></label>
            <label><span className="label">Minimum fare ({currency})</span><input className="input" type="number" min={0} value={km.minFare || ''} onChange={(e) => setKm({ minFare: Number(e.target.value) || 0 })} /></label>
            <label><span className="label">Longest trip (km)</span><input className={cx('input', limBlock > 0 && km.maxKm > limBlock && 'border-red-400')} type="number" min={1} max={limBlock || undefined} value={km.maxKm || ''} onChange={(e) => setKm({ maxKm: Number(e.target.value) || 0 })} />
              {limBlock > 0 && <span className={cx('mt-0.5 block text-xs', km.maxKm > limBlock ? 'text-red-600' : 'text-muted')} data-limit-hint>MP4 allows up to {limBlock} km</span>}</label>
            <label><span className="label">Free waiting (min)</span><input className="input" type="number" min={0} value={km.freeWaitMinutes ?? ''} onChange={(e) => setKm({ freeWaitMinutes: num(e.target.value) })} /></label>
            <label className="flex items-end gap-2 pb-2"><input type="checkbox" className="accent-brand" checked={km.meetGreet} onChange={(e) => setKm({ meetGreet: e.target.checked })} /> Meet &amp; greet</label>
            <div className="sm:col-span-3">
              <span className="label">Cities served (empty = the listing city)</span>
              <div className="flex flex-wrap items-center gap-1">
                {(km.cities ?? []).map((c) => <span key={c} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-semibold">{c}<button type="button" aria-label={`Remove ${c}`} onClick={() => setKm({ cities: (km.cities ?? []).filter((x) => x !== c) })}><Trash2 className="size-3" /></button></span>)}
                <PlaceInput mode="city" className="min-w-48 flex-1" placeholder="Add a city" value={cityDraft} onChange={setCityDraft} onPick={(v) => addCity(v)} />
                {cityDraft.trim() && <Button type="button" size="sm" variant="outline" onClick={() => addCity(cityDraft)}>Add</Button>}
              </div>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Example: 20 km = {money(Math.max(km.minFare, km.baseFare + km.perKm * Math.max(0, 20 - km.includedKm)), currency)} one way; return is twice that. The night surcharge below applies too.</p>
        </>}
      </div>

      {hasTransfers && (
        <div className="rounded-lg border border-line bg-paper p-3">
          <p className="mb-2 text-sm font-semibold">Transfer rules</p>
          <div className="grid gap-2 text-sm sm:grid-cols-5">
            <label><span className="label">Night surcharge %</span><input className="input" type="number" min={0} max={200} value={rules.nightPercent || ''} placeholder="0" onChange={(e) => setRules({ nightPercent: Number(e.target.value) || 0 })} /></label>
            <label><span className="label">Night from</span><input className="input" type="time" value={rules.nightFrom ?? ''} onChange={(e) => setRules({ nightFrom: e.target.value })} /></label>
            <label><span className="label">Night to</span><input className="input" type="time" value={rules.nightTo ?? ''} onChange={(e) => setRules({ nightTo: e.target.value })} /></label>
            <label><span className="label">Book at least (h)</span><input className="input" type="number" min={0} value={rules.minNoticeHours ?? ''} onChange={(e) => setRules({ minNoticeHours: num(e.target.value) })} /></label>
            <label><span className="label">Free cancel (h before)</span><input className="input" type="number" min={0} value={rules.freeCancelHours ?? ''} onChange={(e) => setRules({ freeCancelHours: num(e.target.value) })} /></label>
          </div>
          <p className="mt-2 text-xs text-muted">The vehicle's <b>seats</b> and <b>bags</b> (in the details above) decide how many passengers and bags one vehicle takes; bigger groups book more vehicles. The night surcharge applies to each journey that starts in the night hours.</p>
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-semibold">Extras (buyer can add)</p>
          <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => onChange({ ...value, extras: [...value.extras, { id: newId(), label: '', price: 0 }] })}><Plus className="size-3.5" /> Add</button>
        </div>
        <div className="space-y-2">
          {value.extras.map((e) => (
            <div key={e.id} className="grid grid-cols-[1fr_120px_auto] items-center gap-2">
              <input className="input" placeholder="e.g. Child seat, Extra stop, Meet & assist, Driver allowance" value={e.label} onChange={(x) => setExtra(e.id, { label: x.target.value })} aria-label="Extra" />
              <input className="input" type="number" min={0} step="0.01" placeholder={currency} value={e.price || ''} onChange={(x) => setExtra(e.id, { price: Number(x.target.value) })} aria-label="Extra price" />
              <button type="button" className="p-1.5 text-muted hover:text-red-600" onClick={() => onChange({ ...value, extras: value.extras.filter((x) => x.id !== e.id) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
        </div>
      </div>
      {value.options.length === 0 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(SAMPLE_RATE_CARD)}>Fill with a sample (London chauffeur)</Button>
      )}
    </div>
  )
}

// ---------------- Picker / display (buyer) ----------------

/** Short facts of a transfer: private / shared, journey time, free waiting, meet & greet. */
export function TransferFacts({ o, className }: { o: { shared?: boolean; minutes?: number | null; freeWaitMinutes?: number | null; meetGreet?: boolean }; className?: string }) {
  return (
    <p className={cx('flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted', className)}>
      <span className="inline-flex items-center gap-1"><Users className="size-3" />{o.shared ? 'Shared, per person' : 'Private vehicle'}</span>
      {o.minutes ? <span className="inline-flex items-center gap-1"><Clock className="size-3" />about {o.minutes >= 90 ? `${Math.floor(o.minutes / 60)} h ${o.minutes % 60 ? `${o.minutes % 60} min` : ''}` : `${o.minutes} min`}</span> : null}
      {o.freeWaitMinutes ? <span className="inline-flex items-center gap-1"><Timer className="size-3" />{o.freeWaitMinutes} min free waiting</span> : null}
      {o.meetGreet && <span className="inline-flex items-center gap-1"><Hand className="size-3" />Meet &amp; greet</span>}
    </p>
  )
}

/** Shows the rate card. With onChange it becomes the booking picker (one service, optional guided, extras). */
/** The card as one of its other vehicles: that vehicle's prices (return / guided scaled the same way); services it doesn't do are left out. */
export function vehicleCard(card: RateCardView, vehicleId?: string | null): RateCardView {
  const v = card.vehicles?.find((x) => x.id === vehicleId)
  if (!v) return card
  return {
    ...card,
    km: v.km ? card.km : null,
    options: card.options.filter((o) => v.prices[o.id] !== undefined).map((o) => {
      const price = v.prices[o.id]
      const f = o.price && price != null ? price / o.price : 1
      return { ...o, price, returnPrice: o.returnPrice != null ? Math.round(o.returnPrice * f) : o.returnPrice, guidedPrice: o.guidedPrice != null ? Math.round(o.guidedPrice * f) : o.guidedPrice }
    }),
  }
}

export function RateCardPicker({ card: full, currency, value, onChange, baseVehicle }: { card: RateCardView; currency: string; value?: RateSelection | null; onChange?: (s: RateSelection) => void; baseVehicle?: { name: string; seats?: number | null; bags?: number | null } }) {
  const pick = !!onChange
  const [localVehicle, setLocalVehicle] = useState<string | null>(null)
  const vehicleId = pick ? value?.vehicleId ?? null : localVehicle
  const card = vehicleCard(full, vehicleId)
  const p = (v?: number | null) => (v == null ? '—' : money(v, currency))
  const choose = (optionId: string, guided: boolean) => onChange?.(withTrip(card, { optionId, guided, extras: value?.extras ?? [], vehicleId }, value))
  const pickVehicle = (id: string | null) => {
    if (!pick) { setLocalVehicle(id); return }
    const next = vehicleCard(full, id)
    const still = value && (value.optionId === 'km' ? !!next.km : next.options.some((o) => o.id === value.optionId))
    onChange!(still ? { ...value!, vehicleId: id } : { optionId: '', guided: false, extras: value?.extras ?? [], vehicleId: id, trip: value?.trip })
  }
  const vehicleBar = !!full.vehicles?.length && (
    <div>
      <p className="label">Vehicle</p>
      <div className="flex flex-wrap gap-2">
        {[{ id: null as string | null, name: baseVehicle?.name ?? 'Standard vehicle', seats: baseVehicle?.seats, bags: baseVehicle?.bags }, ...full.vehicles.map((v) => ({ id: v.id as string | null, name: v.name, seats: v.seats, bags: v.bags }))].map((v) => (
          <button key={v.id ?? 'base'} type="button" onClick={() => pickVehicle(v.id)} aria-pressed={vehicleId === v.id}
            className={cx('rounded-xl border px-3 py-2 text-left text-sm', vehicleId === v.id ? 'border-brand bg-brand-light ring-2 ring-brand/20' : 'border-line bg-white hover:border-brand/50')}>
            <b className="block">{v.name}</b>
            <span className="text-xs text-muted">{v.seats ? `up to ${v.seats} passengers` : ''}{v.seats && v.bags ? ' · ' : ''}{v.bags ? `${v.bags} bags` : ''}</span>
          </button>
        ))}
      </div>
    </div>
  )
  const groups = RATE_GROUPS.filter((g) => card.options.some((o) => o.group === g))
  const rules = card.transfer
  const kmBox = card.km && (
    <button type="button" disabled={!pick} onClick={() => choose('km', false)}
      className={cx('mb-3 block w-full rounded-lg border p-3 text-left text-sm', value?.optionId === 'km' ? 'border-brand bg-brand-light' : 'border-line', pick && 'hover:border-brand/60')}>
      <b>Price by km, any pickup and drop</b>
      <span className="block text-xs text-muted">{card.km.cities.length ? `Serves ${card.km.cities.join(', ')}` : 'In the listing city'} · trips up to {card.km.maxKm} km{card.km.meetGreet ? ' · meet & greet' : ''}{card.km.freeWaitMinutes ? ` · ${card.km.freeWaitMinutes} min free waiting` : ''}. The price is worked out from the distance.</span>
    </button>
  )
  if (card.km && card.options.length === 0) return <div className="space-y-3">{vehicleBar}{kmBox}</div>
  return (
    <div className="space-y-4">
      {vehicleBar}
      {kmBox}
      {groups.map((g) => (
        <div key={g}>
          <p className="label">{g === 'Tour' ? 'Tours' : g === 'Day trip' ? 'Day trips' : g === 'Airport transfer' ? 'Airport transfers' : isTransferGroup(g) ? `${g} transfers` : g}</p>
          <div className="divide-y divide-line/70 rounded-lg border border-line">
            {card.options.filter((o) => o.group === g).map((o) => {
              const selected = value?.optionId === o.id
              const transfer = isTransferGroup(g)
              const variants: [boolean, string, number | null | undefined][] = o.guidedPrice != null ? [[false, 'Non-guided', o.price], [true, 'Guided', o.guidedPrice]] : [[false, '', o.price]]
              return (
                <div key={o.id} className={cx('p-3 text-sm', selected && 'bg-brand-light')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{optionName(o)}</p>
                      {transfer ? <TransferFacts o={o} /> : (o.hours != null || o.km != null) && <p className="text-xs text-muted">{[o.hours != null ? `${o.hours} hrs` : null, o.km != null ? `${o.km} km` : null].filter(Boolean).join(' · ')}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {variants.map(([guided, label, price]) => (
                        <Fragment key={label || 'only'}>
                          {pick ? (
                            <button type="button" onClick={() => choose(o.id, guided)} aria-pressed={selected && value?.guided === guided}
                              className={cx('rounded-full border px-3 py-1 text-xs font-semibold', selected && value?.guided === guided ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>
                              {label ? `${label} ` : ''}{p(price)}{transfer ? (o.shared ? ' pp' : ' one way') : ''}
                            </button>
                          ) : <span className="text-sm">{label ? <span className="text-muted">{label} </span> : null}<b>{p(price)}</b>{transfer && <span className="text-muted">{o.shared ? ' pp' : ' one way'}</span>}</span>}
                        </Fragment>
                      ))}
                      {transfer && o.returnPrice != null && <span className="text-xs text-muted">Return {p(o.returnPrice)}</span>}
                    </div>
                  </div>
                  {(o.description || o.inclusions || o.exclusions) && (
                    <div className="mt-1 space-y-0.5 text-xs text-muted">
                      {o.description && <p>{o.description}</p>}
                      {o.inclusions && <p><b className="text-ink">Includes:</b> {o.inclusions}</p>}
                      {o.exclusions && <p><b className="text-ink">Excludes:</b> {o.exclusions}</p>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {rules && card.options.some((o) => isTransferGroup(o.group)) && (rules.nightPercent > 0 || rules.freeCancelHours || rules.minNoticeHours) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {rules.nightPercent > 0 && <span className="inline-flex items-center gap-1"><Moon className="size-3" />+{rules.nightPercent}% for pickups {rules.nightFrom}–{rules.nightTo}</span>}
          {rules.freeCancelHours ? <span>Free cancellation up to {rules.freeCancelHours} h before pickup</span> : null}
          {rules.minNoticeHours ? <span>Book at least {rules.minNoticeHours} h ahead</span> : null}
        </p>
      )}
      {card.extras.length > 0 && (
        <div>
          <p className="label">Extras{pick ? ' (optional)' : ''}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {card.extras.map((e) => {
              const on = !!value?.extras.includes(e.id)
              return pick ? (
                <label key={e.id} className={cx('flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-2 text-sm', on ? 'border-brand bg-brand-light' : 'border-line')}>
                  <span className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={on} disabled={!value}
                    onChange={() => value && onChange!({ ...value, extras: on ? value.extras.filter((x) => x !== e.id) : [...value.extras, e.id] })} />{e.label}</span>
                  <b>+{p(e.price)}</b>
                </label>
              ) : (
                <div key={e.id} className="flex items-center justify-between rounded-lg border border-line p-2 text-sm"><span>{e.label}</span><b>+{p(e.price)}</b></div>
              )
            })}
          </div>
          {pick && !value && <p className="mt-1 text-xs text-muted">Choose a service first.</p>}
        </div>
      )}
    </div>
  )
}

// ---------------- Journey (buyer, transfers) ----------------

/** The journey details of a transfer booking: one way / return, direction, date and time, flight, passengers, bags, addresses. */
export function TransferTripForm({ option, value, onChange, seats, bags, compact }: {
  option: { place?: string | null; title: string; group: string; shared?: boolean }
  value: TransferTrip; onChange: (t: TransferTrip) => void; seats?: number | null; bags?: number | null; compact?: boolean
}) {
  const set = (p: Partial<TransferTrip>) => onChange({ ...value, ...p })
  const byKm = (option as { id?: string }).id === 'km'
  const hub = option.place ?? ''
  const zone = option.title
  const [from, to] = value.reverse ? [zone, hub] : [hub, zone]
  const flightLabel = option.group === 'Airport transfer' ? 'Flight no.' : 'Train / bus no.'
  const pax = value.adults + value.children + value.infants
  const vehicles = option.shared ? 1 : Math.max(1, seats ? Math.ceil(pax / seats) : 1, bags ? Math.ceil(value.bags / bags) : 1)
  const n = (v: string, min = 0) => Math.max(min, Number(v) || 0)
  const grid = compact ? 'grid grid-cols-2 gap-2' : 'grid gap-2 sm:grid-cols-4'
  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        {([false, true] as const).map((r) => (
          <button key={String(r)} type="button" onClick={() => set({ return: r, returnAt: r ? value.returnAt ?? value.pickupAt.slice(0, 10) + 'T18:00' : null })}
            className={cx('rounded-full border px-3 py-1 text-xs font-semibold', value.return === r ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{r ? 'Return' : 'One way'}</button>
        ))}
        {byKm ? <span className="ml-auto text-xs font-semibold text-brand">Price by km</span> : <button type="button" onClick={() => set({ reverse: !value.reverse })} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-brand" title="Swap direction">
          <ArrowLeftRight className="size-3.5" /> {from} → {to}
        </button>}
      </div>
      {byKm && (
        <div className="grid gap-2 sm:grid-cols-2">
          <PlaceInput mode="point" label="Pickup" required value={value.from ?? ''} onChange={(v) => set({ from: v })} />
          <PlaceInput mode="point" label="Drop" required value={value.to ?? ''} onChange={(v) => set({ to: v })} />
        </div>
      )}
      <div className={grid}>
        <label className="col-span-2 text-sm"><span className="label">Pickup date &amp; time</span><input className="input" type="datetime-local" required value={value.pickupAt} onChange={(e) => set({ pickupAt: e.target.value })} /></label>
        <label className="col-span-2 text-sm"><span className="label">{flightLabel} {value.reverse ? '(departing)' : '(arriving)'}</span><input className="input" placeholder={option.group === 'Airport transfer' ? 'e.g. BA 142' : 'Optional'} value={value.flightNumber ?? ''} onChange={(e) => set({ flightNumber: e.target.value })} /></label>
        <label className="text-sm"><span className="label inline-flex items-center gap-1"><Users className="size-3" /> Adults</span><input className="input" type="number" min={1} max={60} value={value.adults} onChange={(e) => set({ adults: n(e.target.value, 1) })} /></label>
        <label className="text-sm"><span className="label">Children (2-11)</span><input className="input" type="number" min={0} max={60} value={value.children} onChange={(e) => set({ children: n(e.target.value) })} /></label>
        <label className="text-sm"><span className="label inline-flex items-center gap-1"><Baby className="size-3" /> Infants</span><input className="input" type="number" min={0} max={20} value={value.infants} onChange={(e) => set({ infants: n(e.target.value) })} /></label>
        <label className="text-sm"><span className="label inline-flex items-center gap-1"><Briefcase className="size-3" /> Bags</span><input className="input" type="number" min={0} max={100} value={value.bags} onChange={(e) => set({ bags: n(e.target.value) })} /></label>
        <label className="col-span-2 text-sm"><span className="label">Pickup address</span><input className="input" placeholder={value.reverse ? 'Hotel / street address' : hub ? `${hub}: terminal or gate (optional)` : 'Terminal, gate or address (optional)'} value={value.pickupAddress ?? ''} onChange={(e) => set({ pickupAddress: e.target.value })} /></label>
        <label className="col-span-2 text-sm"><span className="label">Drop address</span><input className="input" placeholder={value.reverse ? `${hub}: terminal (optional)` : 'Hotel / street address'} value={value.dropAddress ?? ''} onChange={(e) => set({ dropAddress: e.target.value })} /></label>
        {value.return && <>
          <label className="col-span-2 text-sm"><span className="label">Return date &amp; time ({to} → {from})</span><input className="input" type="datetime-local" required value={value.returnAt ?? ''} onChange={(e) => set({ returnAt: e.target.value })} /></label>
          <label className="col-span-2 text-sm"><span className="label">Return {flightLabel.toLowerCase()}</span><input className="input" value={value.returnFlightNumber ?? ''} onChange={(e) => set({ returnFlightNumber: e.target.value })} /></label>
        </>}
      </div>
      {!option.shared && (seats || bags) ? (
        <p className={cx('text-xs', vehicles > 1 ? 'font-semibold text-amber-800' : 'text-muted')}>
          One vehicle takes {seats ? `${seats} passengers` : ''}{seats && bags ? ' and ' : ''}{bags ? `${bags} bags` : ''}. {vehicles > 1 ? `Your group needs ${vehicles} vehicles: set the quantity to ${vehicles}.` : ''}
        </p>
      ) : option.shared ? <p className="text-xs text-muted">Shared transfer: priced per passenger (infants free).</p> : null}
    </div>
  )
}

/** Vehicles a group needs (private transfers), from the vehicle's seats and bags. */
export function vehiclesFor(trip: TransferTrip | null | undefined, seats?: number | null, bags?: number | null) {
  if (!trip) return 1
  const pax = trip.adults + trip.children + trip.infants
  return Math.max(1, seats ? Math.ceil(pax / seats) : 1, bags ? Math.ceil(trip.bags / bags) : 1)
}


/** Other vehicles on the same listing (e.g. SUV up to 5, van up to 15): seats, bags and their own price for each service and per km. */
function VehiclesEditor({ value, onChange, currency }: { value: RateCardData; onChange: (v: RateCardData) => void; currency: string }) {
  const list = value.vehicles ?? []
  const setV = (k: number, p: Partial<VehicleChoice>) => onChange({ ...value, vehicles: list.map((v, j) => (j === k ? { ...v, ...p } : v)) })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  const add = () => onChange({ ...value, vehicles: [...list, { id: newId(), name: list.length === 0 ? 'SUV (Innova)' : 'Tempo Traveller', seats: list.length === 0 ? 6 : 15, bags: list.length === 0 ? 4 : 10, prices: {}, km: value.km ? { ...value.km, baseFare: Math.round(value.km.baseFare * 1.6), perKm: Math.round(value.km.perKm * 1.4), minFare: Math.round(value.km.minFare * 1.6) } : null }] })
  const services = value.options.filter((o) => o.title.trim())
  return (
    <div className={cx('rounded-lg border p-3', list.length ? 'border-brand bg-brand-light/40' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm"><b>Other vehicles on this listing</b><span className="block text-xs text-muted">Offer bigger vehicles with their own prices, e.g. sedan up to 3, SUV up to 5, van up to 15. Buyers see the vehicles that fit their group.</span></span>
        {list.length < 6 && <Button type="button" size="sm" variant="outline" onClick={add}><Plus className="size-4" /> Add vehicle</Button>}
      </div>
      {list.map((v, k) => (
        <div key={v.id} className="mt-3 rounded-lg border border-line bg-white p-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_100px_100px_auto]">
            <label className="text-sm"><span className="label">Vehicle</span><input className="input" value={v.name} onChange={(e) => setV(k, { name: e.target.value })} /></label>
            <label className="text-sm"><span className="label">Seats</span><input className="input" type="number" min={1} max={60} value={v.seats} onChange={(e) => setV(k, { seats: Math.max(1, num(e.target.value)) })} /></label>
            <label className="text-sm"><span className="label">Bags</span><input className="input" type="number" min={0} max={60} value={v.bags} onChange={(e) => setV(k, { bags: num(e.target.value) })} /></label>
            <button type="button" className="self-end p-2 text-muted hover:text-red-600" onClick={() => onChange({ ...value, vehicles: list.filter((_, j) => j !== k) })} aria-label="Remove vehicle"><Trash2 className="size-4" /></button>
          </div>
          {services.length > 0 && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((o) => (
                <label key={o.id} className="text-xs"><span className="mb-0.5 block truncate text-muted" title={optionName(o)}>{optionName(o)} <span className="text-ink">(standard {money(o.price, currency)})</span></span>
                  <input className="input" type="number" min={0} placeholder="Not offered" value={v.prices?.[o.id] ?? ''} onChange={(e) => { const prices = { ...(v.prices ?? {}) }; if (e.target.value === '') delete prices[o.id]; else prices[o.id] = num(e.target.value); setV(k, { prices }) }} /></label>
              ))}
            </div>
          )}
          {value.km && (
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <label><span className="mb-0.5 block text-muted">Base fare ({currency})</span><input className="input" type="number" min={0} value={v.km?.baseFare ?? ''} onChange={(e) => setV(k, { km: { ...(v.km ?? value.km!), baseFare: num(e.target.value) } })} /></label>
              <label><span className="mb-0.5 block text-muted">Per km ({currency})</span><input className="input" type="number" min={0} step="0.5" value={v.km?.perKm ?? ''} onChange={(e) => setV(k, { km: { ...(v.km ?? value.km!), perKm: num(e.target.value) } })} /></label>
              <label><span className="mb-0.5 block text-muted">Minimum fare ({currency})</span><input className="input" type="number" min={0} value={v.km?.minFare ?? ''} onChange={(e) => setV(k, { km: { ...(v.km ?? value.km!), minFare: num(e.target.value) } })} /></label>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
