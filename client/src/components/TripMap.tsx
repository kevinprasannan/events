/// <reference types="google.maps" />
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import L from 'leaflet'
import { removeMap } from '../lib/leafletSafe'
import 'leaflet/dist/leaflet.css'
import { Map as MapIcon } from 'lucide-react'
import { api } from '../lib/api'
import { loadGoogleMaps, useMapsConfig } from './BubbleMap'
import { placeLabel } from './TransferMap'
import { cx } from './ui'
import type { PackageInfo } from './PackageView'
import type { CruiseDay } from './Cruise'
import type { RateCardView } from './RateCard'
import { isTransferGroup } from './RateCard'

/**
 * Trip maps (owner, 24 Nov 2026: "when we see any transfer what was the tour plan in map.. cruise or holiday hub based map view"):
 * a holiday's stops (hubs: the days and nights at each place, the stay, then the next hub by road / flight, plus the transfers),
 * a cruise's ports in order (sea legs, days at sea), and a car listing's transfer routes as hub → spokes (airport / station → areas).
 * Positions come from our own place list (POST /api/places/locate, no outside calls); Google Maps draws it when "maps on screens"
 * is on, else OpenStreetMap. Places we can't find are listed under the map.
 */
export type LegMode = 'road' | 'flight' | 'sea' | 'transfer'
export interface TripHub { name: string; label: string; detail?: string; spoke?: boolean; near?: string }
export interface TripLeg { from: string; to: string; mode: LegMode; label?: string }
export interface TripPlan { kind: 'route' | 'network'; hubs: TripHub[]; legs: TripLeg[] }
interface Located { name: string; lat?: number | null; lng?: number | null; city?: string | null; country?: string | null }

const key = (s?: string | null) => placeLabel(s ?? '').trim().toLowerCase()
const range = (a: number, b: number) => (a === b ? `Day ${a}` : `Day ${a}–${b}`)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** A holiday / package: consecutive days at the same place make one hub ("Day 2–4 · 2 nights · Hotel …"). */
export function packagePlan(p: PackageInfo): TripPlan | null {
  const days = [...(p.itinerary ?? [])].sort((a, b) => a.day - b.day)
  const groups: { name: string; days: typeof days }[] = []
  for (const d of days) {
    const at = d.location?.trim() || d.hotel?.location?.trim() || ''
    const last = groups[groups.length - 1]
    if (!at) { if (last) last.days.push(d); continue }
    if (last && key(last.name) === key(at)) last.days.push(d)
    else groups.push({ name: at, days: [d] })
  }
  const legs: TripLeg[] = []
  if (!groups.length) {
    // No day places: the package's destinations in the order given.
    const dest = (p.destinations ?? []).map((x) => x.city).filter(Boolean)
    if (!dest.length) return null
    dest.slice(1).forEach((c, i) => legs.push({ from: dest[i], to: c, mode: 'road' }))
    return { kind: 'route', hubs: dest.map((c) => ({ name: c, label: placeLabel(c) })), legs }
  }
  const hubs: TripHub[] = groups.map((g, i) => {
    const first = g.days[0].day, lastDay = g.days[g.days.length - 1].day
    const withHotel = g.days.filter((d) => d.hotel?.name)
    const nights = withHotel.length ? withHotel.reduce((n, d) => n + (d.hotel?.nights ?? 1), 0) : i === groups.length - 1 ? g.days.length - 1 : g.days.length
    const stays = [...new Set(withHotel.map((d) => d.hotel!.name!))]
    return { name: g.name, label: placeLabel(g.name), detail: [range(first, lastDay), nights > 0 ? plural(nights, 'night') : null, stays.length ? `Stay: ${stays.join(', ')}` : null].filter(Boolean).join(' · ') }
  })
  // How each hub is reached: a flight that day, an inter-city transfer, else by road.
  groups.forEach((g, i) => {
    const d = g.days[0]
    const inter = (d.transfers ?? []).find((t) => t.kind === 'Inter-city')
    if (i > 0 && !(d.flight?.from && d.flight.to)) legs.push({ from: groups[i - 1].name, to: g.name, mode: 'road', label: inter?.vehicle ?? undefined })
  })
  for (const d of days) {
    if (d.flight?.from && d.flight.to) legs.push({ from: d.flight.from, to: d.flight.to, mode: 'flight', label: [d.flight.airline, d.flight.flightNumber].filter(Boolean).join(' ') || undefined })
    for (const t of d.transfers ?? []) if (t.from && t.to && t.kind !== 'Inter-city') legs.push({ from: t.from, to: t.to, mode: 'transfer', label: `Day ${d.day} · ${t.kind}${t.vehicle ? ` · ${t.vehicle}` : ''}` })
  }
  return { kind: 'route', hubs, legs }
}

/** A cruise: ports in order (a round trip ends where it began), sea days on the leg. */
export function cruisePlan(days: CruiseDay[]): TripPlan | null {
  const hubs: TripHub[] = []; const legs: TripLeg[] = []
  let prev: string | null = null; let sea = 0
  for (const d of [...days].sort((a, b) => a.day - b.day)) {
    if (d.atSea || !d.port?.trim()) { sea++; continue }
    const name = [d.port.trim(), d.country?.trim()].filter(Boolean).join(', ')
    const times = [d.arrive && `arrive ${d.arrive}`, d.depart && `depart ${d.depart}`].filter(Boolean).join(' – ')
    const hub = hubs.find((h) => key(h.name) === key(name))
    if (hub) hub.detail = `${hub.detail} · Day ${d.day}${times ? ` (${times})` : ''}`
    else hubs.push({ name, label: d.port.trim(), detail: `Day ${d.day}${times ? ` (${times})` : ''}` })
    if (prev && key(prev) !== key(name)) legs.push({ from: prev, to: name, mode: 'sea', label: sea ? `${plural(sea, 'day')} at sea` : undefined })
    prev = name; sea = 0
  }
  return hubs.length ? { kind: 'route', hubs, legs } : null
}

/** A car listing's transfer routes: each pickup point is a hub, its drop areas the spokes. */
export function transferPlan(card?: RateCardView | null): TripPlan | null {
  const opts = (card?.options ?? []).filter((o) => isTransferGroup(o.group) && o.place?.trim() && o.title?.trim())
  if (!opts.length) return null
  const hubs: TripHub[] = []; const legs: TripLeg[] = []
  for (const o of opts) {
    if (!hubs.some((h) => !h.spoke && key(h.name) === key(o.place))) hubs.push({ name: o.place!, label: placeLabel(o.place!), detail: o.group })
    if (!hubs.some((h) => key(h.name) === key(o.title))) hubs.push({ name: o.title, label: placeLabel(o.title), spoke: true, near: o.place! })
    legs.push({ from: o.place!, to: o.title, mode: 'transfer', label: [o.minutes ? `about ${o.minutes >= 90 ? `${Math.round(o.minutes / 60)} h` : `${o.minutes} min`}` : null, o.shared ? 'shared' : 'private'].filter(Boolean).join(' · ') })
  }
  for (const h of hubs) if (!h.spoke) h.detail = `${h.detail} · ${plural(legs.filter((l) => key(l.from) === key(h.name)).length, 'route')}`
  return { kind: 'network', hubs, legs }
}

const COLORS: Record<LegMode, string> = { road: '#124e78', flight: '#3a86bd', sea: '#0284c7', transfer: '#b45309' }
const DASH: Record<LegMode, string | undefined> = { road: undefined, flight: '2 8', sea: '8 6', transfer: '4 6' }
const LEGEND: Record<LegMode, string> = { road: 'By road', flight: 'Flight', sea: 'Sailing', transfer: 'Transfer' }

const tip = (title: string, detail?: string) => {
  const el = document.createElement('div')
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b)
  if (detail) { const s = document.createElement('div'); s.style.cssText = 'font-size:11px;color:#555;max-width:240px;white-space:normal'; s.textContent = detail; el.appendChild(s) }
  return el
}
const badge = (text: string, color: string, size: number) =>
  `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3);color:#fff;font:700 ${size > 20 ? 12 : 9}px/${size - 4}px system-ui,sans-serif;text-align:center">${text}</div>`

/** The trip on a map with numbered hubs (route) or hubs and spokes (network), and the stops listed under it. */
export function TripMap({ plan, title = 'Trip map', className }: { plan: TripPlan | null; title?: string; className?: string }) {
  const sig = JSON.stringify(plan)
  const names = useMemo(() => {
    if (!plan) return []
    return [...new Set([...plan.hubs.map((h) => h.name), ...plan.legs.flatMap((l) => [l.from, l.to])].map((n) => n.trim()).filter(Boolean))].slice(0, 60)
  }, [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ['locate', names], queryFn: () => api.post<Located[]>('/places/locate', { names, hints: names.map((n) => plan?.hubs.find((h) => h.name.trim() === n)?.near ?? null) }), enabled: names.length > 0, staleTime: Infinity, retry: false })
  const at = useMemo(() => {
    const m = new Map<string, [number, number]>()
    for (const x of q.data ?? []) if (x.lat != null && x.lng != null) m.set(key(x.name), [x.lat, x.lng])
    return m
  }, [q.data])

  const cfg = useMapsConfig()
  const el = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const google = !!cfg.data?.google && !!cfg.data.browserKey && !failed
  const ready = (cfg.isFetched || cfg.isError) && q.isFetched

  const hubs = plan?.hubs ?? []
  const numbered = plan?.kind === 'route'
  const placed = hubs.filter((h) => at.has(key(h.name)))
  const legs = (plan?.legs ?? []).filter((l) => at.has(key(l.from)) && at.has(key(l.to)) && key(l.from) !== key(l.to))
  const points = new Set([...placed.map((h) => key(h.name)), ...legs.flatMap((l) => [key(l.from), key(l.to)])])
  const show = ready && points.size >= 2

  useEffect(() => {
    if (!show || !el.current || !plan) return
    const hubNo = new Map(hubs.map((h, i) => [key(h.name), i + 1]))
    const marks: { p: [number, number]; html: string; size: number; color: string; text: string; title: string; detail?: string; z: number }[] = []
    for (const k of points) {
      const h = hubs.find((x) => key(x.name) === k)
      const p = at.get(k)!
      if (h && !h.spoke) marks.push({ p, html: badge(numbered ? String(hubNo.get(k)) : '●', '#124e78', 28), size: 28, color: '#124e78', text: numbered ? String(hubNo.get(k)) : '', title: numbered ? `${hubNo.get(k)}. ${h.label}` : h.label, detail: h.detail, z: 3 })
      else if (h) marks.push({ p, html: badge('', '#b45309', 16), size: 16, color: '#b45309', text: '', title: h.label, detail: legs.filter((l) => key(l.to) === k).map((l) => l.label).filter(Boolean).join(' · ') || undefined, z: 2 })
      else {
        const leg = legs.find((l) => key(l.from) === k || key(l.to) === k)!
        const name = key(leg.from) === k ? leg.from : leg.to
        marks.push({ p, html: badge('', leg.mode === 'flight' ? '#3a86bd' : '#94a3b8', 14), size: 14, color: leg.mode === 'flight' ? '#3a86bd' : '#94a3b8', text: '', title: placeLabel(name), detail: leg.label, z: 1 })
      }
    }
    const all = marks.map((m) => m.p)
    if (google) {
      let gone = false
      loadGoogleMaps(cfg.data!.browserKey!).then((g) => {
        if (gone || !el.current) return
        const m = new g.maps.Map(el.current, { center: { lat: all[0][0], lng: all[0][1] }, zoom: 6, streetViewControl: false, mapTypeControl: false, fullscreenControl: true, scrollwheel: false })
        const info = new g.maps.InfoWindow({ disableAutoPan: true })
        for (const l of legs) {
          const a = at.get(key(l.from))!, b = at.get(key(l.to))!
          const dash = DASH[l.mode]
          new g.maps.Polyline({
            map: m, path: [{ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] }], geodesic: l.mode === 'flight' || l.mode === 'sea', strokeColor: COLORS[l.mode],
            strokeOpacity: dash ? 0 : 0.85, strokeWeight: l.mode === 'transfer' ? 2 : 3,
            icons: dash ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.9, strokeColor: COLORS[l.mode], scale: 3 }, offset: '0', repeat: l.mode === 'flight' ? '10px' : '14px' }] : undefined,
          })
        }
        for (const x of marks) {
          const mk = new g.maps.Marker({ map: m, position: { lat: x.p[0], lng: x.p[1] }, zIndex: x.z, title: x.title, icon: { path: g.maps.SymbolPath.CIRCLE, scale: x.size / 2, fillColor: x.color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }, label: x.text ? { text: x.text, color: '#fff', fontSize: '12px', fontWeight: '700' } : undefined })
          mk.addListener('mouseover', () => { info.setContent(tip(x.title, x.detail)); info.open({ map: m, anchor: mk }) })
          mk.addListener('click', () => { info.setContent(tip(x.title, x.detail)); info.open({ map: m, anchor: mk }) })
          mk.addListener('mouseout', () => info.close())
        }
        const bounds = new g.maps.LatLngBounds(); all.forEach((p) => bounds.extend({ lat: p[0], lng: p[1] })); m.fitBounds(bounds, 48)
      }).catch(() => setFailed(true))
      return () => { gone = true }
    }
    const m = L.map(el.current, { scrollWheelZoom: false })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)
    for (const l of legs) {
      const line = L.polyline([at.get(key(l.from))!, at.get(key(l.to))!], { color: COLORS[l.mode], weight: l.mode === 'transfer' ? 2 : 3, opacity: 0.85, dashArray: DASH[l.mode] }).addTo(m)
      if (l.label) line.bindTooltip(tip(`${placeLabel(l.from)} → ${placeLabel(l.to)}`, l.label), { sticky: true })
    }
    for (const x of marks) L.marker(x.p, { zIndexOffset: x.z * 100, icon: L.divIcon({ className: '', iconSize: [x.size, x.size], iconAnchor: [x.size / 2, x.size / 2], html: x.html }) }).bindTooltip(tip(x.title, x.detail), { direction: 'top', offset: [0, -x.size / 2] }).addTo(m)
    m.fitBounds(L.latLngBounds(all), { padding: [36, 36], maxZoom: 11 })
    return () => { removeMap(m) }
  }, [show, google, sig, at]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!plan || !show) return null
  const missing = hubs.filter((h) => !at.has(key(h.name)))
  const modes = [...new Set(legs.map((l) => l.mode))]
  const mainHubs = hubs.filter((h) => !h.spoke)
  return (
    <div className={cx('space-y-2', className)} data-trip-map={plan.kind}>
      <p className="label flex items-center gap-1"><MapIcon className="size-3.5" /> {title}</p>
      <div key={google ? 'g' : 'o'} ref={el} data-trip-map-canvas={google ? 'google' : 'osm'} className="relative z-0 h-64 w-full overflow-hidden rounded-xl border border-line bg-paper sm:h-80" />
      {modes.length > 0 && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {modes.map((md) => <span key={md} className="inline-flex items-center gap-1.5"><span className="inline-block w-5 border-t-2" style={{ borderColor: COLORS[md], borderTopStyle: DASH[md] ? 'dashed' : 'solid' }} /> {LEGEND[md]}</span>)}
        </p>
      )}
      {numbered ? (
        <ol className="flex flex-wrap items-stretch gap-1.5 text-xs" data-trip-hubs>
          {mainHubs.map((h, i) => (
            <li key={h.name + i} className="flex items-center gap-1.5">
              <span className={cx('rounded-lg border px-2 py-1', at.has(key(h.name)) ? 'border-line bg-white' : 'border-dashed border-line bg-paper')}>
                <b className="text-brand">{i + 1}</b> <b>{h.label}</b>{h.detail && <span className="block text-[11px] text-muted">{h.detail}</span>}
              </span>
              {i < mainHubs.length - 1 && <span className="text-muted">→</span>}
            </li>
          ))}
        </ol>
      ) : (
        <ul className="space-y-1 text-xs" data-trip-hubs>
          {mainHubs.map((h) => (
            <li key={h.name}><b>{h.label}</b> <span className="text-muted">→ {plan.legs.filter((l) => key(l.from) === key(h.name)).map((l) => placeLabel(l.to)).join(' · ')}</span></li>
          ))}
        </ul>
      )}
      {missing.length > 0 && <p className="text-[11px] text-muted">Not on the map (place not found): {missing.map((h) => h.label).join(', ')}</p>}
    </div>
  )
}
