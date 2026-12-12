import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock, GitCommitHorizontal, Layers, Plus, Trash2, Wand2 } from 'lucide-react'
import { api } from '../lib/api'
import { money, plural } from '../lib/format'
import { Button, Input, Notice, Select, cx } from './ui'
import { PlaceInput } from './PlaceInput'
import { FlightJourney, MAX_CONNECTIONS, cityOf, codeOf, fmtMin, parseLegs, stopsText, type FlightLeg } from './FlightJourney'

/** A fare bucket on a flight listing (owner, 22 Nov 2026): sold cheapest first; the PNR is private to the seller. */
export interface FareBucket { id: string; name: string; seats: number; price: number; pnr?: string | null; cost?: number | null; /** Seats held back (Seats button). */ blocked?: number }
export interface FlightTiming { arrivalDayOffset: number; minutes: number; duration: string; note: string }
interface FlightLookup { flightNumber: string; airline?: string | null; origin?: string | null; destination?: string | null; departureTime?: string | null; arrivalTime?: string | null; duration?: string | null; aircraft?: string | null; arrivalDayOffset?: string | null; source: string }
interface Airline { code: string; name: string; country: string }

/** The airline names for the Airline field (type-ahead). */
export function AirlineList() {
  const q = useQuery({ queryKey: ['airlines'], queryFn: () => api.get<Airline[]>('/flight-master/airlines'), staleTime: Infinity, gcTime: Infinity })
  return <datalist id="m4t-airlines">{(q.data ?? []).map((a) => <option key={a.code} value={a.name}>{a.code} · {a.country}</option>)}</datalist>
}

export const dayLabel = (o: number) => (o === 1 ? 'next day (+1)' : o === 2 ? '2 days later (+2)' : o === -1 ? 'the day before (-1)' : 'same day')

/**
 * Flight listing helper (owner, 22 Nov 2026): fill from the flight number (an earlier listing of the flight, or the airline from its
 * code), and the day change + duration worked out from both airports' time zones (GMT based). Only empty fields are filled.
 */
export function FlightHelper({ origin, destination, date, attrs, setAttr, connections }: {
  origin: string; destination: string; date: string; attrs: Record<string, string>
  setAttr: (k: string, v: string) => void; setPlace?: (origin?: string | null, destination?: string | null) => void
  /** With connections the journey's time and arrival day come from the Connections section, not from a direct flight. */
  connections?: boolean
}) {
  const dep = attrs.departureTime ?? '', arr = attrs.arrivalTime ?? ''
  const [key, setKey] = useState('')
  useEffect(() => { const t = setTimeout(() => setKey([origin, destination, date, dep, arr].join('|')), 400); return () => clearTimeout(t) }, [origin, destination, date, dep, arr])
  const [o, d, dt, de, ar] = key.split('|')
  const timing = useQuery({
    queryKey: ['flight-timing', key],
    queryFn: () => api.get<FlightTiming | null>(`/flight-master/timing?from=${encodeURIComponent(o)}&to=${encodeURIComponent(d)}&dep=${de}&arr=${ar}${dt ? `&date=${dt}` : ''}`),
    enabled: !!(o && d && de && ar), retry: false,
  })
  const t = timing.data
  // Fill the day change and duration on their own, and keep them following the airports and times until the seller types their own.
  const auto = useRef<{ day?: string; dur?: string }>({})
  useEffect(() => {
    if (!t || connections) return
    const day = t.arrivalDayOffset > 0 ? `+${t.arrivalDayOffset}` : String(t.arrivalDayOffset)
    if (!attrs.arrivalDayOffset || attrs.arrivalDayOffset === auto.current.day) { setAttr('arrivalDayOffset', day); auto.current.day = day }
    if (!attrs.duration || attrs.duration === auto.current.dur) { setAttr('duration', t.duration); auto.current.dur = t.duration }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-line bg-paper p-3 text-sm">
      <AirlineList />
      {connections ? (
        <p className="flex items-start gap-2 text-xs text-muted"><Clock className="mt-0.5 size-4 shrink-0 text-brand" />Connecting flight: the flight duration and arrival day are the whole journey's, worked out in Connections below.</p>
      ) : t ? (
        <p className="flex items-start gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-brand" />
          <span>Arrives <b>{dayLabel(t.arrivalDayOffset)}</b>, flight time <b>{t.duration}</b> <span className="text-xs text-muted">({t.note})</span>
            {(attrs.duration !== t.duration || (attrs.arrivalDayOffset ?? '') !== (t.arrivalDayOffset > 0 ? `+${t.arrivalDayOffset}` : String(t.arrivalDayOffset))) && (
              <button type="button" className="ml-2 text-xs font-semibold text-brand underline" onClick={() => { setAttr('duration', t.duration); setAttr('arrivalDayOffset', t.arrivalDayOffset > 0 ? `+${t.arrivalDayOffset}` : String(t.arrivalDayOffset)) }}>Use this</button>
            )}</span></p>
      ) : (o && d && de && ar && !timing.isFetching) ? (
        <p className="text-xs text-muted">Day change and flight time are worked out when both airports are picked from the list (with their code, e.g. Chennai (MAA)).</p>
      ) : null}
    </div>
  )
}

/**
 * "Fill from flight number", right next to the Flight No. box (owner, 25 Nov 2026: "next to flight no will be great"): from an earlier listing
 * of the same flight on Marketplace4Travel, or the airline from its code (6E = IndiGo). Only empty fields are filled.
 */
export function FlightNumberField({ label, value, onChange, required, placeholder, origin, destination, attrs, setAttr, setPlace }: {
  label: string; value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string
  origin: string; destination: string; attrs: Record<string, string>
  setAttr: (k: string, v: string) => void; setPlace: (origin?: string | null, destination?: string | null) => void
}) {
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const lookup = async () => {
    const no = attrs.flightNumber?.trim()
    if (!no) { setMsg('Type the flight number first, e.g. 6E 1461.'); return }
    setBusy(true); setMsg(null)
    try {
      const r = await api.get<FlightLookup | null>(`/flight-master/lookup?no=${encodeURIComponent(no)}&from=${encodeURIComponent(origin)}&to=${encodeURIComponent(destination)}`)
      if (!r) { setMsg('Not found: check the flight number, or fill the details by hand.'); return }
      setAttr('flightNumber', r.flightNumber)
      const fill: [string, string | null | undefined][] = [['airline', r.airline], ['departureTime', r.departureTime], ['arrivalTime', r.arrivalTime], ['duration', r.duration], ['aircraft', r.aircraft], ['arrivalDayOffset', r.arrivalDayOffset]]
      const filled = fill.filter(([k, v]) => v && !attrs[k]).map(([k, v]) => { setAttr(k, v!); return k })
      setPlace(!origin ? r.origin : null, !destination ? r.destination : null)
      setMsg(`${r.source}: ${filled.length || (!origin && r.origin) ? 'filled the empty fields' : 'nothing new to fill'}.`)
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div data-flight-no>
      <label className="label" htmlFor="m4t-flight-no">{label}{required && <span className="text-red-600"> *</span>}</label>
      <div className="flex gap-2">
        <input id="m4t-flight-no" className="input min-w-0 flex-1" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} required={required}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void lookup() } }} />
        <Button type="button" variant="outline" onClick={lookup} disabled={busy} title="Fill the airline, times and route from the flight number" className="shrink-0 whitespace-nowrap" data-flight-fill>
          <Wand2 className="size-4" /> {busy ? 'Looking…' : 'Fill'}
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted">{msg ?? 'Fill: from an earlier listing of this flight, or the airline from its code (6E = IndiGo). Only empty fields.'}</p>
    </div>
  )
}

// ---------------- Connections (owner, 26 Nov 2026: "build the connection section; need stops, at least 2 connections") ----------------

/** One change of planes as the seller types it: where (via), landing time there, the next flight and its take-off time. */
interface Conn { via: string; arrive: string; flightNumber: string; airline: string; depart: string; aircraft: string; /** '' = automatic (next day when the take-off time is earlier). */ dayOffset: string }
interface JourneyCheck { legs: FlightLeg[]; minutes: number; duration: string; arrivalDayOffset: number; stops: string; errors: string[]; notes: string[] }
const blankConn = (): Conn => ({ via: '', arrive: '', flightNumber: '', airline: '', depart: '', aircraft: '', dayOffset: '' })
const autoDay = (arrive: string, depart: string) => (arrive && depart && depart <= arrive ? 1 : 0)

function connsFrom(v: string | undefined): Conn[] {
  const legs = parseLegs(v)
  if (!legs) return []
  return legs.slice(0, -1).map((l, k) => {
    const n = legs[k + 1]
    const day = n.departDayOffset == null || n.departDayOffset === autoDay(l.arriveTime ?? '', n.departTime ?? '') ? '' : String(n.departDayOffset)
    return { via: l.to ?? '', arrive: l.arriveTime ?? '', flightNumber: n.flightNumber ?? '', airline: n.airline ?? '', depart: n.departTime ?? '', aircraft: n.aircraft ?? '', dayOffset: day }
  })
}

/** The keys a direction uses: outbound (listing fields) or the return of a round trip. */
const KEYS = {
  out: { legs: 'legs', stops: 'stops', flightNo: 'flightNumber', dep: 'departureTime', arr: 'arrivalTime', duration: 'duration', day: 'arrivalDayOffset' },
  back: { legs: 'returnLegs', stops: 'returnStops', flightNo: 'returnFlightNumber', dep: 'returnDepartureTime', arr: 'returnArrivalTime', duration: 'returnDuration', day: 'returnArrivalDayOffset' },
}

/**
 * The Connections section of a flight listing: Non-stop, or up to 3 connections (4 flights). Flight 1 is the listing's own flight number, From
 * and departure time; the last flight lands at To at the listing's arrival time. Layovers, the whole journey's time, the arrival day and the stops
 * are worked out from each airport's time zone (server check while typing, and again on save).
 */
export function ConnectionsEditor({ dir, origin, destination, date, attrs, setAttr }: {
  dir: 'out' | 'back'; origin: string; destination: string; date: string; attrs: Record<string, string>; setAttr: (k: string, v: string) => void
}) {
  const K = KEYS[dir]
  const [conns, setConns] = useState<Conn[]>(() => connsFrom(attrs[K.legs]))
  const [msg, setMsg] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)
  const mainNo = attrs[K.flightNo] ?? '', mainDep = attrs[K.dep] ?? '', mainArr = attrs[K.arr] ?? ''
  const from = dir === 'out' ? origin : destination, to = dir === 'out' ? destination : origin

  const legsOf = (cs: Conn[]): FlightLeg[] => cs.length === 0 ? [] : [
    { flightNumber: mainNo, airline: attrs.airline || null, from, to: cs[0].via, departTime: mainDep, arriveTime: cs[0].arrive, aircraft: attrs.aircraft || null },
    ...cs.map((c, k) => ({
      flightNumber: c.flightNumber, airline: c.airline || null, aircraft: c.aircraft || null, from: c.via, to: cs[k + 1]?.via ?? to,
      departTime: c.depart, arriveTime: cs[k + 1]?.arrive ?? mainArr, departDayOffset: c.dayOffset === '' ? null : Number(c.dayOffset),
    })),
  ]
  const write = (cs: Conn[]) => {
    setConns(cs)
    setAttr(K.legs, cs.length ? JSON.stringify(legsOf(cs)) : '')
    setAttr(K.stops, stopsText(cs.length))
  }
  // Keep the stored legs following the listing's own fields (flight 1 and the arrival at To).
  const legsText = conns.length ? JSON.stringify(legsOf(conns)) : ''
  useEffect(() => { if (conns.length && attrs[K.legs] !== legsText) setAttr(K.legs, legsText) }, [legsText]) // eslint-disable-line react-hooks/exhaustive-deps

  const [key, setKey] = useState('')
  useEffect(() => { const t = setTimeout(() => setKey(legsText ? JSON.stringify([from, to, date, legsText]) : ''), 400); return () => clearTimeout(t) }, [from, to, date, legsText])
  const check = useQuery({
    queryKey: ['flight-journey', key], enabled: !!key, retry: false,
    queryFn: () => { const [f, t, d, l] = JSON.parse(key) as string[]; return api.post<JourneyCheck | null>('/flight-master/journey', { origin: f, destination: t, date: d || null, flightNumber: mainNo, airline: attrs.airline, aircraft: attrs.aircraft, departureTime: mainDep, arrivalTime: mainArr, legs: JSON.parse(l) }) },
  })
  const j = conns.length && key ? check.data : null
  // The whole journey's time and arrival day follow the legs (outbound fields on the form).
  useEffect(() => {
    if (!j || j.errors.length) return
    const day = j.arrivalDayOffset > 0 ? `+${j.arrivalDayOffset}` : String(j.arrivalDayOffset)
    if (attrs[K.duration] !== j.duration) setAttr(K.duration, j.duration)
    if (attrs[K.day] !== day) setAttr(K.day, day)
  }, [j]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: number, p: Partial<Conn>) => write(conns.map((c, i) => (i === k ? { ...c, ...p } : c)))
  const fill = async (k: number) => {
    const c = conns[k]
    if (!c.flightNumber.trim()) { setMsg({ ...msg, [k]: 'Type the flight number first, e.g. EK 354.' }); return }
    setBusy(k)
    try {
      const r = await api.get<{ flightNumber: string; airline?: string | null; origin?: string | null; destination?: string | null; departureTime?: string | null; arrivalTime?: string | null; aircraft?: string | null; source: string } | null>(
        `/flight-master/lookup?no=${encodeURIComponent(c.flightNumber)}&from=${encodeURIComponent(c.via)}&to=${encodeURIComponent(conns[k + 1]?.via ?? to)}`)
      if (!r) { setMsg({ ...msg, [k]: 'Not found: check the flight number, or fill the details by hand.' }); return }
      const next = conns.map((x, i) => {
        if (i === k) return { ...x, flightNumber: r.flightNumber, airline: x.airline || r.airline || '', depart: x.depart || r.departureTime || '', aircraft: x.aircraft || r.aircraft || '', via: x.via || r.origin || '' }
        if (i === k + 1) return { ...x, arrive: x.arrive || r.arrivalTime || '', via: x.via || r.destination || '' }
        return x
      })
      write(next)
      if (k === conns.length - 1 && !mainArr && r.arrivalTime) setAttr(K.arr, r.arrivalTime)
      setMsg({ ...msg, [k]: `${r.source}: filled the empty fields.` })
    } catch (e) { setMsg({ ...msg, [k]: (e as Error).message }) } finally { setBusy(null) }
  }
  const legs = j && !j.errors.length ? j.legs : null

  return (
    <div className={cx('mt-4 rounded-lg border p-3', conns.length ? 'border-brand bg-brand-light/40' : 'border-line')} data-tour={dir === 'out' ? 'inv-connections' : 'inv-return-connections'} data-connections={dir}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold"><GitCommitHorizontal className="size-4 text-brand" />{dir === 'out' ? 'Connections' : 'Return connections'}
          <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-brand" data-stops>{stopsText(conns.length)}</span></p>
        <div className="flex gap-2">
          {conns.length > 0 && <button type="button" className="text-xs font-semibold text-muted underline" onClick={() => write([])} data-nonstop>Make it non-stop</button>}
          {conns.length < MAX_CONNECTIONS && <Button type="button" size="sm" variant="outline" onClick={() => write([...conns, blankConn()])} data-add-connection><Plus className="size-4" /> Add connection</Button>}
        </div>
      </div>
      {conns.length === 0
        ? <p className="mt-1 text-xs text-muted">Non-stop{dir === 'back' ? ' return' : ''}. A connecting flight? Add each change of planes: the via airport, landing time, the next flight and its take-off time (up to {MAX_CONNECTIONS}).</p>
        : <p className="mt-1 text-xs text-muted">Flight 1 is {mainNo || 'the flight number above'} from {cityOf(from) || 'From'} at {mainDep || '--:--'}; the last flight lands at {cityOf(to) || 'To'} at {mainArr || 'the arrival time'}. All times are local at each airport.</p>}
      <div className="mt-2 space-y-3">
        {conns.map((c, k) => {
          const lay = legs?.[k + 1]?.layoverMin
          return (
            <div key={k} className="rounded-lg border border-line bg-white p-3" data-connection={k + 1}>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold text-muted uppercase">Connection {k + 1}{c.via ? ` · ${codeOf(c.via)}` : ''}</p>
                <button type="button" className="p-1 text-muted hover:text-red-600" onClick={() => write(conns.filter((_, i) => i !== k))} aria-label={`Remove connection ${k + 1}`}><Trash2 className="size-4" /></button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <PlaceInput mode="airport" label="Via airport" value={c.via} onChange={(v) => set(k, { via: v })} placeholder="Dubai (DXB)" required />
                <Input label={`Lands at ${c.via ? codeOf(c.via) : 'via'}`} type="time" value={c.arrive} onChange={(e) => set(k, { arrive: e.target.value })} required data-conn-arrive />
                <div>
                  <label className="label">Next flight number<span className="text-red-600"> *</span></label>
                  <div className="flex gap-2">
                    <input className="input min-w-0 flex-1" value={c.flightNumber} placeholder="EK 354" onChange={(e) => set(k, { flightNumber: e.target.value })} aria-label={`Flight number after connection ${k + 1}`} data-conn-flight
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void fill(k) } }} />
                    <Button type="button" variant="outline" onClick={() => fill(k)} disabled={busy === k} className="shrink-0" data-conn-fill><Wand2 className="size-4" /> {busy === k ? '…' : 'Fill'}</Button>
                  </div>
                  {msg[k] && <p className="mt-1 text-xs text-muted">{msg[k]}</p>}
                </div>
                <Input label={`Takes off from ${c.via ? codeOf(c.via) : 'via'}`} type="time" value={c.depart} onChange={(e) => set(k, { depart: e.target.value })} required data-conn-depart />
                <Select label="Next flight leaves" value={c.dayOffset} onChange={(e) => set(k, { dayOffset: e.target.value })}>
                  <option value="">Automatic ({autoDay(c.arrive, c.depart) ? 'next day' : 'same day'})</option>
                  <option value="0">Same day as landing</option><option value="1">Next day (+1)</option>
                </Select>
                <Input label="Aircraft (optional)" value={c.aircraft} placeholder="Boeing 777-300ER" onChange={(e) => set(k, { aircraft: e.target.value })}
                  hint={c.airline ? `Airline: ${c.airline}` : 'The airline comes from the flight code (EK = Emirates).'} />
              </div>
              {lay != null && <p className="mt-2 flex items-center gap-1.5 text-sm text-emerald-800" data-layover-text><Clock className="size-4" /> Layover <b>{fmtMin(lay)}</b> in {cityOf(c.via)} ({codeOf(c.via)})</p>}
            </div>
          )
        })}
      </div>
      {j && j.errors.length > 0 && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" data-journey-error>{j.errors[0]}</p>}
      {legs && (
        <div className="mt-3 space-y-2" data-journey-ok>
          <p className="text-sm">Whole journey <b>{j!.duration}</b>, arrives <b>{dayLabel(j!.arrivalDayOffset)}</b> · <b>{j!.stops}</b> <span className="text-xs text-muted">({j!.notes.join(', ')})</span></p>
          <FlightJourney legs={legs} compact />
        </div>
      )}
    </div>
  )
}

/** Fare buckets editor: e.g. 50 seats as 20 + 20 + 10 at three prices, cheapest sold first, a PNR per bucket. */
/** steps = the listing uses date-wise rates: each bucket's price is a step added to the date's fare (owner, 25 Nov 2026). */
export function FareBucketsEditor({ value, onChange, currency, steps }: { value: FareBucket[]; onChange: (b: FareBucket[]) => void; currency: string; steps?: boolean }) {
  const set = (k: number, p: Partial<FareBucket>) => onChange(value.map((b, j) => (j === k ? { ...b, ...p } : b)))
  const add = () => onChange([...value, { id: '', name: value.length === 0 ? 'Saver' : value.length === 1 ? 'Value' : `Bucket ${value.length + 1}`, seats: 10, price: value.length ? (value[value.length - 1].price || 0) + (steps ? 1000 : 500) : 0, pnr: '' }])
  const total = value.reduce((n, b) => n + (Number(b.seats) || 0), 0)
  const sorted = [...value].filter((b) => steps ? true : b.price > 0).sort((a, b) => a.price - b.price)
  return (
    <div className="space-y-2">
      {value.map((b, k) => (
        <div key={k} className="grid gap-2 rounded-lg border border-line bg-white p-2 sm:grid-cols-[1fr_80px_110px_1fr_110px_auto]">
          <input className="input" placeholder="Name, e.g. Saver" value={b.name} onChange={(e) => set(k, { name: e.target.value })} aria-label="Bucket name" />
          <input className="input" type="number" min={1} placeholder="Seats" value={b.seats || ''} onChange={(e) => set(k, { seats: Number(e.target.value) })} aria-label="Seats" />
          <input className="input" type="number" min={steps ? undefined : 0} step="0.01" placeholder={steps ? `± step (${currency})` : `Price (${currency})`} value={steps ? String(b.price ?? 0) : b.price || ''} onChange={(e) => set(k, { price: Number(e.target.value) })} aria-label={steps ? "Step over the date's fare" : 'Price per seat'} title={steps ? "Added to the date's fare; 0 = the date's fare, minus = cheaper" : undefined} />
          <input className="input" placeholder="PNR / group ref (private, optional)" value={b.pnr ?? ''} onChange={(e) => set(k, { pnr: e.target.value })} aria-label="PNR" />
          <input className="input" type="number" min={0} step="0.01" placeholder={`Buying cost (${currency})`} title="What one seat cost you (private): profit and break-even" value={b.cost ?? ''} onChange={(e) => set(k, { cost: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Buying cost per seat" />
          <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => onChange(value.filter((_, j) => j !== k))} aria-label="Remove bucket"><Trash2 className="size-4" /></button>
          {!!b.blocked && <p className="text-xs text-amber-800 sm:col-span-6" data-bucket-blocked>+ {plural(b.blocked, 'seat')} blocked, not for sale: release them with the Seats button on My Inventory.</p>}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        {value.length < 10 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={add}><Plus className="size-3.5" /> Add bucket</button>}
        {value.length > 0 && <span className="text-xs text-muted" data-bucket-summary><b>{total} seats</b> {steps ? 'per date' : 'for sale'} · sold cheapest first: {sorted.map((b) => steps ? `${b.seats} at the date's fare${b.price > 0 ? ` + ${money(b.price, currency)}` : b.price < 0 ? ` − ${money(-b.price, currency)}` : ''}` : `${b.seats} at ${money(b.price, currency)}`).join(', then ')}</span>}
      </div>
      {value.length > 0 && (steps
        ? <Notice>Date-wise rates: every date gets these {total} seats; set each date's fare in the Rate calendar and each bucket adds its step (e.g. Promo −500, Saver +0, Value +1,500). PNR and buying cost here are the defaults; any date can have its own in the Rate calendar. Sold cheapest first on each date; a booking that crosses two buckets is priced seat by seat. Each bucket's PNR is only shown to you.</Notice>
        : <Notice>With fare buckets, the total seats and the price come from the buckets (date-wise rates are off). A booking that crosses two buckets is priced seat by seat. Each bucket's PNR is only shown to you.</Notice>)}
    </div>
  )
}

export const FareBucketsIcon = Layers
