import { useMemo, useState } from 'react'
import { BedDouble, Bus, Check, ChevronDown, Clock, Coffee, Compass, MapPin, Plane, ShieldCheck, Sparkles, UserRound, Users } from 'lucide-react'
import { money, plural } from '../lib/format'
import { cx } from './ui'
import type { TourFields } from './TourView'
import { TripMap, packagePlan } from './TripMap'

// ---------------- Types (match Infrastructure/Packages.cs) ----------------
/** A transfer on one day. Kind: Arrival, Departure, Inter-city, Sightseeing, Local. */
export interface PackageTransfer { kind: string; from?: string | null; to?: string | null; time?: string | null; vehicle?: string | null; shared: boolean; minutes?: number | null; km?: number | null; notes?: string | null }
export const TRANSFER_KINDS = ['Arrival', 'Departure', 'Inter-city', 'Sightseeing', 'Local'] as const
export interface PackageMeals { breakfast: boolean; lunch: boolean; dinner: boolean }
export interface PackageHotel { name?: string | null; stars?: number | null; roomType?: string | null; nights?: number | null; location?: string | null }
export interface PackageFlight { airline?: string | null; flightNumber?: string | null; from?: string | null; to?: string | null; depart?: string | null; arrive?: string | null }
export interface PackageDay { day: number; title: string; description?: string | null; image?: string | null; location?: string | null; transfers?: PackageTransfer[] | null; meals?: PackageMeals | null; hotel?: PackageHotel | null; flight?: PackageFlight | null; activities?: string[] | null ; coach?: string | null; guide?: string | null; items?: PackageDayItem[] | null }
/** A tour / service on one day: type (entrance ticket, excursion …), vehicle, guide, optional tour, details. */
export interface PackageDayItem { type: string; vehicle?: string | null; guide?: string | null; optional: boolean; details?: string | null }
export interface PackageAddon { id: string; name: string; description?: string | null; price: number | null }
/** Holiday prices per person by occupancy. Seller side: own prices; buyer side: prices at the buyer's level (null = hidden) with has* flags. */
export interface PackageFares {
  twin?: number | null; singleSupplement?: number | null; triple?: number | null; childWithBed?: number | null; childNoBed?: number | null; infant?: number | null; gst: boolean; tcs: boolean
  hasSingle?: boolean; hasTriple?: boolean; hasChildBed?: boolean; hasChildNoBed?: boolean; hasInfant?: boolean
}
export interface PackagePick { twin: number; single: number; triple: number; childBed: number; childNoBed: number; infant: number }
export const pickSeats = (p: PackagePick) => p.twin + p.single + p.triple + p.childBed + p.childNoBed
export interface PackageInfo extends TourFields {
  fares?: PackageFares | null
  /** Holiday choices: the seller's groups (builder) or, for buyers, the groups with prices at their level. */
  options?: import('./PackageChoices').PkgOptionGroups | import('./PackageChoices').GroupView[] | null
  visa?: 'Included' | 'Not included' | 'On arrival' | 'Not required' | null; visaNote?: string | null
  /** Holidays: payment milestones (daysBefore null = on confirmation) and the cancellation schedule. */
  payments?: { label: string; percent: number; daysBefore?: number | null }[] | null; cancellation?: { daysBefore: number; refundPercent: number }[] | null
  overview?: string | null; highlights?: string[] | null; tags?: string[] | null; packageType?: string | null
  nights?: number | null; days?: number | null; destinations?: { city: string; state?: string | null; country: string }[] | null
  starRating?: number | null; hotelCategory?: string | null; groupSize?: string | null; difficulty?: string | null
  tourManager: boolean; guide: boolean; airportTransfer: boolean; visaRequired: boolean; passportRequired: boolean; meals?: string | null
  itinerary?: PackageDay[] | null; addons?: PackageAddon[] | null; childPrice?: number | null; singleSupplement?: number | null
  bookingDeadlineDays?: number | null; waitlist: boolean; faqs?: { question: string; answer: string }[] | null; goodToKnow?: string[] | null; label?: string | null
}

const Fact = ({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value?: string | number | null }) => value == null || value === '' ? null : (
  <div className="flex items-center gap-2 rounded-xl bg-paper px-3 py-2"><Icon className="size-4 text-brand" /><div><p className="text-[10px] font-semibold tracking-wide text-muted uppercase">{label}</p><p className="text-sm font-semibold">{value}</p></div></div>
)

/**
 * A holiday / activity package as the buyer sees it: quick facts, coverage, overview and highlights, the day-by-day itinerary
 * (transport, meals, hotel, flight, activities), add-ons to tick with a live estimate, FAQs and "good to know".
 */
export function PackageView({ p, currency, unit, price, selected, onToggle, className, showcase }: {
  p: PackageInfo; currency: string; unit: string; price?: number | null; selected?: string[]; onToggle?: (id: string) => void; className?: string
  /** Template 2 shows the quick facts, overview and highlights itself. */
  showcase?: boolean
}) {
  const [openDay, setOpenDay] = useState<number | null>(1)
  const addons = p.addons ?? []
  const addonTotal = addons.filter((a) => selected?.includes(a.id)).reduce((s, a) => s + (a.price ?? 0), 0)
  const duration = p.nights != null || p.days != null ? `${p.nights ?? 0}N / ${p.days ?? (p.nights ?? 0) + 1}D` : null
  const places = (p.destinations ?? []).map((d) => d.city).join(' · ')
  const plan = useMemo(() => packagePlan(p), [p])
  return (
    <div className={cx('space-y-6', className)}>
      {/* Quick facts */}
      {!showcase && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        <Fact icon={Clock} label="Duration" value={duration} />
        <Fact icon={MapPin} label="Destinations" value={places || null} />
        <Fact icon={Compass} label="Type" value={p.packageType} />
        <Fact icon={BedDouble} label="Stay" value={p.hotelCategory ?? (p.starRating ? `${p.starRating}★ hotels` : null)} />
        <Fact icon={Users} label="Group" value={p.groupSize} />
        <Fact icon={Sparkles} label="Difficulty" value={p.difficulty} />
        <Fact icon={Coffee} label="Meals" value={p.meals} />
      </div>}

      {/* Coverage at a glance */}
      {(p.tourManager || p.guide || p.airportTransfer || p.visa || p.packageType === 'International' || !!p.itinerary?.length) && (
        <div>
          <p className="label">Package coverage at a glance</p>
          <div className="flex flex-wrap gap-2 text-sm">
            {p.tourManager ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"><UserRound className="size-4" /> Tour manager with the group</span>
              : !!p.itinerary?.length && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-3 py-1 text-muted"><UserRound className="size-4" /> No tour manager</span>}
            {p.guide && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"><Compass className="size-4" /> Guide</span>}
            {p.airportTransfer && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"><Plane className="size-4" /> Airport transfers</span>}
            {!p.visa && p.packageType === 'International' && <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-amber-900">Visa: ask the agency</span>}
            {p.visa && <span className={cx('inline-flex items-center gap-1 rounded-full px-3 py-1', p.visa === 'Included' || p.visa === 'Not required' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')} title={p.visaNote ?? ''}>Visa: {p.visa.toLowerCase()}{p.visaNote ? ` · ${p.visaNote}` : ''}</span>}
          </div>
        </div>
      )}

      {!showcase && (p.overview || p.highlights?.length) && (
        <div>
          {p.overview && <><p className="label">Overview</p><p className="text-sm whitespace-pre-line">{p.overview}</p></>}
          {!!p.highlights?.length && (
            <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">{p.highlights.map((h) => <li key={h} className="flex gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />{h}</li>)}</ul>
          )}
        </div>
      )}

      {/* Trip map: the stops (hubs) in order, with the transfers */}
      <TripMap plan={plan} title="Trip map: the tour plan" />

      {/* Day by day */}
      {!!p.itinerary?.some((d) => d.transfers?.length) && (
        <div>
          <p className="label">Transfers</p>
          <div className="overflow-x-auto rounded-xl border border-line bg-white">
            <table className="table text-sm">
              <thead><tr><th>Day</th><th>Transfer</th><th>Route</th><th>Vehicle</th><th>Time</th></tr></thead>
              <tbody>{p.itinerary.flatMap((d) => (d.transfers ?? []).map((t, k) => (
                <tr key={`${d.day}-${k}`}>
                  <td className="font-semibold">{d.day}</td>
                  <td><span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold', t.kind === 'Arrival' || t.kind === 'Departure' ? 'bg-emerald-50 text-emerald-800' : 'bg-paper')}>{t.kind}</span></td>
                  <td>{[t.from, t.to].filter(Boolean).join(' → ')}{t.notes && <span className="block text-xs text-muted">{t.notes}</span>}</td>
                  <td>{t.vehicle ?? '—'}<span className="block text-xs text-muted">{t.shared ? 'Shared' : 'Private'}</span></td>
                  <td className="text-xs whitespace-nowrap">{t.time ?? ''}{t.minutes ? <span className="block text-muted">about {t.minutes >= 90 ? `${Math.round(t.minutes / 60)} h` : `${t.minutes} min`}{t.km ? ` · ${t.km} km` : ''}</span> : null}</td>
                </tr>
              )))}</tbody>
            </table>
          </div>
        </div>
      )}

      {!!p.itinerary?.length && (
        <div>
          <p className="label">Day by day itinerary</p>
          <ol className="space-y-2">
            {p.itinerary.map((d) => {
              const open = openDay === d.day
              return (
                <li key={d.day} className="overflow-hidden rounded-xl border border-line bg-white">
                  <button type="button" onClick={() => setOpenDay(open ? null : d.day)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-brand">{d.day}</span>
                    <span className="min-w-0 flex-1"><b className="block truncate">{d.title}</b>{d.location && <span className="text-xs text-muted">{d.location}</span>}</span>
                    {d.meals && <span className="hidden gap-1 sm:flex">{(['breakfast', 'lunch', 'dinner'] as const).map((m) => <span key={m} className={cx('rounded px-1.5 text-[10px] font-semibold', d.meals![m] ? 'bg-emerald-50 text-emerald-700' : 'bg-paper text-muted line-through')}>{m[0].toUpperCase()}</span>)}</span>}
                    <ChevronDown className={cx('size-4 text-muted transition-transform', open && 'rotate-180')} />
                  </button>
                  {open && (
                    <div className="grid gap-4 border-t border-line/70 p-4 sm:grid-cols-[minmax(0,1fr)_200px]">
                      <div className="space-y-3 text-sm">
                        {d.description && <p className="whitespace-pre-line">{d.description}</p>}
                        {(d.transfers ?? []).map((t, k) => <p key={k} className="flex items-start gap-2"><Bus className="mt-0.5 size-4 shrink-0 text-brand" /><span><b>{t.kind}</b>: {[t.from, t.to].filter(Boolean).join(' → ')}{t.time ? ` at ${t.time}` : ''}{t.vehicle ? ` · ${t.vehicle}` : ''} · {t.shared ? 'shared' : 'private'}{t.notes ? ` · ${t.notes}` : ''}</span></p>)}
                        {d.hotel && <p className="flex items-start gap-2"><BedDouble className="mt-0.5 size-4 shrink-0 text-brand" /><span><b>{d.hotel.name}</b>{d.hotel.stars ? ` ${'★'.repeat(d.hotel.stars)}` : ''}{d.hotel.roomType ? ` · ${d.hotel.roomType}` : ''}{d.hotel.nights ? ` · ${d.hotel.nights} night${d.hotel.nights > 1 ? 's' : ''}` : ''}{d.hotel.location ? ` · ${d.hotel.location}` : ''}</span></p>}
                        {d.flight && <p className="flex items-start gap-2"><Plane className="mt-0.5 size-4 shrink-0 text-brand" /><span>{[d.flight.airline, d.flight.flightNumber].filter(Boolean).join(' ')} {d.flight.from && `${d.flight.from} → ${d.flight.to ?? ''}`} {d.flight.depart && `(${d.flight.depart}${d.flight.arrive ? ` – ${d.flight.arrive}` : ''})`}</span></p>}
                        {(d.coach || d.guide) && (
                          <p className="flex flex-wrap gap-1.5">
                            {d.coach && <span className="inline-flex items-center gap-1 rounded-full bg-brand-light px-2 py-0.5 text-xs font-semibold text-brand"><Bus className="size-3" /> {d.coach}</span>}
                            {d.guide && <span className="inline-flex items-center gap-1 rounded-full bg-brand-light px-2 py-0.5 text-xs font-semibold text-brand"><Users className="size-3" /> {d.guide}</span>}
                          </p>
                        )}
                        {!!d.items?.length && (
                          <ul className="space-y-1.5">
                            {d.items.map((x, k) => (
                              <li key={k} className="rounded-lg border border-line px-3 py-2">
                                <p className="flex flex-wrap items-center gap-1.5">
                                  <b>{x.type}</b>
                                  {x.optional && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">Optional tour</span>}
                                  {x.vehicle && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 text-xs"><Bus className="size-3" /> {x.vehicle}</span>}
                                  {x.guide && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 text-xs"><Users className="size-3" /> Guide: {x.guide}</span>}
                                </p>
                                {x.details && <p className="mt-1 whitespace-pre-line text-muted">{x.details}</p>}
                              </li>
                            ))}
                          </ul>
                        )}
                        {!!d.activities?.length && <ul className="flex flex-wrap gap-1.5">{d.activities.map((a) => <li key={a} className="rounded-full bg-paper px-2 py-0.5 text-xs">{a}</li>)}</ul>}
                        {d.meals && <p className="text-xs text-muted sm:hidden">Meals: {(['breakfast', 'lunch', 'dinner'] as const).filter((m) => d.meals![m]).join(', ') || 'none'}</p>}
                      </div>
                      {d.image && <img src={d.image} alt="" className="h-32 w-full rounded-lg object-cover" loading="lazy" />}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}

      {/* Add-ons + live estimate */}
      {addons.length > 0 && (
        <div>
          <p className="label">Optional add-ons</p>
          <ul className="divide-y divide-line/70 rounded-xl border border-line">
            {addons.map((a) => (
              <li key={a.id}>
                <label className={cx('flex items-center gap-3 px-4 py-2.5 text-sm', onToggle && 'cursor-pointer')}>
                  {onToggle && <input type="checkbox" className="size-4 accent-brand" checked={!!selected?.includes(a.id)} onChange={() => onToggle(a.id)} />}
                  <span className="flex-1"><b>{a.name}</b>{a.description && <span className="block text-xs text-muted">{a.description}</span>}</span>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{a.price != null ? `+ ${money(a.price, currency)}` : '—'}<span className="block text-right text-[10px] font-normal text-muted">per {unit}</span></span>
                </label>
              </li>
            ))}
          </ul>
          {price != null && onToggle && (
            <div className="mt-2 flex items-center justify-between rounded-xl bg-brand-light px-4 py-2 text-sm">
              <span>Estimate per {unit}: package {money(price, currency)}{addonTotal > 0 ? ` + add-ons ${money(addonTotal, currency)}` : ''}</span>
              <b className="text-lg text-brand">{money(price + addonTotal, currency)}</b>
            </div>
          )}
        </div>
      )}

      {/* Prices per person by occupancy */}
      {p.fares && (p.fares.twin != null || price != null) && (
        <div className="rounded-xl border border-line p-3">
          <p className="label">Price per person</p>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {([['Twin / double share', p.fares.twin ?? price], ['Single room', p.fares.singleSupplement != null ? (p.fares.twin ?? price ?? 0) + p.fares.singleSupplement : null], ['Triple share', p.fares.triple],
               ['Child with bed', p.fares.childWithBed], ['Child without bed', p.fares.childNoBed], ['Infant (under 2)', p.fares.infant]] as const).filter(([, v]) => v != null).map(([l, v]) => (
              <div key={l} className="rounded-lg bg-paper px-3 py-2"><p className="text-xs text-muted">{l}</p><p className="font-semibold tabular-nums">{money(v, currency)}</p></div>
            ))}
          </div>
          {(p.fares.gst || p.fares.tcs) && <p className="mt-2 text-xs text-muted">{[p.fares.gst && 'GST applies', p.fares.tcs && 'TCS applies (international package, as per law)'].filter(Boolean).join(' · ')}</p>}
        </div>
      )}

      {/* Payment milestones + cancellation schedule */}
      {(!!p.payments?.length || !!p.cancellation?.length) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {!!p.payments?.length && (
            <div className="rounded-xl border border-line p-3">
              <p className="label">Payment schedule</p>
              <ul className="space-y-1.5 text-sm">
                {p.payments.map((m, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3">
                    <span><b>{m.label}</b> <span className="text-muted">· {m.daysBefore == null ? 'on confirmation' : m.daysBefore === 0 ? 'on departure day' : `${m.daysBefore} days before departure`}</span></span>
                    <span className="tabular-nums"><b>{m.percent}%</b>{price != null && <span className="block text-right text-xs text-muted">{money(Math.round(price * m.percent) / 100, currency)} / {unit}</span>}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!p.cancellation?.length && (
            <div className="rounded-xl border border-line p-3">
              <p className="label">Cancellation schedule</p>
              <ul className="space-y-1.5 text-sm">
                {p.cancellation.map((c, i) => {
                  const prev = i > 0 ? p.cancellation![i - 1].daysBefore - 1 : null
                  return <li key={i} className="flex justify-between gap-3"><span>{prev == null ? `${c.daysBefore}+ days before departure` : `${c.daysBefore}–${prev} days before`}</span><b className={c.refundPercent > 0 ? 'text-emerald-700' : 'text-red-700'}>{c.refundPercent}% refund</b></li>
                })}
                <li className="flex justify-between gap-3 text-muted"><span>Less than {p.cancellation[p.cancellation.length - 1].daysBefore} days</span><b className="text-red-700">No refund</b></li>
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Good to know + FAQs */}
      {(p.visaRequired || p.passportRequired || !!p.goodToKnow?.length || p.bookingDeadlineDays != null) && (
        <div>
          <p className="label flex items-center gap-1"><ShieldCheck className="size-3.5" /> Good to know</p>
          <ul className="space-y-1 text-sm">
            {p.passportRequired && <li>• A valid passport is needed.</li>}
            {p.visaRequired && <li>• A visa is needed for this trip.</li>}
            {p.bookingDeadlineDays != null && p.bookingDeadlineDays > 0 && <li>• Book at least {plural(p.bookingDeadlineDays, 'day')} before travel.</li>}
            {(p.goodToKnow ?? []).map((g) => <li key={g}>• {g}</li>)}
          </ul>
        </div>
      )}
      {!!p.faqs?.length && (
        <div>
          <p className="label">Frequently asked questions</p>
          <div className="divide-y divide-line/70 rounded-xl border border-line">
            {p.faqs.map((f) => (
              <details key={f.question} className="group px-4 py-2.5 text-sm">
                <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">{f.question}<ChevronDown className="size-4 text-muted group-open:rotate-180" /></summary>
                <p className="mt-1 text-muted whitespace-pre-line">{f.answer}</p>
              </details>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
