/// <reference types="google.maps" />
import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { removeMap } from '../lib/leafletSafe'
import 'leaflet/dist/leaflet.css'
import { MapPin } from 'lucide-react'
import { api } from '../lib/api'
import { loadGoogleMaps, useMapsConfig } from './BubbleMap'
import { Button, ErrorNote, Modal } from './ui'

/**
 * Car / transfer maps (owner's colleague, 23 Nov 2026: "car and transfer gmap location based search and their km approx price"):
 * the route on a map (Google road route when "maps on screens" is on, else OpenStreetMap with a straight line), and picking
 * a pickup / drop point on the map. A picked point is kept as "Pinned near …, City @lat,lng"; the server reads the position.
 */
export interface RoutePoints { fromLat?: number | null; fromLng?: number | null; toLat?: number | null; toLng?: number | null }

const PIN = /\s*@\s*-?\d{1,2}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?\s*$/
/** The place text without the map position (for showing). */
export const placeLabel = (s: string) => s.replace(PIN, '')
export function pinOf(s: string): [number, number] | null {
  const m = s.match(/@\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/)
  return m ? [Number(m[1]), Number(m[2])] : null
}

const dot = (text: string, color: string) => L.divIcon({
  className: '', iconSize: [28, 28], iconAnchor: [14, 14],
  html: `<div style="width:28px;height:28px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3);color:#fff;font:700 13px/24px system-ui,sans-serif;text-align:center">${text}</div>`,
})
const OSM = (m: L.Map) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)

/** Pickup (A) → drop (B) on a map. Google draws the road route; OpenStreetMap draws a straight line between known points. */
export function RouteMap({ from, to, points, className = 'h-56 w-full' }: { from: string; to: string; points?: RoutePoints | null; className?: string }) {
  const cfg = useMapsConfig()
  const el = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const google = !!cfg.data?.google && !!cfg.data.browserKey && !failed
  const ready = cfg.isFetched || cfg.isError
  const a: [number, number] | null = points?.fromLat != null && points.fromLng != null ? [points.fromLat, points.fromLng] : null
  const b: [number, number] | null = points?.toLat != null && points.toLng != null ? [points.toLat, points.toLng] : null

  useEffect(() => {
    if (!ready || !el.current) return
    if (google) {
      let gone = false
      loadGoogleMaps(cfg.data!.browserKey!).then((g) => {
        if (gone || !el.current) return
        const m = new g.maps.Map(el.current, { center: { lat: a?.[0] ?? 22, lng: a?.[1] ?? 79 }, zoom: 9, streetViewControl: false, mapTypeControl: false, fullscreenControl: true })
        const render = new g.maps.DirectionsRenderer({ map: m, polylineOptions: { strokeColor: '#124e78', strokeWeight: 5, strokeOpacity: 0.85 } })
        const at = (p: [number, number] | null, text: string) => (p ? { lat: p[0], lng: p[1] } : placeLabel(text))
        new g.maps.DirectionsService().route({ origin: at(a, from), destination: at(b, to), travelMode: g.maps.TravelMode.DRIVING }, (r, status) => {
          if (gone) return
          if (status === 'OK' && r) { render.setDirections(r); return }
          // No road route: the two points with a line.
          if (a && b) {
            new g.maps.Marker({ map: m, position: { lat: a[0], lng: a[1] }, label: 'A' }); new g.maps.Marker({ map: m, position: { lat: b[0], lng: b[1] }, label: 'B' })
            new g.maps.Polyline({ map: m, path: [{ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] }], strokeColor: '#124e78', strokeWeight: 3 })
            const bounds = new g.maps.LatLngBounds(); bounds.extend({ lat: a[0], lng: a[1] }); bounds.extend({ lat: b[0], lng: b[1] }); m.fitBounds(bounds, 40)
          }
        })
      }).catch(() => setFailed(true))
      return () => { gone = true }
    }
    if (!a || !b) return
    const m = L.map(el.current, { scrollWheelZoom: false })
    OSM(m)
    L.marker(a, { icon: dot('A', '#124e78') }).bindTooltip(placeLabel(from)).addTo(m)
    L.marker(b, { icon: dot('B', '#b45309') }).bindTooltip(placeLabel(to)).addTo(m)
    L.polyline([a, b], { color: '#124e78', weight: 3, dashArray: '6 6' }).addTo(m)
    m.fitBounds(L.latLngBounds([a, b]), { padding: [36, 36], maxZoom: 13 })
    return () => { removeMap(m) }
  }, [ready, google, from, to, a?.[0], a?.[1], b?.[0], b?.[1]]) // eslint-disable-line react-hooks/exhaustive-deps

  if (ready && !google && (!a || !b)) return null
  return <div key={google ? 'g' : 'o'} ref={el} data-route-map={google ? 'google' : 'osm'} className={`${className} overflow-hidden rounded-xl border border-line bg-paper`} />
}

/** "Pick on map": drop a pin (click or drag), then "Use this point" names it (Google address or the nearest known place). */
export function MapPickButton({ label, value, onPick }: { label: string; value: string; onPick: (place: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
        <MapPin className="size-3.5" /> Pick {label.toLowerCase()} on map
      </button>
      {open && <MapPicker title={`Pick the ${label.toLowerCase()} on the map`} start={pinOf(value)} onClose={() => setOpen(false)} onPick={(p) => { onPick(p); setOpen(false) }} />}
    </>
  )
}

function MapPicker({ title, start, onClose, onPick }: { title: string; start: [number, number] | null; onClose: () => void; onPick: (place: string) => void }) {
  const cfg = useMapsConfig()
  const el = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<[number, number] | null>(start)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [failed, setFailed] = useState(false)
  const google = !!cfg.data?.google && !!cfg.data.browserKey && !failed
  const ready = cfg.isFetched || cfg.isError

  useEffect(() => {
    if (!ready || !el.current) return
    const center = start ?? [22.5, 79]
    const zoom = start ? 14 : 5
    if (google) {
      let gone = false
      loadGoogleMaps(cfg.data!.browserKey!).then((g) => {
        if (gone || !el.current) return
        const m = new g.maps.Map(el.current, { center: { lat: center[0], lng: center[1] }, zoom, streetViewControl: false, mapTypeControl: false, clickableIcons: false })
        const mk = new g.maps.Marker({ map: start ? m : null, position: { lat: center[0], lng: center[1] }, draggable: true })
        const put = (p: google.maps.LatLng) => { mk.setPosition(p); mk.setMap(m); setAt([p.lat(), p.lng()]) }
        m.addListener('click', (e: google.maps.MapMouseEvent) => e.latLng && put(e.latLng))
        mk.addListener('dragend', () => { const p = mk.getPosition(); if (p) setAt([p.lat(), p.lng()]) })
      }).catch(() => setFailed(true))
      return () => { gone = true }
    }
    const m = L.map(el.current).setView(center, zoom)
    OSM(m)
    let mk: L.Marker | null = start ? L.marker(start, { icon: dot('●', '#124e78'), draggable: true }).addTo(m) : null
    const put = (p: L.LatLng) => {
      if (!mk) { mk = L.marker(p, { icon: dot('●', '#124e78'), draggable: true }).addTo(m); mk.on('dragend', () => { const q = mk!.getLatLng(); setAt([q.lat, q.lng]) }) }
      else mk.setLatLng(p)
      setAt([p.lat, p.lng])
    }
    mk?.on('dragend', () => { const q = mk!.getLatLng(); setAt([q.lat, q.lng]) })
    m.on('click', (e: L.LeafletMouseEvent) => put(e.latlng))
    setTimeout(() => m.invalidateSize(), 50)
    return () => { removeMap(m) }
  }, [ready, google]) // eslint-disable-line react-hooks/exhaustive-deps

  const use = async () => {
    if (!at) return
    setBusy(true); setErr(null)
    try {
      const r = await api.get<{ lat: number; lng: number; address: string }>(`/places/reverse?lat=${at[0].toFixed(6)}&lng=${at[1].toFixed(6)}`)
      onPick(`${r.address} @${r.lat.toFixed(5)},${r.lng.toFixed(5)}`)
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={title} size="lg">
      <p className="mb-2 text-sm text-muted">Zoom in and tap the exact point (drag the pin to adjust).</p>
      <div key={google ? 'g' : 'o'} ref={el} data-map-picker className="h-[55vh] min-h-72 w-full overflow-hidden rounded-xl border border-line bg-paper" />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">{at ? `Point: ${at[0].toFixed(5)}, ${at[1].toFixed(5)}` : 'No point yet'}</span>
        <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => void use()} disabled={!at} loading={busy}><MapPin className="size-4" /> Use this point</Button></div>
      </div>
      <ErrorNote error={err} />
    </Modal>
  )
}
