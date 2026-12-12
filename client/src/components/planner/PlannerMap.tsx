/// <reference types="google.maps" />
import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { removeMap } from '../../lib/leafletSafe'
import { loadGoogleMaps, useMapsConfig } from '../BubbleMap'
import { cx } from '../ui'
import { dayColor, decodePolyline, type PlanDay, type PlanPlace, type PlanTrip } from './plannerApi'

interface Mark { p: PlanPlace; label: string; color: string; title: string; detail?: string; size: number }

const tip = (title: string, detail?: string) => {
  const el = document.createElement('div')
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b)
  if (detail) { const s = document.createElement('div'); s.style.cssText = 'font-size:11px;color:#555;max-width:240px;white-space:normal'; s.textContent = detail; el.appendChild(s) }
  return el
}
const badge = (text: string, color: string, size: number) =>
  `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);color:#fff;font:700 ${size > 22 ? 12 : 10}px/${size - 4}px system-ui,sans-serif;text-align:center">${text}</div>`

/** Each day's line: Google's road line when the route came from the Routes API, else straight lines between the points. */
function dayLine(d: PlanDay): [number, number][] {
  if (d.polyline) { const pts = decodePolyline(d.polyline); if (pts.length > 1) return pts }
  return [d.from, ...d.stops.map((s) => s.place), d.to].filter((p): p is PlanPlace => !!p).map((p) => [p.lat, p.lng])
}

function marks(trip: PlanTrip, only?: number | null): Mark[] {
  const out: Mark[] = []
  const seen = new Set<string>()
  const add = (m: Mark) => { const k = `${m.p.id}|${m.label}`; if (!seen.has(k)) { seen.add(k); out.push(m) } }
  if (trip.settings.startPlace && (!only || only === 1 || only === trip.days.length)) add({ p: trip.settings.startPlace, label: 'S', color: '#071d2e', title: `Start: ${trip.settings.startPlace.name}`, size: 26 })
  for (const d of trip.days) {
    if (only && d.day !== only) continue
    d.stops.forEach((s, i) => add({ p: s.place, label: `${i + 1}`, color: dayColor(d.day), title: `Day ${d.day} · ${i + 1}. ${s.place.name}`, detail: [s.place.address, s.place.rating ? `★ ${s.place.rating}` : null].filter(Boolean).join(' · '), size: 24 }))
    if (d.hotel) add({ p: d.hotel, label: 'H', color: '#334155', title: `Night ${d.day}: ${d.hotel.name}`, detail: d.hotel.address ?? undefined, size: 22 })
  }
  return out
}

/** The trip on a map: one colour per day, numbered stops, stays (H), the start (S). Google Maps when on, else OpenStreetMap. */
export function PlannerMap({ trip, activeDay, className, height = 420 }: { trip: PlanTrip; activeDay?: number | null; className?: string; height?: number }) {
  const cfg = useMapsConfig()
  const el = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const google = !!cfg.data?.google && !!cfg.data.browserKey && !failed
  const ready = cfg.isFetched || cfg.isError
  const sig = JSON.stringify([trip.days.map((d) => [d.day, d.polyline, d.from?.id, d.to?.id, d.hotel?.id, d.stops.map((s) => s.place.id)]), trip.settings.startPlace?.id, activeDay])

  useEffect(() => {
    if (!ready || !el.current) return
    const ms = marks(trip, activeDay)
    const lines = trip.days.filter((d) => !activeDay || d.day === activeDay).map((d) => ({ day: d.day, pts: dayLine(d) })).filter((l) => l.pts.length > 1)
    const all: [number, number][] = [...ms.map((m) => [m.p.lat, m.p.lng] as [number, number]), ...lines.flatMap((l) => l.pts)]
    if (all.length === 0) return
    if (google) {
      let gone = false
      loadGoogleMaps(cfg.data!.browserKey!).then((g) => {
        if (gone || !el.current) return
        const m = new g.maps.Map(el.current, { center: { lat: all[0][0], lng: all[0][1] }, zoom: 7, streetViewControl: false, mapTypeControl: false, fullscreenControl: true, gestureHandling: 'cooperative' })
        const info = new g.maps.InfoWindow({ disableAutoPan: true })
        for (const l of lines) new g.maps.Polyline({ map: m, path: l.pts.map(([lat, lng]) => ({ lat, lng })), strokeColor: dayColor(l.day), strokeOpacity: 0.85, strokeWeight: 4 })
        for (const x of ms) {
          const mk = new g.maps.Marker({ map: m, position: { lat: x.p.lat, lng: x.p.lng }, title: x.title, icon: { path: g.maps.SymbolPath.CIRCLE, scale: x.size / 2, fillColor: x.color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }, label: { text: x.label, color: '#fff', fontSize: '11px', fontWeight: '700' } })
          mk.addListener('click', () => { info.setContent(tip(x.title, x.detail)); info.open({ map: m, anchor: mk }) })
        }
        const bounds = new g.maps.LatLngBounds(); all.forEach(([lat, lng]) => bounds.extend({ lat, lng })); m.fitBounds(bounds, 40)
      }).catch(() => setFailed(true))
      return () => { gone = true }
    }
    const m = L.map(el.current, { scrollWheelZoom: false })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)
    for (const l of lines) L.polyline(l.pts, { color: dayColor(l.day), weight: 4, opacity: 0.85, dashArray: trip.days.find((d) => d.day === l.day)?.polyline ? undefined : '6 6' }).bindTooltip(`Day ${l.day}`, { sticky: true }).addTo(m)
    for (const x of ms) L.marker([x.p.lat, x.p.lng], { icon: L.divIcon({ className: '', iconSize: [x.size, x.size], iconAnchor: [x.size / 2, x.size / 2], html: badge(x.label, x.color, x.size) }) }).bindTooltip(tip(x.title, x.detail), { direction: 'top', offset: [0, -x.size / 2] }).addTo(m)
    m.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 12 })
    return () => { removeMap(m) }
  }, [ready, google, sig]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={cx('relative overflow-hidden rounded-xl border border-line bg-paper', className)} data-planner-map={google ? 'google' : 'osm'}>
      <div key={google ? 'g' : 'o'} ref={el} style={{ height }} className="w-full" />
      <div className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap gap-1">
        {trip.days.filter((d) => !activeDay || d.day === activeDay).slice(0, 10).map((d) => (
          <span key={d.day} className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold shadow-sm" style={{ color: dayColor(d.day) }}>Day {d.day}</span>
        ))}
      </div>
    </div>
  )
}
