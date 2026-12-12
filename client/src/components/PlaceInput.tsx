import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, Bus, Globe2, MapPin, Plane, TrainFront } from 'lucide-react'
import { api } from '../lib/api'
import { AIRPORTS } from '../lib/airports'
import { cx } from './ui'

// ---------------- Shared place list (server: Infrastructure/Places.cs, GET /api/places) ----------------
export interface PlaceCountry { name: string; states: { name: string; cities: string[] }[]; cities: string[] }
export interface PlacePoint { name: string; kind: 'City' | 'Airport' | 'Railway' | 'Bus' | 'Area'; city: string; state?: string | null; country: string; lat: number; lng: number; code?: string | null }
export interface PlacesData { countries: PlaceCountry[]; points: PlacePoint[] }

export function usePlaces() {
  return useQuery({ queryKey: ['places'], queryFn: () => api.get<PlacesData>('/places'), staleTime: Infinity, gcTime: Infinity })
}

/** Where a city sits: its state and country (from the list), or nothing for places not in it. */
export function cityHome(data: PlacesData | undefined, city: string): { state?: string; country?: string } {
  const c = city.trim().toLowerCase()
  if (!data || !c) return {}
  for (const co of data.countries) {
    for (const s of co.states) if (s.cities.some((x) => x.toLowerCase() === c)) return { state: s.name, country: co.name }
    if (co.cities.some((x) => x.toLowerCase() === c)) return { country: co.name }
  }
  return {}
}

/** The point for a typed / chosen place name, if it is in the list. */
export function findPoint(data: PlacesData | undefined, name?: string | null): PlacePoint | undefined {
  const n = name?.trim().toLowerCase()
  return n ? data?.points.find((p) => p.name.toLowerCase() === n) : undefined
}

/** Straight-line km between two points. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A rough road distance and drive time between two known points (straight line × 1.3, about 35 km/h in town, 55 km/h beyond 40 km). */
export function journeyOf(a?: PlacePoint, b?: PlacePoint): { km?: number; minutes?: number } {
  if (!a || !b) return {}
  const km = Math.max(1, Math.round(kmBetween(a, b) * 1.3))
  return { km, minutes: Math.round((km / (km > 40 ? 55 : 35)) * 60 / 5) * 5 || 5 }
}

export type PlaceMode = 'country' | 'state' | 'city' | 'point' | 'airport'
interface Option { value: string; label: string; sub?: string; kind?: PlacePoint['kind'] | 'State' | 'Country'; point?: PlacePoint }

const KIND_ICON = { City: Building2, Airport: Plane, Railway: TrainFront, Bus, Area: MapPin, State: MapPin, Country: MapPin }
const KIND_LABEL: Record<string, string> = { Airport: 'Airport', Railway: 'Railway station', Bus: 'Bus stand', Area: 'Area' }

/**
 * Type-to-search place box. Modes: country, state (of `country` if given), city (of `country` / `state` if given), or point (cities,
 * airports, railway stations, bus stands and areas, e.g. for pickup and drop). Anything typed that isn't in the list is kept as typed.
 * `onPick` also gets the city's state / country (city mode) or the point (point mode), so forms can fill those in.
 */
export function PlaceInput({ mode, value, onChange, onPick, label, hint, placeholder, required, country, state, city, className, disabled, kinds }: {
  mode: PlaceMode; value: string; onChange: (v: string) => void
  onPick?: (v: string, info: { state?: string; country?: string; point?: PlacePoint }) => void
  label?: string; hint?: ReactNode; placeholder?: string; required?: boolean; country?: string; state?: string; city?: string; className?: string; disabled?: boolean
  kinds?: PlacePoint['kind'][]
}) {
  const id = useId()
  const places = usePlaces()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h) }, [])

  const all = useMemo<Option[]>(() => {
    if (mode === 'airport') return AIRPORTS.map((a) => ({ value: `${a.city} (${a.code})`, label: `${a.city} (${a.code})`, sub: a.name, kind: 'Airport' as const }))
    const d = places.data
    if (!d) return []
    const inCountry = (n: string) => !country || n.toLowerCase() === country.trim().toLowerCase()
    const countries = d.countries.filter((c) => inCountry(c.name))
    if (mode === 'country') return d.countries.map((c) => ({ value: c.name, label: c.name, kind: 'Country' as const }))
    if (mode === 'state') return countries.flatMap((c) => c.states.map((s) => ({ value: s.name, label: s.name, sub: c.name, kind: 'State' as const })))
    if (mode === 'city') {
      const st = state?.trim().toLowerCase()
      return countries.flatMap((c) => [
        ...c.states.filter((s) => !st || s.name.toLowerCase() === st).flatMap((s) => s.cities.map((x) => ({ value: x, label: x, sub: `${s.name}, ${c.name}`, kind: 'City' as const }))),
        ...(st ? [] : c.cities.map((x) => ({ value: x, label: x, sub: c.name, kind: 'City' as const }))),
      ])
    }
    const ci = city?.trim().toLowerCase()
    return d.points
      .filter((p) => inCountry(p.country) && (!kinds || kinds.includes(p.kind)) && (!ci || p.city.toLowerCase() === ci || p.kind === 'City'))
      .map((p) => ({ value: p.name, label: p.name, sub: p.kind === 'City' ? [p.state, p.country].filter(Boolean).join(', ') : `${KIND_LABEL[p.kind]} · ${p.city}`, kind: p.kind, point: p }))
  }, [places.data, mode, country, state, city, kinds])

  const q = value.trim().toLowerCase()
  const list = useMemo(() => {
    if (!q) return all.slice(0, 60)
    const starts = all.filter((o) => o.label.toLowerCase().startsWith(q) || o.point?.code?.toLowerCase() === q)
    const rest = all.filter((o) => !starts.includes(o) && (o.label.toLowerCase().includes(q) || (o.sub ?? '').toLowerCase().includes(q)))
    return [...starts, ...rest].slice(0, 60)
  }, [all, q])

  const pick = (o: Option) => {
    onChange(o.value)
    const home = mode === 'city' ? cityHome(places.data, o.value) : {}
    onPick?.(o.value, { ...home, ...(o.point ? { point: o.point, state: o.point.state ?? undefined, country: o.point.country } : {}) })
    setOpen(false)
  }
  const exact = list.some((o) => o.label.toLowerCase() === q)
  // Google places (Keys & Gateways → Google Maps → place search) when our own list has few matches; quiet when switched off.
  const [typed, setTyped] = useState('')
  useEffect(() => { const t = setTimeout(() => setTyped(q), 350); return () => clearTimeout(t) }, [q])
  const wantGoogle = open && !exact && mode !== 'airport' && mode !== 'country' && mode !== 'state' && typed.length >= 3 && typed === q && list.length < 4
  const google = useQuery({
    queryKey: ['places-google', typed], queryFn: () => api.get<{ label: string; main?: string | null; secondary?: string | null }[]>(`/places/google?q=${encodeURIComponent(typed)}`),
    enabled: wantGoogle, staleTime: 3_600_000, retry: false,
  })
  const gList = wantGoogle ? (google.data ?? []).filter((g) => !list.some((o) => o.label.toLowerCase() === g.label.toLowerCase())) : []
  // Airports: the world list on the server (IATA code, city or name) adds what our short list doesn't have.
  const wantWorld = open && mode === 'airport' && typed.length >= 2 && typed === q && !exact
  const world = useQuery({
    queryKey: ['airports-world', typed], queryFn: () => api.get<{ code: string; name: string; city: string; country: string; label: string }[]>(`/flight-master/airports?q=${encodeURIComponent(typed)}&take=12`),
    enabled: wantWorld, staleTime: 3_600_000, retry: false,
  })
  const wList = wantWorld ? (world.data ?? []).filter((w) => !list.some((o) => o.value.endsWith(`(${w.code})`))) : []
  const pickGoogle = (g: { label: string; main?: string | null }) => {
    const v = mode === 'city' ? g.main || g.label : g.label
    onChange(v); onPick?.(v, {}); setOpen(false)
  }
  return (
    <div ref={box} className={cx('relative', className)}>
      {label && <label htmlFor={id} className="label">{label}{required && <span className="text-accent"> *</span>}</label>}
      <input id={id} className="input" autoComplete="off" value={value} required={required} disabled={disabled} role="combobox" aria-expanded={open} aria-autocomplete="list"
        placeholder={placeholder ?? (mode === 'country' ? 'Choose a country' : mode === 'state' ? 'Choose a state' : mode === 'city' ? 'Type a city' : mode === 'airport' ? 'City or airport code' : 'City, airport, station or area')}
        onFocus={() => { setOpen(true); setActive(0) }}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0) }}
        onKeyDown={(e) => {
          if (!open || !list.length) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(list[active]) }
          else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
        }} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {open && !disabled && (list.length > 0 || gList.length > 0 || wList.length > 0 || (q && !exact)) && (
        <div role="listbox" className="hx-pop absolute z-40 mt-1 max-h-72 w-full min-w-64 overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {list.map((o, i) => {
            const Icon = KIND_ICON[o.kind ?? 'City']
            return (
              <button type="button" role="option" aria-selected={i === active} key={`${o.kind}-${o.value}-${o.sub}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)} onMouseEnter={() => setActive(i)}
                className={cx('flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm', i === active && 'bg-paper')}>
                <Icon className="mt-0.5 size-4 shrink-0 text-muted" />
                <span className="min-w-0"><span className="block truncate font-medium">{o.label}</span>{o.sub && <span className="block truncate text-xs text-muted">{o.sub}</span>}</span>
              </button>
            )
          })}
          {wList.length > 0 && <p className="border-t border-line px-3 pt-1.5 text-[11px] font-semibold tracking-wide text-muted uppercase">World airports</p>}
          {wList.map((w) => (
            <button type="button" role="option" aria-selected={false} key={`w-${w.code}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(w.label); onPick?.(w.label, { country: w.country }); setOpen(false) }}
              className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm hover:bg-paper">
              <Plane className="mt-0.5 size-4 shrink-0 text-muted" />
              <span className="min-w-0"><span className="block truncate font-medium">{w.label}</span><span className="block truncate text-xs text-muted">{w.name} · {w.country}</span></span>
            </button>
          ))}
          {gList.length > 0 && <p className="border-t border-line px-3 pt-1.5 text-[11px] font-semibold tracking-wide text-muted uppercase">From Google Maps</p>}
          {gList.map((g) => (
            <button type="button" role="option" aria-selected={false} key={`g-${g.label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pickGoogle(g)}
              className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm hover:bg-paper">
              <Globe2 className="mt-0.5 size-4 shrink-0 text-muted" />
              <span className="min-w-0"><span className="block truncate font-medium">{g.main ?? g.label}</span>{g.secondary && <span className="block truncate text-xs text-muted">{g.secondary}</span>}</span>
            </button>
          ))}
          {q && !exact && <p className="border-t border-line px-3 py-1.5 text-xs text-muted">Not in the list? “{value.trim()}” is kept as typed.</p>}
        </div>
      )}
    </div>
  )
}
