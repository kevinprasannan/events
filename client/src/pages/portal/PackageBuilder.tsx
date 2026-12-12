import { ChoiceEditor } from '../../components/PackageChoices'
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, Upload } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Input, Select, Textarea, cx } from '../../components/ui'
import { TRANSFER_KINDS, type PackageDay, type PackageDayItem, type PackageInfo, type PackageTransfer } from '../../components/PackageView'
import { PlaceInput, findPoint, journeyOf, usePlaces } from '../../components/PlaceInput'

export const emptyPackage = (): PackageInfo => ({
  overview: '', highlights: [], tags: [], packageType: 'Domestic', nights: 2, days: 3, destinations: [{ city: '', state: '', country: 'India' }],
  starRating: null, hotelCategory: '', groupSize: '', difficulty: 'Easy', tourManager: false, guide: false, airportTransfer: false,
  visaRequired: false, passportRequired: false, meals: '', itinerary: [], addons: [], childPrice: null, singleSupplement: null,
  bookingDeadlineDays: null, waitlist: false, faqs: [], goodToKnow: [], label: '',
})

const blankDay = (n: number): PackageDay => ({ day: n, title: '', description: '', image: null, location: '', transfers: [], meals: { breakfast: false, lunch: false, dinner: false }, hotel: null, flight: null, activities: [] })
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const Sec = ({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) => (
  <div className="space-y-3 rounded-2xl border border-line-soft bg-paper/50 p-4" data-pkg-sec={title}><div className="flex items-start gap-2.5"><span className="mt-1 h-4 w-1 shrink-0 rounded-full bg-accent" /><div><p className="font-bold text-deep">{title}</p>{hint && <p className="text-xs text-muted">{hint}</p>}</div></div>{children}</div>
)
const Tick = ({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
)

/**
 * Package builder (holidays; lighter for activities and sightseeing): everything the detail page shows — quick facts, coverage,
 * overview and highlights, day-by-day itinerary, add-ons, FAQs and "good to know". Departures and seats are the listing's dates and stock.
 */
export function PackageBuilder({ value, onChange, currency, light, currencies, onCurrency }: { value: PackageInfo; onChange: (p: PackageInfo) => void; currency: string; light?: boolean
  /** Owner, 22 Nov 2026: currency chosen right in the price section too (the same listing currency as Pricing). */
  currencies?: string[]; onCurrency?: (c: string) => void }) {
  const p = value
  const set = (patch: Partial<PackageInfo>) => onChange({ ...p, ...patch })
  const days = p.itinerary ?? []
  const [openDay, setOpenDay] = useState<number | null>(days.length ? 0 : null)
  const setDay = (i: number, patch: Partial<PackageDay>) => set({ itinerary: days.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  const move = (i: number, dir: -1 | 1) => { const a = [...days]; const [x] = a.splice(i, 1); a.splice(i + dir, 0, x); set({ itinerary: a.map((d, k) => ({ ...d, day: k + 1 })) }) }
  const fillDays = () => { const n = Math.max(1, p.days ?? (p.nights ?? 0) + 1); set({ itinerary: Array.from({ length: n }, (_, k) => days[k] ?? blankDay(k + 1)) }); setOpenDay(0) }
  const [uploading, setUploading] = useState<number | null>(null)
  const uploadImage = async (i: number, file: File) => { setUploading(i); try { const r = await api.upload(file); setDay(i, { image: r.url }) } finally { setUploading(null) } }

  return (
    <div className="space-y-4">
      <Sec title="Quick facts">
        <div className="grid gap-3 sm:grid-cols-4">
          {!light && <label className="block"><span className="label">Type</span><select className="input" value={p.packageType ?? ''} onChange={(e) => set({ packageType: e.target.value })}><option>Domestic</option><option>International</option></select></label>}
          <Input label={light ? 'Duration (hours / days)' : 'Nights'} type="number" min={0} value={p.nights ?? ''} onChange={(e) => set({ nights: e.target.value === '' ? null : Number(e.target.value) })} />
          {!light && <Input label="Days" type="number" min={1} value={p.days ?? ''} onChange={(e) => set({ days: e.target.value === '' ? null : Number(e.target.value) })} />}
          <Input label="Group size" value={p.groupSize ?? ''} onChange={(e) => set({ groupSize: e.target.value })} placeholder="Small group (2-12)" />
          <label className="block"><span className="label">Difficulty</span><select className="input" value={p.difficulty ?? ''} onChange={(e) => set({ difficulty: e.target.value })}><option value="">—</option><option>Easy</option><option>Moderate</option><option>Challenging</option></select></label>
          {!light && <Input label="Hotel category" value={p.hotelCategory ?? ''} onChange={(e) => set({ hotelCategory: e.target.value })} placeholder="4-star resort" />}
          {!light && <Input label="Star rating" type="number" min={1} max={7} value={p.starRating ?? ''} onChange={(e) => set({ starRating: e.target.value === '' ? null : Number(e.target.value) })} />}
          <Input label="Meals" value={p.meals ?? ''} onChange={(e) => set({ meals: e.target.value })} placeholder="Breakfast daily, 2 dinners" />
          <Input label="Label (optional)" value={p.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="Couples' pick" />
        </div>
        <div>
          <p className="label">Destinations</p>
          <div className="space-y-2">
            {(p.destinations ?? []).map((d, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2">
                <PlaceInput mode="city" placeholder="City" value={d.city} country={d.country || undefined} state={d.state || undefined}
                  onChange={(v) => set({ destinations: (p.destinations ?? []).map((x, j) => (j === i ? { ...x, city: v } : x)) })}
                  onPick={(v, h) => set({ destinations: (p.destinations ?? []).map((x, j) => (j === i ? { ...x, city: v, state: h.state ?? x.state, country: h.country ?? x.country } : x)) })} />
                <PlaceInput mode="state" placeholder="State" value={d.state ?? ''} country={d.country || undefined}
                  onChange={(v) => set({ destinations: (p.destinations ?? []).map((x, j) => (j === i ? { ...x, state: v } : x)) })} />
                <PlaceInput mode="country" placeholder="Country" value={d.country}
                  onChange={(v) => set({ destinations: (p.destinations ?? []).map((x, j) => (j === i ? { ...x, country: v } : x)) })} />
                <button type="button" className="text-muted hover:text-red-600" onClick={() => set({ destinations: (p.destinations ?? []).filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => set({ destinations: [...(p.destinations ?? []), { city: '', state: '', country: 'India' }] })}><Plus className="size-4" /> Add destination</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          {!light ? <label className="text-sm"><span className="label">Tour manager</span>
            <select className="input w-56" value={p.tourManager ? 'yes' : 'no'} onChange={(e) => set({ tourManager: e.target.value === 'yes' })}><option value="yes">Available (travels with the group)</option><option value="no">Not available</option></select></label>
            : <Tick label="Tour manager" value={p.tourManager} onChange={(v) => set({ tourManager: v })} />}
          <Tick label="Guide" value={p.guide} onChange={(v) => set({ guide: v })} />
          <Tick label="Airport transfers" value={p.airportTransfer} onChange={(v) => set({ airportTransfer: v })} />
          {!light && (p.packageType === 'International' || (p.destinations ?? []).some((d) => d.country && d.country.trim().toLowerCase() !== 'india')) && <label className="block w-full rounded-lg border border-amber-200 bg-amber-50/60 p-2 text-sm"><span className="label">Visa (international package: tell buyers if it is included)</span>
            <span className="flex gap-2"><select className="input w-44" value={p.visa ?? ''} onChange={(e) => set({ visa: (e.target.value || null) as PackageInfo['visa'] })}><option value="">Not stated</option><option>Included</option><option>Not included</option><option>On arrival</option><option>Not required</option></select>
              <input className="input flex-1" placeholder="Note, e.g. UAE e-visa included for Indian passports" value={p.visaNote ?? ''} onChange={(e) => set({ visaNote: e.target.value })} /></span></label>}
          {!light && <Tick label="Visa required" value={p.visaRequired} onChange={(v) => set({ visaRequired: v })} />}
          {!light && <Tick label="Passport required" value={p.passportRequired} onChange={(v) => set({ passportRequired: v })} />}
        </div>
      </Sec>

      {light && <TourSection p={p} set={set} currency={currency} />}

      <Sec title="Overview and highlights">
        <Textarea label="Overview" rows={3} value={p.overview ?? ''} onChange={(e) => set({ overview: e.target.value })} placeholder="What makes this trip special, in two or three sentences." />
        <div className="grid gap-3 sm:grid-cols-2">
          <Textarea label="Highlights (one per line)" rows={4} value={(p.highlights ?? []).join('\n')} onChange={(e) => set({ highlights: lines(e.target.value) })} />
          <Textarea label="Tags (one per line)" rows={4} value={(p.tags ?? []).join('\n')} onChange={(e) => set({ tags: lines(e.target.value) })} placeholder="Beach&#10;Family" />
        </div>
      </Sec>

      <Sec title="Day-by-day itinerary" hint="Each day: what happens, transport, meals, hotel or flight, and a photo.">
        <div className="space-y-2">
          {days.map((d, i) => {
            const open = openDay === i
            return (
              <div key={i} className="rounded-xl border border-line">
                <div className="flex items-center gap-2 px-3 py-2">
                  <span className="flex size-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand">{i + 1}</span>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-semibold" onClick={() => setOpenDay(open ? null : i)}>{d.title || `Day ${i + 1}`}</button>
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="text-muted disabled:opacity-30" aria-label="Move up"><ArrowUp className="size-4" /></button>
                  <button type="button" disabled={i === days.length - 1} onClick={() => move(i, 1)} className="text-muted disabled:opacity-30" aria-label="Move down"><ArrowDown className="size-4" /></button>
                  <button type="button" onClick={() => set({ itinerary: days.filter((_, j) => j !== i).map((x, k) => ({ ...x, day: k + 1 })) })} className="text-muted hover:text-red-600" aria-label="Remove day"><Trash2 className="size-4" /></button>
                  <ChevronDown className={cx('size-4 text-muted', open && 'rotate-180')} />
                </div>
                {open && (
                  <div className="space-y-3 border-t border-line p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input label="Day title" value={d.title} onChange={(e) => setDay(i, { title: e.target.value })} placeholder="Arrival and beach evening" />
                      <PlaceInput mode="point" label="Location" value={d.location ?? ''} onChange={(v) => setDay(i, { location: v })} placeholder="City or area" />
                    </div>
                    <Textarea label="What happens" rows={3} value={d.description ?? ''} onChange={(e) => setDay(i, { description: e.target.value })} />
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                      <Input label="Highlights / activities (comma separated)" value={(d.activities ?? []).join(', ')} onChange={(e) => setDay(i, { activities: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                      <div className="flex gap-3 pb-2">{(['breakfast', 'lunch', 'dinner'] as const).map((m) => <Tick key={m} label={m[0].toUpperCase() + m.slice(1)} value={!!d.meals?.[m]} onChange={(v) => setDay(i, { meals: { breakfast: false, lunch: false, dinner: false, ...d.meals, [m]: v } })} />)}</div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input label="Coach" list="pkg-coach" value={d.coach ?? ''} onChange={(e) => setDay(i, { coach: e.target.value })} placeholder="Private coach" hint="Pick or type. Empty = not shown." />
                      <Input label="Guide" list="pkg-guide" value={d.guide ?? ''} onChange={(e) => setDay(i, { guide: e.target.value })} placeholder="Local guide" hint="Pick or type. Empty = not shown." />
                    </div>
                    <DayItemsEditor day={d} onChange={(items) => setDay(i, { items })} />
                    <TransfersEditor day={d} onChange={(transfers) => setDay(i, { transfers })} />
                    {!light && (
                      <div className="grid gap-2 rounded-lg bg-paper p-2 sm:grid-cols-5">
                        <label className="flex items-center gap-2 text-xs font-semibold sm:col-span-5"><input type="checkbox" className="accent-brand" checked={!!d.hotel} onChange={(e) => setDay(i, { hotel: e.target.checked ? { name: '', stars: null, roomType: '', nights: 1, location: '' } : null })} /> Hotel from this day</label>
                        {d.hotel && <>
                          <input className="input sm:col-span-2" placeholder="Hotel name" value={d.hotel.name ?? ''} onChange={(e) => setDay(i, { hotel: { ...d.hotel!, name: e.target.value } })} />
                          <input className="input" type="number" min={1} max={7} placeholder="Stars" value={d.hotel.stars ?? ''} onChange={(e) => setDay(i, { hotel: { ...d.hotel!, stars: e.target.value === '' ? null : Number(e.target.value) } })} />
                          <input className="input" placeholder="Room type" value={d.hotel.roomType ?? ''} onChange={(e) => setDay(i, { hotel: { ...d.hotel!, roomType: e.target.value } })} />
                          <input className="input" type="number" min={1} placeholder="Nights" value={d.hotel.nights ?? ''} onChange={(e) => setDay(i, { hotel: { ...d.hotel!, nights: e.target.value === '' ? null : Number(e.target.value) } })} />
                        </>}
                        <label className="flex items-center gap-2 text-xs font-semibold sm:col-span-5"><input type="checkbox" className="accent-brand" checked={!!d.flight} onChange={(e) => setDay(i, { flight: e.target.checked ? { airline: '', flightNumber: '', from: '', to: '', depart: '', arrive: '' } : null })} /> Flight this day</label>
                        {d.flight && <>
                          <input className="input" placeholder="Airline" value={d.flight.airline ?? ''} onChange={(e) => setDay(i, { flight: { ...d.flight!, airline: e.target.value } })} />
                          <input className="input" placeholder="Flight no." value={d.flight.flightNumber ?? ''} onChange={(e) => setDay(i, { flight: { ...d.flight!, flightNumber: e.target.value } })} />
                          <input className="input" placeholder="From" value={d.flight.from ?? ''} onChange={(e) => setDay(i, { flight: { ...d.flight!, from: e.target.value } })} />
                          <input className="input" placeholder="To" value={d.flight.to ?? ''} onChange={(e) => setDay(i, { flight: { ...d.flight!, to: e.target.value } })} />
                          <input className="input" placeholder="Departs 10:30" value={d.flight.depart ?? ''} onChange={(e) => setDay(i, { flight: { ...d.flight!, depart: e.target.value } })} />
                        </>}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold"><Upload className="size-4" />{uploading === i ? 'Uploading…' : d.image ? 'Replace photo' : 'Day photo'}
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadImage(i, f); e.target.value = '' }} /></label>
                      {d.image && <><img src={d.image} alt="" className="h-10 w-16 rounded object-cover" /><button type="button" className="text-xs text-red-600" onClick={() => setDay(i, { image: null })}>Remove</button></>}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => { set({ itinerary: [...days, blankDay(days.length + 1)] }); setOpenDay(days.length) }}><Plus className="size-4" /> Add day</Button>
            <datalist id="pkg-coach">{['Private coach', 'Shared coach (SIC)', 'Private car', 'Mini bus', 'No coach (free day)'].map((x) => <option key={x} value={x} />)}</datalist>
            <datalist id="pkg-guide">{['Local guide', 'English-speaking guide', 'Tour manager', 'Driver-guide', 'Self-guided (no guide)'].map((x) => <option key={x} value={x} />)}</datalist>
            {!light && days.length === 0 && <Button type="button" size="sm" variant="ghost" onClick={fillDays}>Create {Math.max(1, p.days ?? (p.nights ?? 0) + 1)} empty days</Button>}
          </div>
        </div>
      </Sec>

      {!light && (
        <Sec title="Choices for buyers (optional)" hint="Hotel category, flights, transport and meal plan: the first choice in each group is included in the price above; the others add (or take off) the amount you enter. Buyers pick one per group; extra beds for families are the occupancy prices.">
          <ChoiceEditor value={Array.isArray(p.options) ? null : p.options} onChange={(o) => set({ options: o })} currency={currency} />
        </Sec>
      )}

      <Sec title="Optional add-ons" hint={`Your own (net) price per person in ${currency}. Buyers tick them and see a live total; your customer-type markup applies like the package.`}>
        <div className="space-y-2">
          {(p.addons ?? []).map((a, i) => (
            <div key={i} className="grid grid-cols-[1fr_1.4fr_110px_auto] gap-2">
              <input className="input" placeholder="Add-on" value={a.name} onChange={(e) => set({ addons: (p.addons ?? []).map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <input className="input" placeholder="Description" value={a.description ?? ''} onChange={(e) => set({ addons: (p.addons ?? []).map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })} />
              <input className="input" type="number" min={0} step="0.01" placeholder="Price" value={a.price ?? ''} onChange={(e) => set({ addons: (p.addons ?? []).map((x, j) => (j === i ? { ...x, price: Number(e.target.value) } : x)) })} />
              <button type="button" className="text-muted hover:text-red-600" onClick={() => set({ addons: (p.addons ?? []).filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => set({ addons: [...(p.addons ?? []), { id: '', name: '', description: '', price: 0 }] })}><Plus className="size-4" /> Add add-on</Button>
        </div>
      </Sec>

      <Sec title="FAQs, good to know and booking">
        <div className="space-y-2">
          {(p.faqs ?? []).map((f, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
              <input className="input" placeholder="Question" value={f.question} onChange={(e) => set({ faqs: (p.faqs ?? []).map((x, j) => (j === i ? { ...x, question: e.target.value } : x)) })} />
              <input className="input" placeholder="Answer" value={f.answer} onChange={(e) => set({ faqs: (p.faqs ?? []).map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)) })} />
              <button type="button" className="text-muted hover:text-red-600" onClick={() => set({ faqs: (p.faqs ?? []).filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => set({ faqs: [...(p.faqs ?? []), { question: '', answer: '' }] })}><Plus className="size-4" /> Add question</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Textarea label="Good to know (one per line)" rows={3} value={(p.goodToKnow ?? []).join('\n')} onChange={(e) => set({ goodToKnow: lines(e.target.value) })} placeholder="Hotel check-in 14:00" />
          <div className="space-y-3">
            <Input label="Book at least (days before travel)" type="number" min={0} value={p.bookingDeadlineDays ?? ''} onChange={(e) => set({ bookingDeadlineDays: e.target.value === '' ? null : Number(e.target.value) })} />
            <Tick label="Waitlist when sold out (buyers can still send a request)" value={p.waitlist} onChange={(v) => set({ waitlist: v })} />
          </div>
        </div>
        {!light && <FaresEditor p={p} set={set} currency={currency} currencies={currencies} onCurrency={onCurrency} />}
        {!light && <PaymentsEditor p={p} set={set} />}
      </Sec>
    </div>
  )
}

/** Holidays: prices per person by occupancy (twin is the listing price), GST / TCS. */
function FaresEditor({ p, set, currency, currencies, onCurrency }: { p: PackageInfo; set: (x: Partial<PackageInfo>) => void; currency?: string; currencies?: string[]; onCurrency?: (c: string) => void }) {
  const f = p.fares
  const setF = (x: Partial<NonNullable<PackageInfo['fares']>>) => set({ fares: { ...(f ?? { twin: null, gst: false, tcs: false }), ...x } })
  const num = (v: string) => (v === '' ? null : Math.max(0, Number(v) || 0))
  if (!f) return (
    <div className="rounded-lg border border-line p-3">
      <p className="label">Prices per person (occupancy)</p>
      <Button type="button" size="sm" variant="outline" onClick={() => set({ fares: { twin: null, singleSupplement: null, triple: null, childWithBed: null, childNoBed: null, infant: null, gst: true, tcs: p.packageType === 'International' } })}><Plus className="size-4" /> Add prices by occupancy</Button>
      <p className="mt-1 text-xs text-muted">Twin / double share, single supplement, triple share, child with or without bed and infant. Buyers then pick their travellers by room type.</p>
    </div>
  )
  const field = (label: string, key: 'twin' | 'singleSupplement' | 'triple' | 'childWithBed' | 'childNoBed' | 'infant', hint?: string) => (
    <Input label={label} type="number" min={0} value={f[key] ?? ''} onChange={(e) => setF({ [key]: num(e.target.value) })} required={key === 'twin'} hint={hint} />
  )
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex items-center justify-between"><p className="label">Prices per person (occupancy)</p><button type="button" className="text-xs text-muted hover:text-red-600" onClick={() => set({ fares: null })}>Remove</button></div>
      <div className="grid gap-3 sm:grid-cols-3">
        {onCurrency && currency && (
          <Select label="Currency" required value={currency} onChange={(e) => onCurrency(e.target.value)} hint="Same as the listing currency (Pricing).">
            {Array.from(new Set([...(currencies ?? []), currency])).map((c) => <option key={c}>{c}</option>)}
          </Select>
        )}
        {field('Twin / double share', 'twin', 'The listing price, per adult')}
        {field('Single supplement', 'singleSupplement', 'Added to twin for a single room')}
        {field('Triple share', 'triple', 'Per adult, 3 in a room')}
        {field('Child with bed', 'childWithBed')}
        {field('Child no bed', 'childNoBed')}
        {field('Infant', 'infant', 'Under 2 years')}
      </div>
      <div className="mt-3 flex flex-wrap gap-6">
        <Tick label="GST applies" value={f.gst} onChange={(v) => setF({ gst: v })} />
        <Tick label="TCS applies (international)" value={f.tcs} onChange={(v) => setF({ tcs: v })} />
      </div>
      <p className="mt-1 text-xs text-muted">Leave a type empty if you don't offer it. The listing currency applies; each buyer's price level is added on top.</p>
    </div>
  )
}

/** Holidays: payment milestones (on confirmation / N days before departure, must add up to 100%) and the cancellation schedule. */
function PaymentsEditor({ p, set }: { p: PackageInfo; set: (x: Partial<PackageInfo>) => void }) {
  const pays = p.payments ?? []
  const cancel = p.cancellation ?? []
  const total = pays.reduce((t, m) => t + (Number(m.percent) || 0), 0)
  const setPay = (i: number, x: Partial<(typeof pays)[number]>) => set({ payments: pays.map((m, k) => (k === i ? { ...m, ...x } : m)) })
  const setCancel = (i: number, x: Partial<(typeof cancel)[number]>) => set({ cancellation: cancel.map((c, k) => (k === i ? { ...c, ...x } : c)) })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="rounded-lg border border-line p-3">
        <p className="label">Payment milestones</p>
        {pays.length === 0 ? <Button type="button" size="sm" variant="outline" onClick={() => set({ payments: [{ label: 'Booking', percent: 30, daysBefore: null }, { label: 'Balance', percent: 70, daysBefore: 21 }] })}><Plus className="size-4" /> Add payment milestones</Button> : <>
          <div className="space-y-2">
            {pays.map((m, i) => (
              <div key={i} className="grid grid-cols-[1fr_84px_minmax(150px,1.4fr)_auto] items-center gap-2">
                <input className="input" value={m.label} onChange={(e) => setPay(i, { label: e.target.value })} aria-label="Milestone" placeholder="Booking" />
                <label className="relative"><input className="input pr-6" type="number" min={1} max={100} value={m.percent || ''} onChange={(e) => setPay(i, { percent: num(e.target.value) })} aria-label="Percent" /><span className="absolute top-2.5 right-2 text-xs text-muted">%</span></label>
                <select className="input" value={m.daysBefore == null ? 'confirm' : String(m.daysBefore)} onChange={(e) => setPay(i, { daysBefore: e.target.value === 'confirm' ? null : Number(e.target.value) })} aria-label="When">
                  <option value="confirm">On confirmation</option>
                  {[...new Set([60, 45, 30, 21, 15, 14, 7, 3, 0, ...(m.daysBefore != null ? [m.daysBefore] : [])])].sort((a, b) => b - a).map((d) => <option key={d} value={d}>{d === 0 ? 'Departure day' : `${d} days before`}</option>)}
                </select>
                <button type="button" className="p-1 text-muted hover:text-red-600" onClick={() => set({ payments: pays.filter((_, k) => k !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            {pays.length < 6 && <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => set({ payments: [...pays, { label: `Payment ${pays.length + 1}`, percent: Math.max(0, 100 - total), daysBefore: 30 }] })}><Plus className="size-3.5" /> Add milestone</button>}
            <span className={cx('font-semibold', total === 100 ? 'text-emerald-700' : 'text-red-700')}>Total {total}%{total !== 100 && ' (must be 100%)'}</span>
          </div>
        </>}
      </div>
      <div className="rounded-lg border border-line p-3">
        <p className="label">Cancellation schedule</p>
        {cancel.length === 0 ? <Button type="button" size="sm" variant="outline" onClick={() => set({ cancellation: [{ daysBefore: 30, refundPercent: 75 }, { daysBefore: 15, refundPercent: 50 }] })}><Plus className="size-4" /> Add cancellation schedule</Button> : <>
          <div className="space-y-2">
            {cancel.map((c, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 text-sm">
                <label className="flex items-center gap-1"><input className="input" type="number" min={0} max={365} value={c.daysBefore} onChange={(e) => setCancel(i, { daysBefore: num(e.target.value) })} aria-label="Days before departure" /><span className="shrink-0 text-xs text-muted">days before</span></label>
                <label className="flex items-center gap-1"><input className="input" type="number" min={0} max={100} value={c.refundPercent} onChange={(e) => setCancel(i, { refundPercent: num(e.target.value) })} aria-label="Refund %" /><span className="shrink-0 text-xs text-muted">% refund</span></label>
                <button type="button" className="p-1 text-muted hover:text-red-600" onClick={() => set({ cancellation: cancel.filter((_, k) => k !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            {cancel.length < 8 && <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => { const last = cancel[cancel.length - 1]; set({ cancellation: [...cancel, { daysBefore: Math.max(0, (last?.daysBefore ?? 15) - 8), refundPercent: Math.max(0, (last?.refundPercent ?? 50) - 25) }] }) }}><Plus className="size-3.5" /> Add step</button>}
            <span className="text-muted">Closer than {[...cancel].sort((a, b) => a.daysBefore - b.daysBefore)[0]?.daysBefore} days: no refund</span>
          </div>
        </>}
      </div>
    </div>
  )
}

const ITEM_TYPES = ['Entrance ticket', 'Excursion', 'Sightseeing tour', 'City tour', 'Activity', 'Show / event', 'Cruise / boat ride', 'Meal experience', 'Free time']
const ITEM_VEHICLES = ['Private', 'Shared (SIC)', 'Coach', 'Walking', 'Boat', 'Not needed']
const ITEM_GUIDES = ['Yes', 'No', 'Tour manager', 'Local guide', 'Audio guide']

/** Tours and services of one day (owner, 22 Nov 2026): type, vehicle, guide, optional tour, itinerary text (up to 10). */
function DayItemsEditor({ day, onChange }: { day: PackageDay; onChange: (x: PackageDayItem[]) => void }) {
  const list = day.items ?? []
  const set = (k: number, p: Partial<PackageDayItem>) => onChange(list.map((x, j) => (j === k ? { ...x, ...p } : x)))
  return (
    <div className="space-y-2 rounded-lg bg-paper p-2">
      <div className="flex items-center justify-between"><p className="text-xs font-semibold">Tours &amp; services this day</p>
        {list.length < 10 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand"
          onClick={() => onChange([...list, { type: 'Entrance ticket', vehicle: 'Private', guide: 'Yes', optional: false, details: '' }])}><Plus className="size-3.5" /> Add tour / service</button>}</div>
      {list.map((x, k) => (
        <div key={k} className="grid gap-2 rounded-lg border border-line bg-white p-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
          <input className="input" list="pkg-item-type" placeholder="Type *" value={x.type} onChange={(e) => set(k, { type: e.target.value })} aria-label="Type" />
          <input className="input" list="pkg-item-vehicle" placeholder="Vehicle" value={x.vehicle ?? ''} onChange={(e) => set(k, { vehicle: e.target.value })} aria-label="Vehicle" />
          <input className="input" list="pkg-item-guide" placeholder="Guide" value={x.guide ?? ''} onChange={(e) => set(k, { guide: e.target.value })} aria-label="Guide" />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={x.optional} onChange={(e) => set(k, { optional: e.target.checked })} /> Optional tour</label>
          <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => onChange(list.filter((_, j) => j !== k))} aria-label="Remove tour"><Trash2 className="size-4" /></button>
          <textarea className="input sm:col-span-5" rows={2} placeholder="Itinerary, e.g. Burj Khalifa 124th floor, entry 10:00, 1 hour" value={x.details ?? ''} onChange={(e) => set(k, { details: e.target.value })} aria-label="Itinerary" />
        </div>
      ))}
      <datalist id="pkg-item-type">{ITEM_TYPES.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="pkg-item-vehicle">{ITEM_VEHICLES.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="pkg-item-guide">{ITEM_GUIDES.map((v) => <option key={v} value={v} />)}</datalist>
    </div>
  )
}

/** The transfers of one day: kind, from → to, time, vehicle, private / shared, journey time, notes (up to 6). */
function TransfersEditor({ day, onChange }: { day: PackageDay; onChange: (t: PackageTransfer[]) => void }) {
  const list = day.transfers ?? []
  const places = usePlaces()
  const set = (k: number, p: Partial<PackageTransfer>) => onChange(list.map((t, j) => (j === k ? { ...t, ...p } : t)))
  const add = () => {
    const first = day.day === 1 && list.length === 0
    onChange([...list, { kind: first ? 'Arrival' : 'Sightseeing', from: first ? 'Airport' : 'Hotel', to: first ? 'Hotel' : '', time: '', vehicle: list[list.length - 1]?.vehicle ?? '', shared: false, minutes: null, km: null, notes: '' }])
  }
  return (
    <div className="space-y-2 rounded-lg bg-paper p-2">
      <div className="flex items-center justify-between"><p className="text-xs font-semibold">Transfers this day</p>
        {list.length < 6 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={add}><Plus className="size-3.5" /> Add transfer</button>}</div>
      {list.map((t, k) => (
        <div key={k} className="grid gap-2 rounded-lg border border-line bg-white p-2 sm:grid-cols-[130px_1fr_1fr_90px_auto]">
          <select className="input" value={t.kind} onChange={(e) => set(k, { kind: e.target.value })} aria-label="Kind">{TRANSFER_KINDS.map((x) => <option key={x}>{x}</option>)}</select>
          <PlaceInput mode="point" placeholder={t.kind === 'Arrival' ? 'From: airport / station' : 'From'} value={t.from ?? ''} onChange={(v) => set(k, { from: v })}
            onPick={(v, h) => set(k, { from: v, ...journeyOf(h.point, findPoint(places.data, t.to)) })} />
          <PlaceInput mode="point" placeholder={t.kind === 'Departure' ? 'To: airport / station' : 'To'} value={t.to ?? ''} onChange={(v) => set(k, { to: v })}
            onPick={(v, h) => set(k, { to: v, ...journeyOf(findPoint(places.data, t.from), h.point) })} />
          <input className="input" placeholder="Time" value={t.time ?? ''} onChange={(e) => set(k, { time: e.target.value })} aria-label="Time" />
          <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => onChange(list.filter((_, j) => j !== k))} aria-label="Remove transfer"><Trash2 className="size-4" /></button>
          <input className="input sm:col-span-2" placeholder="Vehicle, e.g. Sedan (Dzire / Etios), AC" value={t.vehicle ?? ''} onChange={(e) => set(k, { vehicle: e.target.value })} />
          <select className="input" value={t.shared ? 'shared' : 'private'} onChange={(e) => set(k, { shared: e.target.value === 'shared' })} aria-label="Private or shared"><option value="private">Private</option><option value="shared">Shared (coach / SIC)</option></select>
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <input className="input" type="number" min={0} placeholder="Minutes" value={t.minutes ?? ''} onChange={(e) => set(k, { minutes: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Journey minutes" />
            <input className="input" type="number" min={0} placeholder="Km" value={t.km ?? ''} onChange={(e) => set(k, { km: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Distance km" />
          </div>
          <input className="input sm:col-span-5" placeholder="Notes, e.g. Meet & greet at arrivals with a name board" value={t.notes ?? ''} onChange={(e) => set(k, { notes: e.target.value })} />
        </div>
      ))}
    </div>
  )
}

const TOUR_CATEGORIES = ['City & heritage tour', 'Day trip', 'Nature & food', 'Adventure', 'Theme park', 'Cruise / boat', 'Museum & attraction', 'Night tour', 'Walking tour']
const LANGS = ['English', 'Hindi', 'Tamil', 'Malayalam', 'Kannada', 'Telugu', 'Marathi', 'Konkani', 'Bengali', 'Arabic', 'French', 'German', 'Spanish', 'Russian', 'Chinese']

/** Sightseeing / activities: what makes the page attractive, plus bookable time slots and ticket types. */
function TourSection({ p, set, currency }: { p: PackageInfo; set: (x: Partial<PackageInfo>) => void; currency: string }) {
  const stops = p.stops ?? [], tickets = p.tickets ?? [], slots = p.slots ?? []
  const up = <T,>(list: T[], k: number, patch: Partial<T>) => list.map((x, j) => (j === k ? { ...x, ...patch } : x))
  const [busy, setBusy] = useState<number | null>(null)
  const photo = async (k: number, f: File) => { setBusy(k); try { const r = await api.upload(f); set({ stops: up(stops, k, { image: r.url }) }) } finally { setBusy(null) } }
  return (
    <Sec title="Tour details" hint="Shown as badges, quick facts and a route of stops. Time slots and ticket types make it bookable by time and age.">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className="label">Category</span><select className="input" value={p.tourCategory ?? ''} onChange={(e) => set({ tourCategory: e.target.value || null })}><option value="">Choose</option>{TOUR_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <Input label="Duration" value={p.durationText ?? ''} onChange={(e) => set({ durationText: e.target.value })} placeholder="4 hours / Full day" />
        <Input label="Free cancellation (hours before)" type="number" min={0} value={p.freeCancelHours ?? ''} onChange={(e) => set({ freeCancelHours: e.target.value === '' ? null : Number(e.target.value) })} />
      </div>
      <div><span className="label">Languages</span><div className="flex flex-wrap gap-1.5">{LANGS.map((l) => {
        const on = (p.languages ?? []).includes(l)
        return <button key={l} type="button" onClick={() => set({ languages: on ? (p.languages ?? []).filter((x) => x !== l) : [...(p.languages ?? []), l] })} className={cx('rounded-full border px-2.5 py-0.5 text-xs', on ? 'border-brand bg-brand-light font-semibold text-brand' : 'border-line')}>{l}</button>
      })}</div></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Meeting point" value={p.meetingPoint ?? ''} onChange={(e) => set({ meetingPoint: e.target.value })} placeholder="Gate 2, Panjim bus stand" />
        <Input label="Pickup area (if hotel pickup)" value={p.pickupArea ?? ''} onChange={(e) => set({ pickupArea: e.target.value })} placeholder="North Goa hotels" />
      </div>
      <div className="flex flex-wrap gap-4">
        <Tick label="Hotel pickup" value={!!p.pickup} onChange={(v) => set({ pickup: v })} />
        <Tick label="Skip the line" value={!!p.skipLine} onChange={(v) => set({ skipLine: v })} />
        <Tick label="Mobile ticket" value={!!p.mobileTicket} onChange={(v) => set({ mobileTicket: v })} />
        <Tick label="Wheelchair accessible" value={!!p.wheelchair} onChange={(v) => set({ wheelchair: v })} />
      </div>

      <div className="space-y-2 rounded-lg bg-paper p-3">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Ticket types</p><button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ tickets: [...tickets, { id: '', name: tickets.length ? 'Child' : 'Adult', ageRange: tickets.length ? '3-11' : '12+', price: 0 }] })}><Plus className="size-3.5" /> Add</button></div>
        {!tickets.length && <p className="text-xs text-muted">No ticket types: everyone pays the listing price. Add Adult / Child / Senior to price them separately.</p>}
        {tickets.map((t, k) => (
          <div key={k} className="grid grid-cols-[1fr_90px_120px_auto] gap-2">
            <input className="input" placeholder="Adult" value={t.name} onChange={(e) => set({ tickets: up(tickets, k, { name: e.target.value }) })} />
            <input className="input" placeholder="12+" value={t.ageRange ?? ''} onChange={(e) => set({ tickets: up(tickets, k, { ageRange: e.target.value }) })} aria-label="Age range" />
            <input className="input" type="number" min={0} placeholder={currency} value={t.price || ''} onChange={(e) => set({ tickets: up(tickets, k, { price: Number(e.target.value) }) })} aria-label="Net price" />
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ tickets: tickets.filter((_, j) => j !== k) })} aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
      </div>

      <div className="space-y-2 rounded-lg bg-paper p-3">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Time slots</p><button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ slots: [...slots, { id: '', time: slots.length ? '14:00' : '09:00', capacity: 20, label: '' }] })}><Plus className="size-3.5" /> Add</button></div>
        {!slots.length && <p className="text-xs text-muted">No time slots: buyers book the day. Add times (e.g. 09:00, 14:00) with places each; places are counted per date.</p>}
        {slots.map((t, k) => (
          <div key={k} className="grid grid-cols-[110px_100px_1fr_auto] gap-2">
            <input className="input" type="time" value={t.time} onChange={(e) => set({ slots: up(slots, k, { time: e.target.value }) })} aria-label="Time" />
            <input className="input" type="number" min={1} value={t.capacity} onChange={(e) => set({ slots: up(slots, k, { capacity: Number(e.target.value) || 1 }) })} aria-label="Places" />
            <input className="input" placeholder="Label (optional), e.g. Sunset" value={t.label ?? ''} onChange={(e) => set({ slots: up(slots, k, { label: e.target.value }) })} />
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ slots: slots.filter((_, j) => j !== k) })} aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
      </div>

      <div className="space-y-2 rounded-lg bg-paper p-3">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Stops on the route</p><button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ stops: [...stops, { name: '', duration: '', description: '', image: null, admission: true }] })}><Plus className="size-3.5" /> Add stop</button></div>
        {stops.map((t, k) => (
          <div key={k} className="grid gap-2 rounded-lg border border-line bg-white p-2 sm:grid-cols-[1fr_120px_auto_auto]">
            <input className="input" placeholder="Stop, e.g. Basilica of Bom Jesus" value={t.name} onChange={(e) => set({ stops: up(stops, k, { name: e.target.value }) })} />
            <input className="input" placeholder="45 min" value={t.duration ?? ''} onChange={(e) => set({ stops: up(stops, k, { duration: e.target.value }) })} aria-label="Time at the stop" />
            <Tick label="Admission included" value={t.admission} onChange={(v) => set({ stops: up(stops, k, { admission: v }) })} />
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ stops: stops.filter((_, j) => j !== k) })} aria-label="Remove stop"><Trash2 className="size-4" /></button>
            <input className="input sm:col-span-3" placeholder="What travellers see (optional)" value={t.description ?? ''} onChange={(e) => set({ stops: up(stops, k, { description: e.target.value }) })} />
            <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-brand">{t.image ? <img src={t.image} alt="" className="h-9 w-12 rounded object-cover" /> : <Upload className="size-4" />}{busy === k ? '…' : 'Photo'}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void photo(k, f); e.target.value = '' }} /></label>
          </div>
        ))}
      </div>
    </Sec>
  )
}
