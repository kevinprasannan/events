import { useMemo, useState, type ReactNode } from 'react'
import {
  Anchor, BedDouble, CalendarDays, Check, Clock, Copy, Info, Layers, Lightbulb, MapPin, Minus, Plus, Ruler, Ship, Sparkles, Trash2, Upload, Users, Utensils, Waves, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Input, Select, Textarea, cx } from './ui'
import { PlaceInput } from './PlaceInput'
import { TripMap, cruisePlan } from './TripMap'

// ---------------- Types (match Infrastructure/Cruises.cs) ----------------
export interface CruiseDay { day: number; port: string; country?: string | null; arrive?: string | null; depart?: string | null; atSea: boolean; description?: string | null; image?: string | null; tips?: string[] | null }
export interface CruiseCabin { id: string; name: string; kind: string; description?: string | null; sizeSqft?: number | null; decks?: string | null; maxGuests: number; image?: string | null; features?: string[] | null }
export interface CruiseFare { cabinId: string; perPerson: number | null; single?: number | null; third?: number | null; child?: number | null; cabins: number }
export interface CruiseSailing { id: string; date: string; fares: CruiseFare[]; closed?: boolean }
export interface CruiseCancelSlab { daysBefore: number; chargePercent: number }
interface CruiseBase {
  line?: string | null; ship: string; nights: number; region?: string | null; embarkPort?: string | null
  days: CruiseDay[]; cabins: CruiseCabin[]
  portCharges: number; gratuities: number; shipImage?: string | null; routeMap?: string | null
  shipYear?: number | null; shipRefit?: number | null; tonnage?: number | null; decks?: number | null; guestCapacity?: number | null; crew?: number | null
  highlights?: string[] | null; dining?: string[] | null; activities?: string[] | null; included?: string[] | null; notIncluded?: string[] | null
  depositPercent?: number | null; finalPaymentDays?: number | null; cancellation?: CruiseCancelSlab[] | null
  passportRequired: boolean; visaNote?: string | null; childMaxAge: number; dressCode?: string | null
}
export interface CruiseInfo extends CruiseBase { sailings: CruiseSailing[] }
export interface CruiseSailingView { id: string; date: string; fares: CruiseFare[]; from: number | null }
export interface CruiseView extends CruiseBase { sailings: CruiseSailingView[]; from: number | null }
export interface CruiseRoom { cabinId: string; adults: number; children: number }
export interface CruisePick { sailingId: string | null; rooms: CruiseRoom[] }
export interface CruiseLeft { sailingId: string; date: string; left: Record<string, number> }

export const CABIN_KINDS = ['Interior', 'Ocean View', 'Balcony', 'Suite']
const KIND_TONE: Record<string, string> = { Interior: 'bg-slate-100 text-slate-700', 'Ocean View': 'bg-sky-50 text-sky-700', Balcony: 'bg-emerald-50 text-emerald-700', Suite: 'bg-amber-50 text-amber-800' }

/** Same rule as the server: guests 1-2 at the per-person fare (adults first), alone = Single (or 2 ×), 3rd / 4th = 3rd-adult or child fare. */
export function cabinFare(f: CruiseFare, adults: number, children: number) {
  const pp = f.perPerson ?? 0
  if (adults + children === 1) return f.single ?? pp * 2
  let t = 0
  const g = [...Array(adults).fill(false), ...Array(children).fill(true)] as boolean[]
  g.forEach((child, k) => { t += k < 2 ? pp : child ? f.child ?? f.third ?? pp : f.third ?? pp })
  return t
}
export const cruiseGuests = (p: CruisePick) => p.rooms.reduce((n, r) => n + r.adults + r.children, 0)
const charges = (c: CruiseBase) => (c.portCharges || 0) + (c.gratuities || 0)
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })

// ---------------- Route strip ----------------
export function CruiseRoute({ days, compact }: { days: CruiseDay[]; compact?: boolean }) {
  return (
    <ol className={cx('flex items-start overflow-x-auto pb-1', compact ? 'gap-0' : 'gap-0')}>
      {days.map((d, k) => (
        <li key={k} className="flex min-w-0 shrink-0 items-start">
          <div className={cx('flex flex-col items-center text-center', compact ? 'w-16' : 'w-24')}>
            <span className={cx('flex items-center justify-center rounded-full', compact ? 'size-6' : 'size-9', d.atSea ? 'bg-sky-100 text-sky-700' : 'bg-brand text-on-brand')}>
              {d.atSea ? <Waves className={compact ? 'size-3' : 'size-4'} /> : <Anchor className={compact ? 'size-3' : 'size-4'} />}
            </span>
            <span className={cx('mt-1 leading-tight font-semibold', compact ? 'text-[10px]' : 'text-xs')}>{d.atSea ? 'At sea' : d.port}</span>
            {!compact && <span className="text-[10px] text-muted">Day {d.day}</span>}
          </div>
          {k < days.length - 1 && <span className={cx('mt-3 h-0.5 shrink-0 bg-line', compact ? 'w-3 -mx-1 mt-3' : 'w-6 -mx-2 mt-4')} />}
        </li>
      ))}
    </ol>
  )
}

function Section({ icon: Icon, title, children }: { icon: typeof Ship; title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 flex items-center gap-2 text-base font-bold"><Icon className="size-5 text-brand" /> {title}</h3>
      {children}
    </section>
  )
}

// ---------------- Cruise page (buyers) ----------------
export function CruisePage({ c, currency, onPick }: { c: CruiseView; currency: string; onPick?: (sailingId: string) => void }) {
  const ports = c.days.filter((d) => !d.atSea)
  const seaDays = c.days.filter((d) => d.atSea).length
  const plan = useMemo(() => cruisePlan(c.days), [c.days])
  const extra = charges(c)
  // Cheapest per-person fare of each cabin type on each sailing.
  const kinds = CABIN_KINDS.filter((k) => c.cabins.some((x) => x.kind === k))
  const kindFrom = (s: CruiseSailingView, kind: string) => {
    const v = s.fares.filter((f) => f.cabins > 0 && c.cabins.find((x) => x.id === f.cabinId)?.kind === kind).map((f) => f.perPerson).filter((x): x is number => x != null)
    return v.length ? Math.min(...v) : null
  }
  const cabinFrom = (id: string) => {
    const v = c.sailings.flatMap((s) => s.fares.filter((f) => f.cabinId === id && f.cabins > 0).map((f) => f.perPerson)).filter((x): x is number => x != null)
    return v.length ? Math.min(...v) : null
  }
  const facts: [typeof Ship, string, string][] = [
    [Clock, 'Duration', `${c.nights} nights`],
    [Ship, 'Ship', c.ship],
    [MapPin, 'Departs from', c.embarkPort ?? ports[0]?.port ?? ''],
    [Anchor, 'Ports of call', `${new Set(ports.map((p) => p.port)).size} ports${seaDays ? ` · ${seaDays} sea day${seaDays > 1 ? 's' : ''}` : ''}`],
  ]
  return (
    <div className="space-y-8">
      {/* Hero facts */}
      <div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {c.line && <span className="font-semibold text-ink">{c.line}</span>}
          {c.region && <Badge tone="blue">{c.region}</Badge>}
          {c.from != null && <span className="ml-auto text-right"><span className="text-xs">from</span> <b className="text-lg text-brand">{money(c.from, currency)}</b> <span className="text-xs">per person</span></span>}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {facts.map(([Icon, l, v]) => (
            <div key={l} className="rounded-xl bg-paper p-3">
              <dt className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-muted uppercase"><Icon className="size-3.5" /> {l}</dt>
              <dd className="mt-0.5 text-sm font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 rounded-xl border border-line p-3"><CruiseRoute days={c.days} /></div>
        <TripMap plan={plan} title="Route map: port to port" className="mt-4" />
        {!!c.highlights?.length && (
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {c.highlights.map((h) => <li key={h} className="flex items-start gap-2 text-sm"><Sparkles className="mt-0.5 size-4 shrink-0 text-accent" /> {h}</li>)}
          </ul>
        )}
      </div>

      {/* Sail dates */}
      {c.sailings.length > 0 && (
        <Section icon={CalendarDays} title="Sail dates and fares">
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-paper text-left text-xs text-muted">
                <tr><th className="px-3 py-2">Sail date</th>{kinds.map((k) => <th key={k} className="px-3 py-2 text-right">{k}</th>)}{onPick && <th />}</tr>
              </thead>
              <tbody>
                {c.sailings.map((s) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="px-3 py-2 font-medium">{dayLabel(s.date)}</td>
                    {kinds.map((k) => { const v = kindFrom(s, k); return <td key={k} className="px-3 py-2 text-right tabular-nums">{v == null ? <span className="text-xs text-muted">{s.fares.some((f) => c.cabins.find((x) => x.id === f.cabinId)?.kind === k) ? 'Sold out' : '—'}</span> : money(v, currency)}</td> })}
                    {onPick && <td className="px-3 py-2 text-right"><button type="button" onClick={() => onPick(s.id)} className="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-deep">Book</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Fares are per person, 2 sharing a cabin. {extra > 0 && <>Port charges &amp; gratuities {money(extra, currency)} per guest are added at booking.</>} 3rd / 4th guests in the same cabin pay less.</p>
        </Section>
      )}

      {/* Itinerary */}
      <Section icon={MapPin} title="Day-by-day itinerary">
        <ol className="relative space-y-4 border-l-2 border-dashed border-line pl-6">
          {c.days.map((d, k) => (
            <li key={k} className="relative">
              <span className={cx('absolute top-1 -left-[35px] flex size-6 items-center justify-center rounded-full ring-4 ring-white', d.atSea ? 'bg-sky-100 text-sky-700' : 'bg-brand text-on-brand')}>
                {d.atSea ? <Waves className="size-3.5" /> : <Anchor className="size-3.5" />}
              </span>
              <div className={cx('overflow-hidden rounded-xl border', d.atSea ? 'border-sky-100 bg-sky-50/50' : 'border-line bg-white')}>
                <div className="flex flex-col sm:flex-row">
                  {d.image && <img src={d.image} alt="" className="h-36 w-full object-cover sm:h-auto sm:w-44" />}
                  <div className="min-w-0 flex-1 p-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-xs font-bold text-accent uppercase">Day {d.day}</span>
                      <span className="font-semibold">{d.atSea ? 'Day at sea' : d.port}</span>
                      {d.country && <span className="text-xs text-muted">{d.country}</span>}
                      {!d.atSea && (d.arrive || d.depart) && (
                        <span className="ml-auto flex gap-3 text-xs tabular-nums">
                          {d.arrive && <span><span className="text-muted">Arrive</span> <b>{d.arrive}</b></span>}
                          {d.depart && <span><span className="text-muted">Depart</span> <b>{d.depart}</b></span>}
                        </span>
                      )}
                    </div>
                    {d.description && <p className="mt-1 text-sm text-ink/80">{d.description}</p>}
                    {!!d.tips?.length && (
                      <ul className="mt-2 space-y-1">{d.tips.map((t) => <li key={t} className="flex items-start gap-1.5 text-xs text-muted"><Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-600" /> {t}</li>)}</ul>
                    )}
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      {/* Staterooms */}
      <Section icon={BedDouble} title="Staterooms">
        <div className="grid gap-4 sm:grid-cols-2">
          {c.cabins.map((x) => {
            const from = cabinFrom(x.id)
            return (
              <div key={x.id} className="overflow-hidden rounded-xl border border-line bg-white">
                {x.image ? <img src={x.image} alt="" className="h-36 w-full object-cover" /> : <div className="flex h-24 items-center justify-center bg-paper"><BedDouble className="size-8 text-muted" /></div>}
                <div className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold">{x.name}</p><span className={cx('mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold', KIND_TONE[x.kind])}>{x.kind}</span></div>
                    {from != null && <p className="text-right text-xs text-muted">from<br /><b className="text-base text-brand">{money(from, currency)}</b><br />per person</p>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    <span className="flex items-center gap-1"><Users className="size-3.5" /> Up to {x.maxGuests}</span>
                    {x.sizeSqft && <span className="flex items-center gap-1"><Ruler className="size-3.5" /> {x.sizeSqft} sq ft</span>}
                    {x.decks && <span className="flex items-center gap-1"><Layers className="size-3.5" /> {x.decks}</span>}
                  </div>
                  {x.description && <p className="mt-2 text-sm text-ink/80">{x.description}</p>}
                  {!!x.features?.length && <div className="mt-2 flex flex-wrap gap-1">{x.features.map((f) => <span key={f} className="rounded bg-paper px-1.5 py-0.5 text-[11px]">{f}</span>)}</div>}
                </div>
              </div>
            )
          })}
        </div>
      </Section>

      {/* The ship */}
      <Section icon={Ship} title={`The ship: ${c.ship}`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-3">
            {c.shipImage && <img src={c.shipImage} alt="" className="h-44 w-full rounded-xl object-cover" />}
            <dl className="grid grid-cols-3 gap-2 text-center">
              {([['Entered service', c.shipYear], ['Refurbished', c.shipRefit], ['Tonnage', c.tonnage?.toLocaleString('en-IN')], ['Decks', c.decks], ['Guests', c.guestCapacity?.toLocaleString('en-IN')], ['Crew', c.crew?.toLocaleString('en-IN')]] as const)
                .filter(([, v]) => v != null && v !== '').map(([l, v]) => (
                  <div key={l} className="rounded-lg bg-paper p-2"><dt className="text-[10px] text-muted uppercase">{l}</dt><dd className="text-sm font-bold">{v}</dd></div>
                ))}
            </dl>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            {!!c.dining?.length && <div><p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Utensils className="size-4 text-accent" /> Dining</p><ul className="space-y-0.5 text-sm text-ink/80">{c.dining.map((x) => <li key={x}>• {x}</li>)}</ul></div>}
            {!!c.activities?.length && <div><p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-accent" /> On board</p><ul className="space-y-0.5 text-sm text-ink/80">{c.activities.map((x) => <li key={x}>• {x}</li>)}</ul></div>}
          </div>
        </div>
      </Section>

      {/* Included */}
      {(!!c.included?.length || !!c.notIncluded?.length) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {!!c.included?.length && <div className="rounded-xl bg-emerald-50/60 p-4"><p className="mb-2 font-semibold text-emerald-800">Included</p><ul className="space-y-1 text-sm">{c.included.map((x) => <li key={x} className="flex items-start gap-1.5"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {x}</li>)}</ul></div>}
          {!!c.notIncluded?.length && <div className="rounded-xl bg-red-50/50 p-4"><p className="mb-2 font-semibold text-red-800">Not included</p><ul className="space-y-1 text-sm">{c.notIncluded.map((x) => <li key={x} className="flex items-start gap-1.5"><X className="mt-0.5 size-4 shrink-0 text-red-500" /> {x}</li>)}</ul></div>}
        </div>
      )}

      {/* Payment, cancellation, documents */}
      <Section icon={Info} title="Good to know">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 text-sm">
            {c.portCharges > 0 && <p className="flex justify-between gap-2"><span className="text-muted">Port charges &amp; taxes</span><b>{money(c.portCharges, currency)} per guest</b></p>}
            {c.gratuities > 0 && <p className="flex justify-between gap-2"><span className="text-muted">Gratuities</span><b>{money(c.gratuities, currency)} per guest</b></p>}
            {c.depositPercent != null && <p className="flex justify-between gap-2"><span className="text-muted">Deposit to confirm</span><b>{c.depositPercent}% of the fare</b></p>}
            {c.finalPaymentDays != null && <p className="flex justify-between gap-2"><span className="text-muted">Balance due</span><b>{c.finalPaymentDays} days before sailing</b></p>}
            <p className="flex justify-between gap-2"><span className="text-muted">Child fare</span><b>up to {c.childMaxAge} years</b></p>
            {c.dressCode && <p className="flex justify-between gap-2"><span className="text-muted">Dress code</span><b className="text-right">{c.dressCode}</b></p>}
            <p className="pt-1 text-xs text-muted">{c.passportRequired ? 'Passport valid 6 months beyond the sailing needed for every guest. ' : ''}{c.visaNote}</p>
          </div>
          {!!c.cancellation?.length && (
            <div>
              <p className="mb-1 text-sm font-semibold">Cancellation charges</p>
              <table className="w-full text-sm"><tbody>
                {c.cancellation.map((s, k) => {
                  const prev = c.cancellation![k - 1]
                  return <tr key={k} className="border-t border-line"><td className="py-1 text-muted">{prev ? `${prev.daysBefore - 1}–${s.daysBefore} days` : `${s.daysBefore}+ days`} before</td><td className="py-1 text-right font-semibold">{s.chargePercent === 0 ? 'Free' : `${s.chargePercent}%`}</td></tr>
                })}
              </tbody></table>
            </div>
          )}
        </div>
      </Section>
    </div>
  )
}

// ---------------- Booking: sail date + cabins ----------------
function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-16 text-xs text-muted">{label}</span>
      <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="rounded-md border border-line p-1 disabled:opacity-30"><Minus className="size-3.5" /></button>
      <span className="w-5 text-center text-sm font-semibold tabular-nums">{value}</span>
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className="rounded-md border border-line p-1 disabled:opacity-30"><Plus className="size-3.5" /></button>
    </div>
  )
}

export function CruiseBooker({ c, currency, left, value, onChange }: { c: CruiseView; currency: string; left?: CruiseLeft[]; value: CruisePick; onChange: (p: CruisePick) => void }) {
  const sailing = c.sailings.find((s) => s.id === value.sailingId) ?? null
  const leftOn = (sid: string) => left?.find((l) => l.sailingId === sid)?.left ?? {}
  const free = (sid: string, cabinId: string) => { const s = c.sailings.find((x) => x.id === sid); return leftOn(sid)[cabinId] ?? s?.fares.find((f) => f.cabinId === cabinId)?.cabins ?? 0 }
  const used = (cabinId: string, except: number) => value.rooms.filter((r, k) => k !== except && r.cabinId === cabinId).length
  const firstFree = (sid: string) => { const s = c.sailings.find((x) => x.id === sid); return [...(s?.fares ?? [])].sort((a, b) => (a.perPerson ?? 0) - (b.perPerson ?? 0)).find((f) => free(sid, f.cabinId) > 0)?.cabinId ?? '' }
  const pickDate = (sid: string) => {
    const rooms = value.rooms.length ? value.rooms.map((r) => (free(sid, r.cabinId) > 0 ? r : { ...r, cabinId: firstFree(sid) })) : [{ cabinId: firstFree(sid), adults: 2, children: 0 }]
    onChange({ sailingId: sid, rooms })
  }
  const setRoom = (k: number, patch: Partial<CruiseRoom>) => onChange({ ...value, rooms: value.rooms.map((r, j) => (j === k ? { ...r, ...patch } : r)) })
  const extra = charges(c)
  return (
    <div className="space-y-4">
      <div>
        <p className="label">Sail date</p>
        <div className="flex flex-wrap gap-2">
          {c.sailings.map((s) => {
            const n = Object.values(leftOn(s.id)).reduce((a, b) => a + b, 0)
            const soldOut = left && n === 0
            return (
              <button type="button" key={s.id} disabled={!!soldOut} onClick={() => pickDate(s.id)}
                className={cx('rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:opacity-40', value.sailingId === s.id ? 'border-brand bg-brand-light' : 'border-line hover:border-brand/50')}>
                <span className="block font-semibold">{new Date(s.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</span>
                <span className="block text-xs text-muted">{soldOut ? 'Sold out' : s.from != null ? `from ${money(s.from, currency)} pp` : `${n} cabins`}</span>
              </button>
            )
          })}
        </div>
      </div>
      {sailing && (
        <div>
          <p className="label">Cabins and guests</p>
          <div className="space-y-2">
            {value.rooms.map((r, k) => {
              const cabin = c.cabins.find((x) => x.id === r.cabinId)
              const fare = sailing.fares.find((f) => f.cabinId === r.cabinId)
              const est = fare ? cabinFare(fare, r.adults, r.children) + extra * (r.adults + r.children) : null
              return (
                <div key={k} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-muted">Cabin {k + 1}</span>
                    <Select aria-label={`Cabin ${k + 1} category`} className="min-w-0 flex-1" value={r.cabinId} onChange={(e) => {
                      const nc = c.cabins.find((x) => x.id === e.target.value)
                      setRoom(k, { cabinId: e.target.value, adults: Math.min(r.adults, nc?.maxGuests ?? 4), children: Math.min(r.children, Math.max(0, (nc?.maxGuests ?? 4) - Math.min(r.adults, nc?.maxGuests ?? 4))) })
                    }}>
                      {sailing.fares.map((f) => {
                        const x = c.cabins.find((y) => y.id === f.cabinId)
                        const n = free(sailing.id, f.cabinId) - used(f.cabinId, k)
                        return <option key={f.cabinId} value={f.cabinId} disabled={n <= 0 && f.cabinId !== r.cabinId}>{x?.name ?? f.cabinId}{f.perPerson != null ? ` · ${money(f.perPerson, currency)} pp` : ''} · {n <= 0 ? 'sold out' : `${n} left`}</option>
                      })}
                    </Select>
                    {value.rooms.length > 1 && <button type="button" aria-label={`Remove cabin ${k + 1}`} onClick={() => onChange({ ...value, rooms: value.rooms.filter((_, j) => j !== k) })} className="rounded p-1.5 text-muted hover:text-red-600"><Trash2 className="size-4" /></button>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
                    <Stepper label="Adults" value={r.adults} min={1} max={(cabin?.maxGuests ?? 4) - r.children} onChange={(n) => setRoom(k, { adults: n })} />
                    <Stepper label={`Children (≤${c.childMaxAge})`} value={r.children} min={0} max={(cabin?.maxGuests ?? 4) - r.adults} onChange={(n) => setRoom(k, { children: n })} />
                    {est != null && fare?.perPerson != null && <span className="ml-auto text-right text-xs text-muted">about <b className="text-sm text-ink">{money(est, currency)}</b><br />{r.adults + r.children === 1 ? 'single occupancy' : r.adults + r.children > 2 ? 'incl. 3rd / 4th guest fares' : '2 sharing'}{extra > 0 ? ', with charges' : ''}</span>}
                  </div>
                </div>
              )
            })}
          </div>
          {value.rooms.length < 10 && (
            <button type="button" className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => onChange({ ...value, rooms: [...value.rooms, { cabinId: firstFree(sailing.id) || value.rooms[0]?.cabinId || '', adults: 2, children: 0 }] })}>
              <Plus className="size-3.5" /> Add another cabin
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------- Seller editor ----------------
const isoIn = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10) }
export function newCruise(): CruiseInfo {
  const cabins: CruiseCabin[] = [
    { id: 'I1', name: 'Interior', kind: 'Interior', maxGuests: 4, sizeSqft: null, decks: '', description: '', image: null, features: [] },
    { id: 'O1', name: 'Ocean View', kind: 'Ocean View', maxGuests: 4, sizeSqft: null, decks: '', description: '', image: null, features: [] },
    { id: 'B1', name: 'Balcony', kind: 'Balcony', maxGuests: 4, sizeSqft: null, decks: '', description: '', image: null, features: [] },
    { id: 'S1', name: 'Suite', kind: 'Suite', maxGuests: 4, sizeSqft: null, decks: '', description: '', image: null, features: [] },
  ]
  return {
    line: '', ship: '', nights: 4, region: '', embarkPort: '',
    days: [
      { day: 1, port: '', country: '', arrive: null, depart: '17:00', atSea: false, description: '', tips: [] },
      { day: 2, port: '', country: '', arrive: '08:00', depart: '18:00', atSea: false, description: '', tips: [] },
      { day: 3, port: 'At sea', atSea: true, description: '', tips: [] },
      { day: 4, port: '', country: '', arrive: '08:00', depart: '18:00', atSea: false, description: '', tips: [] },
      { day: 5, port: '', country: '', arrive: '07:00', depart: null, atSea: false, description: '', tips: [] },
    ],
    cabins,
    sailings: [{ id: '', date: isoIn(30), fares: cabins.map((x) => ({ cabinId: x.id, perPerson: null, single: null, third: null, child: null, cabins: 0 })) }],
    portCharges: 0, gratuities: 0, passportRequired: true, childMaxAge: 11,
    highlights: [], dining: [], activities: [], included: [], notIncluded: [], cancellation: [{ daysBefore: 90, chargePercent: 0 }, { daysBefore: 45, chargePercent: 50 }, { daysBefore: 0, chargePercent: 100 }],
  }
}

const lines = (l?: string[] | null) => (l ?? []).join('\n')
const toLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const num = (s: string) => (s === '' ? null : Number(s))

function PhotoButton({ value, onChange, label }: { value?: string | null; onChange: (url: string | null) => void; label: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <span className="inline-flex items-center gap-2">
      {value && <img src={value} alt="" className="size-10 rounded object-cover" />}
      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><Upload className="size-3.5" />{busy ? 'Uploading…' : value ? 'Replace' : label}
        <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); try { onChange((await api.upload(f)).url) } finally { setBusy(false) } }} />
      </label>
      {value && <button type="button" className="text-xs text-muted hover:text-red-600" onClick={() => onChange(null)}>Remove</button>}
    </span>
  )
}

function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line p-4">
      <p className="font-semibold">{title}</p>
      {hint && <p className="mb-3 text-xs text-muted">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </div>
  )
}

export function CruiseEditor({ value: c, onChange, currency }: { value: CruiseInfo; onChange: (c: CruiseInfo) => void; currency: string }) {
  const set = (patch: Partial<CruiseInfo>) => onChange({ ...c, ...patch })
  const setDay = (k: number, patch: Partial<CruiseDay>) => set({ days: c.days.map((d, j) => (j === k ? { ...d, ...patch } : d)) })
  const setCabin = (k: number, patch: Partial<CruiseCabin>) => set({ cabins: c.cabins.map((d, j) => (j === k ? { ...d, ...patch } : d)) })
  const setSailing = (k: number, patch: Partial<CruiseSailing>) => set({ sailings: c.sailings.map((d, j) => (j === k ? { ...d, ...patch } : d)) })
  const setFare = (k: number, cabinId: string, patch: Partial<CruiseFare>) => {
    const s = c.sailings[k]
    const has = s.fares.some((f) => f.cabinId === cabinId)
    const fares = has ? s.fares.map((f) => (f.cabinId === cabinId ? { ...f, ...patch } : f)) : [...s.fares, { cabinId, perPerson: null, cabins: 0, ...patch }]
    setSailing(k, { fares })
  }
  const renumber = (days: CruiseDay[]) => days.map((d, k) => ({ ...d, day: k + 1 }))
  const nextCabinId = () => { let n = c.cabins.length + 1; while (c.cabins.some((x) => x.id === `C${n}`)) n++; return `C${n}` }
  return (
    <div className="space-y-4">
      <Block title="Ship and voyage">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Cruise line" value={c.line ?? ''} onChange={(e) => set({ line: e.target.value })} placeholder="e.g. Azure Star Cruises" />
          <Input label="Ship" value={c.ship} onChange={(e) => set({ ship: e.target.value })} required placeholder="e.g. Azure Navigator" />
          <Input label="Nights" type="number" min={1} max={60} value={c.nights} onChange={(e) => set({ nights: Number(e.target.value) || 1 })} required />
          <Input label="Region" value={c.region ?? ''} onChange={(e) => set({ region: e.target.value })} placeholder="e.g. Southeast Asia" />
          <PlaceInput mode="city" label="Departs from (port)" value={c.embarkPort ?? ''} onChange={(v) => set({ embarkPort: v })} placeholder="e.g. Singapore" />
          <div><span className="label">Ship photo</span><PhotoButton value={c.shipImage} label="Ship photo" onChange={(u) => set({ shipImage: u })} /></div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
          {([['shipYear', 'Built'], ['shipRefit', 'Refurbished'], ['tonnage', 'Tonnage'], ['decks', 'Decks'], ['guestCapacity', 'Guests'], ['crew', 'Crew']] as const).map(([k, l]) => (
            <Input key={k} label={l} type="number" min={0} value={c[k] ?? ''} onChange={(e) => set({ [k]: num(e.target.value) } as Partial<CruiseInfo>)} />
          ))}
        </div>
      </Block>

      <Block title="Day-by-day itinerary" hint="Each day is a port call (arrive / depart times) or a day at sea. Tips: one per line.">
        <div className="space-y-3">
          {c.days.map((d, k) => (
            <div key={k} className={cx('rounded-lg border p-3', d.atSea ? 'border-sky-100 bg-sky-50/50' : 'border-line')}>
              <div className="flex flex-wrap items-end gap-2">
                <span className="mb-2 w-12 text-xs font-bold text-accent">Day {d.day}</span>
                {d.atSea ? <span className="mb-2 flex flex-1 items-center gap-1 text-sm font-semibold text-sky-700"><Waves className="size-4" /> Day at sea</span> : <>
                  <PlaceInput mode="city" className="min-w-0 flex-1" label="Port" value={d.port} onChange={(v) => setDay(k, { port: v })} onPick={(v, h) => setDay(k, { port: v, country: h.country ?? d.country })} required />
                  <PlaceInput mode="country" className="w-40" label="Country" value={d.country ?? ''} onChange={(v) => setDay(k, { country: v })} />
                  <Input className="w-24" label="Arrive" type="time" value={d.arrive ?? ''} onChange={(e) => setDay(k, { arrive: e.target.value || null })} />
                  <Input className="w-24" label="Depart" type="time" value={d.depart ?? ''} onChange={(e) => setDay(k, { depart: e.target.value || null })} />
                </>}
                <button type="button" aria-label={`Remove day ${d.day}`} disabled={c.days.length <= 2} onClick={() => set({ days: renumber(c.days.filter((_, j) => j !== k)) })} className="mb-1.5 rounded p-1.5 text-muted hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Textarea rows={2} placeholder="What to see and do" value={d.description ?? ''} onChange={(e) => setDay(k, { description: e.target.value })} />
                {!d.atSea && <Textarea rows={2} placeholder="Local tips, one per line" value={lines(d.tips)} onChange={(e) => setDay(k, { tips: e.target.value.split('\n') })} onBlur={(e) => setDay(k, { tips: toLines(e.target.value) })} />}
              </div>
              {!d.atSea && <div className="mt-2"><PhotoButton value={d.image} label="Port photo" onChange={(u) => setDay(k, { image: u })} /></div>}
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-3">
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ days: renumber([...c.days, { day: 0, port: '', country: '', arrive: '08:00', depart: '18:00', atSea: false, tips: [] }]) })}><Anchor className="size-3.5" /> Add port day</button>
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-sky-700" onClick={() => set({ days: renumber([...c.days, { day: 0, port: 'At sea', atSea: true, tips: [] }]) })}><Waves className="size-3.5" /> Add sea day</button>
        </div>
      </Block>

      <Block title="Cabin categories" hint="Interior, Ocean View, Balcony or Suite: size, decks, guests per cabin, photo and features (comma-separated).">
        <div className="space-y-3">
          {c.cabins.map((x, k) => (
            <div key={x.id} className="rounded-lg border border-line p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_140px_90px_110px_100px_auto]">
                <Input label="Name" value={x.name} onChange={(e) => setCabin(k, { name: e.target.value })} required />
                <Select label="Type" value={x.kind} onChange={(e) => setCabin(k, { kind: e.target.value })}>{CABIN_KINDS.map((t) => <option key={t}>{t}</option>)}</Select>
                <Input label="Guests" type="number" min={1} max={8} value={x.maxGuests} onChange={(e) => setCabin(k, { maxGuests: Number(e.target.value) || 1 })} />
                <Input label="Size (sq ft)" type="number" min={0} value={x.sizeSqft ?? ''} onChange={(e) => setCabin(k, { sizeSqft: num(e.target.value) })} />
                <Input label="Decks" value={x.decks ?? ''} onChange={(e) => setCabin(k, { decks: e.target.value })} placeholder="6-10" />
                <button type="button" aria-label={`Remove ${x.name}`} disabled={c.cabins.length <= 1} onClick={() => set({ cabins: c.cabins.filter((_, j) => j !== k), sailings: c.sailings.map((s) => ({ ...s, fares: s.fares.filter((f) => f.cabinId !== x.id) })) })} className="self-end rounded p-2 text-muted hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Input placeholder="Short description" value={x.description ?? ''} onChange={(e) => setCabin(k, { description: e.target.value })} />
                <Input placeholder="Features: Balcony, Sofa bed, Mini bar" value={(x.features ?? []).join(', ')} onChange={(e) => setCabin(k, { features: e.target.value.split(',').map((s) => s.trimStart()) })} onBlur={(e) => setCabin(k, { features: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
              </div>
              <div className="mt-2"><PhotoButton value={x.image} label="Cabin photo" onChange={(u) => setCabin(k, { image: u })} /></div>
            </div>
          ))}
        </div>
        <button type="button" className="mt-3 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ cabins: [...c.cabins, { id: nextCabinId(), name: '', kind: 'Balcony', maxGuests: 4, features: [] }] })}><Plus className="size-3.5" /> Add cabin category</button>
      </Block>

      <Block title={`Sail dates and fares (${currency}, your own price)`} hint="Per person, 2 sharing. Single = per person when alone (blank = 2 × per person); 3rd / 4th adult and child = guests 3 and 4 in the same cabin (blank = per-person price). Cabins = how many you sell on that date. Leave the per-person price blank if a category isn't sold.">
        <div className="space-y-3">
          {c.sailings.map((s, k) => (
            <div key={k} className={cx('rounded-lg border p-3', s.closed ? 'border-line bg-paper opacity-75' : 'border-line')}>
              <div className="flex flex-wrap items-end gap-3">
                <Input className="w-44" label="Sail date" type="date" value={s.date.slice(0, 10)} onChange={(e) => setSailing(k, { date: e.target.value })} required />
                <label className="mb-2 flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-brand" checked={!!s.closed} onChange={(e) => setSailing(k, { closed: e.target.checked })} /> Stop sales</label>
                <span className="mb-2 text-xs text-muted">{date(s.date)}</span>
                <button type="button" aria-label="Remove sail date" disabled={c.sailings.length <= 1} onClick={() => set({ sailings: c.sailings.filter((_, j) => j !== k) })} className="mb-1 ml-auto rounded p-1.5 text-muted hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-left text-[11px] text-muted"><tr><th className="py-1">Cabin</th><th>Per person</th><th>Single</th><th>3rd / 4th adult</th><th>Child</th><th>Cabins</th></tr></thead>
                  <tbody>
                    {c.cabins.map((x) => {
                      const f = s.fares.find((y) => y.cabinId === x.id)
                      const cell = (key: 'perPerson' | 'single' | 'third' | 'child') => <td className="pr-2 py-1"><input className="input py-1" type="number" min={0} step="0.01" aria-label={`${x.name} ${key}`} value={f?.[key] ?? ''} onChange={(e) => setFare(k, x.id, { [key]: num(e.target.value) })} /></td>
                      return (
                        <tr key={x.id}>
                          <td className="py-1 pr-2 font-medium whitespace-nowrap">{x.name || x.kind}</td>
                          {cell('perPerson')}{cell('single')}{cell('third')}{cell('child')}
                          <td className="py-1"><input className="input w-20 py-1" type="number" min={0} aria-label={`${x.name} cabins`} value={f?.cabins ?? 0} onChange={(e) => setFare(k, x.id, { cabins: Number(e.target.value) || 0 })} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="mt-3 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => {
          const last = c.sailings[c.sailings.length - 1]
          const d = new Date(last?.date ?? isoIn(30)); d.setDate(d.getDate() + 7)
          set({ sailings: [...c.sailings, { id: '', date: d.toISOString().slice(0, 10), fares: (last?.fares ?? []).map((f) => ({ ...f })) }] })
        }}><Copy className="size-3.5" /> Add sail date (copies the last one's fares, a week later)</button>
      </Block>

      <Block title="Charges, payment and rules">
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label={`Port charges / guest (${currency})`} type="number" min={0} step="0.01" value={c.portCharges} onChange={(e) => set({ portCharges: Number(e.target.value) || 0 })} hint="At cost, no markup" />
          <Input label={`Gratuities / guest (${currency})`} type="number" min={0} step="0.01" value={c.gratuities} onChange={(e) => set({ gratuities: Number(e.target.value) || 0 })} hint="0 if included" />
          <Input label="Deposit %" type="number" min={0} max={100} value={c.depositPercent ?? ''} onChange={(e) => set({ depositPercent: num(e.target.value) })} />
          <Input label="Balance due (days before)" type="number" min={0} value={c.finalPaymentDays ?? ''} onChange={(e) => set({ finalPaymentDays: num(e.target.value) })} />
          <Input label="Child fare up to age" type="number" min={1} max={17} value={c.childMaxAge} onChange={(e) => set({ childMaxAge: Number(e.target.value) || 11 })} />
          <Input label="Dress code" value={c.dressCode ?? ''} onChange={(e) => set({ dressCode: e.target.value })} />
          <Input className="sm:col-span-2" label="Visa note" value={c.visaNote ?? ''} onChange={(e) => set({ visaNote: e.target.value })} />
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={c.passportRequired} onChange={(e) => set({ passportRequired: e.target.checked })} /> Passport required for every guest</label>
        <div className="mt-3">
          <p className="label">Cancellation charges (from N days before sailing)</p>
          <div className="space-y-1.5">
            {(c.cancellation ?? []).map((s, k) => (
              <div key={k} className="flex items-center gap-2 text-sm">
                <input className="input w-20 py-1" type="number" min={0} aria-label="Days before" value={s.daysBefore} onChange={(e) => set({ cancellation: (c.cancellation ?? []).map((x, j) => (j === k ? { ...x, daysBefore: Number(e.target.value) || 0 } : x)) })} /> days before →
                <input className="input w-20 py-1" type="number" min={0} max={100} aria-label="Charge %" value={s.chargePercent} onChange={(e) => set({ cancellation: (c.cancellation ?? []).map((x, j) => (j === k ? { ...x, chargePercent: Number(e.target.value) || 0 } : x)) })} /> % charged
                <button type="button" aria-label="Remove rule" onClick={() => set({ cancellation: (c.cancellation ?? []).filter((_, j) => j !== k) })} className="rounded p-1 text-muted hover:text-red-600"><Trash2 className="size-3.5" /></button>
              </div>
            ))}
          </div>
          <button type="button" className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ cancellation: [...(c.cancellation ?? []), { daysBefore: 30, chargePercent: 50 }] })}><Plus className="size-3.5" /> Add rule</button>
        </div>
      </Block>

      <Block title="Highlights, ship and inclusions" hint="One item per line.">
        <div className="grid gap-3 sm:grid-cols-2">
          {([['highlights', 'Highlights'], ['dining', 'Dining'], ['activities', 'On board'], ['included', 'Included'], ['notIncluded', 'Not included']] as const).map(([k, l]) => (
            <Textarea key={k} label={l} rows={4} value={lines(c[k])} onChange={(e) => set({ [k]: e.target.value.split('\n') } as Partial<CruiseInfo>)} onBlur={(e) => set({ [k]: toLines(e.target.value) } as Partial<CruiseInfo>)} />
          ))}
        </div>
      </Block>
    </div>
  )
}
