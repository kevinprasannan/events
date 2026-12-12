/// <reference types="google.maps" />
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import L from 'leaflet'
import { removeMap } from '../lib/leafletSafe'
import 'leaflet/dist/leaflet.css'
import { api } from '../lib/api'

/**
 * Maps on screens: Google Maps when Admin → Keys & Gateways → Google Maps has "maps on screens" on (and today's limit allows),
 * otherwise OpenStreetMap (free). Bubbles with a number, a hover text and an optional click.
 */
export interface MapsConfig { google: boolean; browserKey?: string | null }
/**
 * Google refused the browser key (wrong website restriction, API not enabled, billing…): Google calls window.gm_authFailure and draws
 * a grey error box. Then every map on the page switches to OpenStreetMap by itself (2 Dec 2026: the route map on mini-sites showed
 * Google's error while the key's website list was being fixed).
 */
const AUTH_FAILED = 'm4t-gmaps-auth-failed'
let googleAuthFailed = false
function watchGoogleAuth() {
  const w = window as unknown as { gm_authFailure?: () => void; __m4tAuthWatch?: boolean }
  if (w.__m4tAuthWatch) return
  w.__m4tAuthWatch = true
  const before = w.gm_authFailure
  w.gm_authFailure = () => { googleAuthFailed = true; try { before?.() } catch { /* ignore */ } window.dispatchEvent(new Event(AUTH_FAILED)) }
}

export function useMapsConfig() {
  const q = useQuery({ queryKey: ['maps-config'], queryFn: () => api.get<MapsConfig>('/maps/config'), staleTime: 30 * 60_000, gcTime: 60 * 60_000, retry: false })
  const [refused, setRefused] = useState(googleAuthFailed)
  useEffect(() => { const h = () => setRefused(true); window.addEventListener(AUTH_FAILED, h); return () => window.removeEventListener(AUTH_FAILED, h) }, [])
  return refused && q.data ? ({ ...q, data: { ...q.data, google: false } } as typeof q) : q
}

type G = typeof google
declare global { interface Window { google?: G; __m4tGoogleMaps?: Promise<G> } }
/** Loads the Google Maps script once per page. */
export function loadGoogleMaps(key: string): Promise<G> {
  watchGoogleAuth()
  if (window.google?.maps) return Promise.resolve(window.google)
  window.__m4tGoogleMaps ??= new Promise<G>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`
    s.async = true
    s.onload = () => (window.google?.maps ? resolve(window.google) : reject(new Error('Google Maps did not load')))
    s.onerror = () => { window.__m4tGoogleMaps = undefined; reject(new Error('Google Maps did not load')) }
    document.head.appendChild(s)
  })
  return window.__m4tGoogleMaps
}

export interface Spot { key: string; label: string; at: [number, number]; n: number; light?: boolean; tip: string }

// ---- Day and night (owner, 4 Dec 2026: home map "based on time where day night ... focus"): where the sun is overhead now and the night half of
// the world, worked out in the browser (no outside call), redrawn every minute. Accurate to well under a degree, plenty for a world map.
export function sunPosition(d = new Date()) {
  const rad = Math.PI / 180
  const n = d.getTime() / 86400000 + 2440587.5 - 2451545.0
  const L = (280.46 + 0.9856474 * n) % 360
  const g = ((357.528 + 0.9856003 * n) % 360) * rad
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad
  const eps = (23.439 - 0.0000004 * n) * rad
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda)) / rad
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / rad
  const gmst = (280.46061837 + 360.98564736629 * n) % 360
  return { lat: dec, lng: ((((ra - gmst) % 360) + 540) % 360) - 180 }
}
/** True while the sun is above the horizon at that place. */
export function isDaylight(lat: number, lng: number, d = new Date()) {
  const s = sunPosition(d), r = Math.PI / 180
  return Math.sin(lat * r) * Math.sin(s.lat * r) + Math.cos(lat * r) * Math.cos(s.lat * r) * Math.cos((lng - s.lng) * r) > -0.0145
}
/** The night half of the world as a polygon [lat, lng][] (the terminator line closed over the dark pole). */
export function nightPolygon(d = new Date()): [number, number][] {
  const s = sunPosition(d), r = Math.PI / 180
  const dec = Math.abs(s.lat) < 0.01 ? 0.01 : s.lat
  const pts: [number, number][] = []
  for (let lng = -180; lng <= 180; lng += 2) pts.push([Math.atan(-Math.cos((lng - s.lng) * r) / Math.tan(dec * r)) / r, lng])
  const pole = dec > 0 ? -89.9 : 89.9
  return [...pts, [pole, 180], [pole, -180]]
}
const NIGHT = { fill: '#0b1638', opacity: 0.3 }
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function BubbleMap({ spots, onSpotClick, color = '#1d6a9e', lightColor = '#7fb5dc', zoomIn = 4, wheel = true, fitKey, dayNight, focusKey, pulse }: {
  spots: Spot[]; onSpotClick?: (s: Spot) => void; color?: string; lightColor?: string; zoomIn?: number; wheel?: boolean; fitKey?: string
  /** Shade the night half of the world and show where the sun is (redrawn every minute). */
  dayNight?: boolean
  /** Fly to this spot and light it up (e.g. while its row is hovered in a list); null = back to all spots. */
  focusKey?: string | null
  /** Bubbles pulse gently (none with reduced motion). */
  pulse?: boolean
}) {
  const cfg = useMapsConfig()
  const el = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const google = !!cfg.data?.google && !!cfg.data.browserKey && !failed
  const ready = cfg.isFetched || cfg.isError

  // ---- OpenStreetMap (Leaflet) ----
  const lmap = useRef<L.Map | null>(null)
  const llayer = useRef<L.LayerGroup | null>(null)
  const [lReady, setLReady] = useState(false)
  useEffect(() => {
    if (!ready || google || !el.current || lmap.current) return
    const m = L.map(el.current, { worldCopyJump: true, minZoom: 2, scrollWheelZoom: wheel }).setView([22, 60], 2)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m)
    lmap.current = m; llayer.current = L.layerGroup().addTo(m)
    setLReady(true) // the bubbles wait for the map
    return () => { removeMap(m); lmap.current = null; llayer.current = null; setLReady(false) }
  }, [ready, google, wheel])

  // ---- Google Maps ----
  const gmap = useRef<google.maps.Map | null>(null)
  const gmarks = useRef<google.maps.Marker[]>([])
  const [gReady, setGReady] = useState(false)
  useEffect(() => {
    if (!google || !el.current || gmap.current) return
    let gone = false
    loadGoogleMaps(cfg.data!.browserKey!).then((g) => {
      if (gone || !el.current) return
      gmap.current = new g.maps.Map(el.current, { center: { lat: 22, lng: 60 }, zoom: 2, minZoom: 2, scrollwheel: wheel, streetViewControl: false, mapTypeControl: false, fullscreenControl: true })
      setGReady(true)
    }).catch(() => setFailed(true))
    return () => { gone = true }
  }, [google, cfg.data, wheel])

  // ---- bubbles ----
  useEffect(() => {
    if (google) {
      const g = window.google, m = gmap.current
      if (!g || !m || !gReady) return
      gmarks.current.forEach((x) => x.setMap(null)); gmarks.current = []
      const info = new g.maps.InfoWindow({ disableAutoPan: true })
      const bounds = new g.maps.LatLngBounds()
      for (const s of spots) {
        const scale = Math.min(36, 12 + Math.sqrt(s.n) * 3.2)
        const mk = new g.maps.Marker({
          map: m, position: { lat: s.at[0], lng: s.at[1] }, title: s.label,
          icon: { path: g.maps.SymbolPath.CIRCLE, scale, fillColor: s.light ? lightColor : color, fillOpacity: 0.92, strokeColor: '#fff', strokeWeight: 2 },
          label: { text: String(s.n), color: '#fff', fontSize: scale > 20 ? '14px' : '12px', fontWeight: '700' },
        })
        mk.addListener('mouseover', () => { info.setContent(s.tip); info.open({ map: m, anchor: mk }) })
        mk.addListener('mouseout', () => info.close())
        if (onSpotClick) mk.addListener('click', () => onSpotClick(s))
        gmarks.current.push(mk); bounds.extend({ lat: s.at[0], lng: s.at[1] })
      }
      if (spots.length > 1) m.fitBounds(bounds, 60)
      else if (spots.length === 1) { m.setCenter({ lat: spots[0].at[0], lng: spots[0].at[1] }); m.setZoom(zoomIn + 2) }
      return
    }
    const gl = llayer.current, m = lmap.current
    if (!gl || !m) return
    gl.clearLayers()
    for (const s of spots) {
      const d = Math.min(78, 26 + Math.sqrt(s.n) * 7)
      const icon = L.divIcon({
        className: '', iconSize: [d, d], iconAnchor: [d / 2, d / 2],
        html: `<div data-bub="${String(s.key).replace(/"/g, '')}" class="m4t-bub${pulse ? ' m4t-bub-pulse' : ''}" style="--bub:${s.light ? lightColor : color};width:${d}px;height:${d}px;border-radius:50%;background:${s.light ? lightColor : color};opacity:.92;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.25);color:#fff;font:700 ${d > 44 ? 14 : 12}px/${d - 4}px system-ui,sans-serif;text-align:center;cursor:pointer">${s.n}</div>`,
      })
      const mk = L.marker(s.at, { icon, riseOnHover: true }).bindTooltip(s.tip, { direction: 'top', offset: [0, -d / 2] })
      if (onSpotClick) mk.on('click', () => onSpotClick(s))
      gl.addLayer(mk)
    }
    setTimeout(() => {
      if (spots.length > 1) m.fitBounds(L.latLngBounds(spots.map((s) => s.at)), { padding: [50, 50], maxZoom: zoomIn + 1, animate: false })
      else if (spots.length === 1) m.setView(spots[0].at, zoomIn + 2, { animate: false })
    }, 30)
  }, [spots, google, gReady, lReady, fitKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- day and night ----
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!dayNight) return
    const t = window.setInterval(() => setTick((x) => x + 1), 60_000)
    return () => window.clearInterval(t)
  }, [dayNight])
  useEffect(() => {
    if (!dayNight) return
    const now = new Date(), night = nightPolygon(now), sun = sunPosition(now)
    if (google) {
      const g = window.google, m = gmap.current
      if (!g || !m || !gReady) return
      const poly = new g.maps.Polygon({ map: m, paths: night.map(([lat, lng]) => ({ lat, lng })), fillColor: NIGHT.fill, fillOpacity: NIGHT.opacity, strokeWeight: 0, clickable: false, zIndex: 0 })
      const sunMk = new g.maps.Marker({ map: m, position: { lat: sun.lat, lng: sun.lng }, clickable: false, title: 'Sun overhead now', zIndex: 1,
        icon: { path: g.maps.SymbolPath.CIRCLE, scale: 9, fillColor: '#fbbf24', fillOpacity: 1, strokeColor: '#fde68a', strokeWeight: 6, strokeOpacity: 0.55 } })
      return () => { poly.setMap(null); sunMk.setMap(null) }
    }
    const m = lmap.current
    if (!m || !lReady) return
    const layer = L.layerGroup([
      L.polygon(night, { stroke: false, fillColor: NIGHT.fill, fillOpacity: NIGHT.opacity, interactive: false }),
      L.marker([sun.lat, sun.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="m4t-sun" title="Sun overhead now"></div>' }) }),
    ]).addTo(m)
    return () => { layer.remove() }
  }, [dayNight, tick, google, gReady, lReady])

  // ---- focus: fly to one spot and light it up; back to all spots when cleared ----
  const focusedOnce = useRef(false)
  useEffect(() => {
    const target = focusKey ? spots.find((s) => s.key === focusKey) : null
    if (!target && !focusedOnce.current) return
    focusedOnce.current = !!target
    const anim = !reduceMotion()
    if (google) {
      const g = window.google, m = gmap.current
      if (!g || !m || !gReady) return
      gmarks.current.forEach((mk) => mk.setAnimation(mk.getTitle() === target?.label ? g.maps.Animation.BOUNCE : null))
      if (target) { m.panTo({ lat: target.at[0], lng: target.at[1] }); m.setZoom(Math.max(zoomIn + 2, 4)) }
      else if (spots.length > 1) { const b = new g.maps.LatLngBounds(); spots.forEach((s) => b.extend({ lat: s.at[0], lng: s.at[1] })); m.fitBounds(b, 60) }
      return
    }
    const m = lmap.current
    if (!m || !lReady) return
    el.current?.querySelectorAll<HTMLElement>('[data-bub]').forEach((d) => d.classList.toggle('m4t-bub-focus', !!target && d.dataset.bub === String(target.key)))
    if (target) m.flyTo(target.at, Math.max(zoomIn + 2, 4), { animate: anim, duration: 0.8 })
    else if (spots.length > 1) m.flyToBounds(L.latLngBounds(spots.map((s) => s.at)), { padding: [50, 50], maxZoom: zoomIn + 1, animate: anim, duration: 0.8 })
  }, [focusKey]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div key={google ? 'g' : 'o'} ref={el} className="size-full" />
}

/** A listing's location: a Google map with a pin (Google's embed map, no charge per view) or OpenStreetMap. */
export function LocationMap({ lat, lng, title }: { lat: number; lng: number; title?: string }) {
  const cfg = useMapsConfig()
  if (!cfg.isFetched && !cfg.isError) return <div className="h-64 w-full rounded-lg border border-line bg-paper" />
  const src = cfg.data?.google && cfg.data.browserKey
    ? `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(cfg.data.browserKey)}&q=${lat},${lng}&zoom=15`
    : `https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.01},${lat - 0.006},${lng + 0.01},${lat + 0.006}&layer=mapnik&marker=${lat},${lng}`
  return <iframe title={title ?? 'Map'} className="h-64 w-full rounded-lg border border-line" loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen src={src} />
}
