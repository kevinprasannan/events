import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MapPin, Navigation } from 'lucide-react'
import { api } from '../lib/api'
import { removeMap } from '../lib/leafletSafe'
import { Button, ErrorNote, Input } from './ui'

export interface VenueSpot { address: string; lat: number | null; lng: number | null }

const pinIcon = L.divIcon({
  className: '',
  html: '<div style="width:28px;height:28px;border-radius:50% 50% 50% 0;background:var(--color-brand,#124e78);transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>',
  iconSize: [28, 28], iconAnchor: [14, 28],
})

/**
 * The event's venue on a map, asked once on Basics: "Find on map" looks the venue + city up (Google when set up, else OpenStreetMap);
 * a click on the map or dragging the pin sets the exact spot. The designer and the event page use this position.
 */
export function VenuePicker({ venue, city, value, onChange }: { venue: string; city: string; value: VenueSpot; onChange: (v: VenueSpot) => void }) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const pin = useRef<L.Marker | null>(null)
  const latest = useRef(value); latest.current = value
  const change = useRef(onChange); change.current = onChange
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [found, setFound] = useState<string | null>(null)
  const has = value.lat != null && value.lng != null
  const query = [venue, value.address, city].map((x) => x.trim()).filter(Boolean).join(', ')

  const place = (lat: number, lng: number, zoom?: number) => {
    const m = map.current; if (!m) return
    if (!pin.current) {
      pin.current = L.marker([lat, lng], { icon: pinIcon, draggable: true }).addTo(m)
      pin.current.on('dragend', () => { const p = pin.current!.getLatLng(); change.current({ ...latest.current, lat: round(p.lat), lng: round(p.lng) }) })
    } else pin.current.setLatLng([lat, lng])
    m.setView([lat, lng], zoom ?? Math.max(m.getZoom(), 15))
  }

  useEffect(() => {
    if (!el.current) return
    const start: [number, number] = has ? [value.lat!, value.lng!] : [20.6, 78.9]
    const m = L.map(el.current, { scrollWheelZoom: false }).setView(start, has ? 16 : 4)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)
    m.on('click', (e: L.LeafletMouseEvent) => { change.current({ ...latest.current, lat: round(e.latlng.lat), lng: round(e.latlng.lng) }) })
    map.current = m
    if (has) place(value.lat!, value.lng!, 16)
    return () => { pin.current = null; map.current = null; removeMap(m) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Follow the position when it changes from outside (Find on map, a click, an edit loaded later).
  useEffect(() => {
    if (value.lat != null && value.lng != null) {
      const cur = pin.current?.getLatLng()
      if (!cur || Math.abs(cur.lat - value.lat) > 1e-6 || Math.abs(cur.lng - value.lng) > 1e-6) place(value.lat, value.lng)
    } else if (pin.current && map.current) { map.current.removeLayer(pin.current); pin.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.lat, value.lng])

  // No pin yet: show the chosen city (our own place list, no outside call) instead of the whole region.
  useEffect(() => {
    if (has || city.trim().length < 2) return
    let live = true
    const t = window.setTimeout(() => {
      api.post<{ lat: number | null; lng: number | null }[]>('/places/locate', { names: [city.trim()] })
        .then((r) => { const c = r[0]; if (live && c?.lat != null && c.lng != null && !pin.current) map.current?.setView([c.lat, c.lng], 12) })
        .catch(() => {})
    }, 400)
    return () => { live = false; window.clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, has])

  const find = async () => {
    setBusy(true); setError(null); setFound(null)
    try {
      const r = await api.get<{ lat: number; lng: number; address: string }>(`/places/geocode?address=${encodeURIComponent(query)}`)
      setFound(r.address); onChange({ ...value, lat: r.lat, lng: r.lng })
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-line p-4" data-venue-picker>
      <div className="flex items-start gap-2">
        <MapPin className="mt-0.5 size-5 shrink-0 text-brand" />
        <div><p className="font-semibold">Venue location</p>
          <p className="text-xs text-muted">Find the venue on the map, then click the map or drag the pin to the exact entrance. Buyers see this map on the event page.</p></div>
      </div>
      <Input label="Address (optional)" value={value.address} onChange={(e) => onChange({ ...value, address: e.target.value })} placeholder="Street, area" />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" loading={busy} disabled={query.length < 3} onClick={() => void find()} data-venue-find><Navigation className="size-4" /> Find on map</Button>
        <span className="text-xs text-muted">{query.length < 3 ? 'Type the venue and city above first.' : `Looks up: ${query}`}</span>
      </div>
      {found && <p className="text-xs text-emerald-700">Found: {found}. Check the pin; click or drag it if the entrance is elsewhere.</p>}
      <ErrorNote error={error} />
      <div ref={el} className="relative z-0 isolate h-72 w-full overflow-hidden rounded-xl border border-line" data-venue-map />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span data-venue-coords>{has ? `Pin: ${value.lat!.toFixed(5)}, ${value.lng!.toFixed(5)}` : 'No pin yet: the event page shows no map until you place one.'}</span>
        {has && <span className="flex gap-3">
          <a className="font-semibold text-brand underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${value.lat},${value.lng}`}>Check in Google Maps</a>
          <button type="button" className="font-semibold text-red-700 underline" onClick={() => onChange({ ...value, lat: null, lng: null })}>Remove pin</button>
        </span>}
      </div>
    </div>
  )
}

const round = (n: number) => Math.round(n * 1e6) / 1e6
