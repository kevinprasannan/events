import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { removeMap } from '../lib/leafletSafe'
import 'leaflet/dist/leaflet.css'
import { Maximize2 } from 'lucide-react'
import { placeOf, type Place } from '../lib/geo'
import { PLAN_NAMES } from '../lib/format'
import { PLAN_ORDER, type PlanTier } from '../lib/types'
import { Button, Card } from './ui'

export interface MapAgency { id: number; plan: PlanTier; market: string; city: string }
export interface MapLink { seller: number; buyer: number; kind: 'Handshake' | 'MyAgent'; status: 'Accepted' | 'Pending' }

interface Spot { place: Place; agencies: number; connected: number; plans: Partial<Record<PlanTier, number>>; within: number; out: number }
interface Route { a: Place; b: Place; total: number; handshake: number; myAgent: number; pending: number }

const BUBBLE = '#1d6a9e'
const BUBBLE_OTHER = '#7fb5dc'
const ROUTE = '#f29f05'
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** A gentle curve between two places (so routes don't overlap the straight lines of other routes). */
function arc(a: [number, number], b: [number, number]): [number, number][] {
  const [x1, y1] = [a[1], a[0]], [x2, y2] = [b[1], b[0]]
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1
  const cx = mx - dy * 0.2, cy = my + dx * 0.2
  return Array.from({ length: 33 }, (_, i) => {
    const t = i / 32, u = 1 - t
    return [u * u * y1 + 2 * u * t * cy + t * t * y2, u * u * x1 + 2 * u * t * cx + t * t * x2]
  })
}

/** Admin network on a world map: how many agencies in each city and how many connections between cities. Counts only, no names. */
export function NetworkWorldMap({ agencies, links, tall }: { agencies: MapAgency[]; links: MapLink[]; tall: boolean }) {
  const { spots, routes } = useMemo(() => {
    const where = new Map(agencies.map((a) => [a.id, placeOf(a.city, a.market)]))
    const spots = new Map<string, Spot>()
    const spot = (p: Place) => { if (!spots.has(p.key)) spots.set(p.key, { place: p, agencies: 0, connected: 0, plans: {}, within: 0, out: 0 }); return spots.get(p.key)! }
    for (const a of agencies) { const s = spot(where.get(a.id)!); s.agencies++; s.plans[a.plan] = (s.plans[a.plan] ?? 0) + 1 }
    const linked = new Set<number>()
    const routes = new Map<string, Route>()
    for (const l of links) {
      const pa = where.get(l.seller), pb = where.get(l.buyer)
      if (!pa || !pb) continue
      if (l.status === 'Accepted') { linked.add(l.seller); linked.add(l.buyer) }
      if (pa.key === pb.key) { spot(pa).within++; continue }
      spot(pa).out++; spot(pb).out++
      const [x, y] = [pa, pb].sort((m, n) => m.key.localeCompare(n.key))
      const k = `${x.key}|${y.key}`
      if (!routes.has(k)) routes.set(k, { a: x, b: y, total: 0, handshake: 0, myAgent: 0, pending: 0 })
      const r = routes.get(k)!
      r.total++
      if (l.status === 'Pending') r.pending++; else if (l.kind === 'Handshake') r.handshake++; else r.myAgent++
    }
    for (const a of agencies) if (linked.has(a.id)) spot(where.get(a.id)!).connected++
    return { spots: [...spots.values()].sort((m, n) => n.agencies - m.agencies), routes: [...routes.values()] }
  }, [agencies, links])

  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const [zoom, setZoom] = useState(3)
  const fit = () => {
    if (!map.current || !spots.length) return
    if (spots.length === 1) { map.current.setView(spots[0].place.at, 6); return }
    map.current.fitBounds(L.latLngBounds(spots.map((s) => s.place.at)), { padding: [60, 60], maxZoom: 7 })
  }

  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { worldCopyJump: true, minZoom: 2, zoomControl: true, attributionControl: true }).setView([22, 60], 3)
    // OpenStreetMap's free map tiles (no key). Switch to Google Maps later if the owner gets a Maps API key.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, className: 'm4t-map-tiles',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m)
    map.current = m; layer.current = L.layerGroup().addTo(m)
    m.on('zoomend', () => setZoom(m.getZoom()))
    return () => { removeMap(m); map.current = null; layer.current = null }
  }, [])

  useEffect(() => { setTimeout(() => { map.current?.invalidateSize(); fit() }, 50) }, [tall]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    const maxRoute = Math.max(1, ...routes.map((r) => r.total))
    for (const r of routes) {
      const line = L.polyline(arc(r.a.at, r.b.at), {
        color: ROUTE, weight: 1.5 + (r.total / maxRoute) * 5, opacity: r.pending === r.total ? 0.55 : 0.8, dashArray: r.pending === r.total ? '6 6' : undefined, lineCap: 'round',
      })
      line.bindTooltip(`<b>${esc(r.a.label)} ↔ ${esc(r.b.label)}</b><br>${r.total} connection${r.total === 1 ? '' : 's'}` +
        `${r.handshake ? ` · ${r.handshake} handshake` : ''}${r.myAgent ? ` · ${r.myAgent} my agent` : ''}${r.pending ? ` · ${r.pending} pending` : ''}`, { sticky: true })
      g.addLayer(line)
    }
    // Bubbles: places that would overlap at this zoom are merged into one bubble with the total (zoom in to split them).
    const m = map.current!
    const size = (n: number) => Math.min(72, 24 + Math.sqrt(n) * 9)
    const groups: { spots: Spot[]; pt: L.Point; n: number }[] = []
    for (const sp of spots) {
      const pt = m.latLngToLayerPoint(sp.place.at)
      const near = groups.find((g2) => g2.pt.distanceTo(pt) < (size(g2.n) + size(sp.agencies)) / 2 + 2)
      if (near) { near.spots.push(sp); near.n += sp.agencies } else groups.push({ spots: [sp], pt, n: sp.agencies })
    }
    for (const grp of groups) {
      const one = grp.spots.length === 1 ? grp.spots[0] : null
      const d = size(grp.n)
      const known = grp.spots.some((x) => x.place.known)
      const at: [number, number] = one ? one.place.at
        : [grp.spots.reduce((t, x) => t + x.place.at[0] * x.agencies, 0) / grp.n, grp.spots.reduce((t, x) => t + x.place.at[1] * x.agencies, 0) / grp.n]
      const icon = L.divIcon({
        className: '', iconSize: [d, d], iconAnchor: [d / 2, d / 2],
        html: `<div style="width:${d}px;height:${d}px;border-radius:50%;background:${known ? BUBBLE : BUBBLE_OTHER};opacity:.92;border:2px solid #fff;${one ? '' : 'outline:2px solid ' + BUBBLE + '55;outline-offset:2px;'}box-shadow:0 1px 4px rgba(0,0,0,.25);color:#fff;font:700 ${d > 40 ? 14 : 12}px/${d - 4}px system-ui,sans-serif;text-align:center;cursor:pointer">${grp.n}</div>`,
      })
      let tip: string
      if (one) {
        const plans = PLAN_ORDER.filter((pl) => one.plans[pl]).map((pl) => `${one.plans[pl]} ${PLAN_NAMES[pl]}`).join(', ')
        tip = `<b>${esc(one.place.label)}</b><br>${one.agencies} agenc${one.agencies === 1 ? 'y' : 'ies'} · ${one.connected} connected<br>` +
          `<span style="color:#7b756b">${esc(plans)}</span>` +
          (one.within || one.out ? `<br>Connections: ${one.within ? `${one.within} within the city` : ''}${one.within && one.out ? ' · ' : ''}${one.out ? `${one.out} to other places` : ''}` : '')
      } else {
        const list = [...grp.spots].sort((x, y) => y.agencies - x.agencies)
        tip = `<b>${grp.n} agencies in ${list.length} places</b><br>` + list.slice(0, 8).map((x) => `${esc(x.place.label)}: ${x.agencies}`).join('<br>') +
          (list.length > 8 ? `<br>and ${list.length - 8} more` : '') + '<br><span style="color:#7b756b">Click to zoom in</span>'
      }
      const mk = L.marker(at, { icon, riseOnHover: true }).bindTooltip(tip, { direction: 'top', offset: [0, -d / 2] })
      if (!one) mk.on('click', () => m.fitBounds(L.latLngBounds(grp.spots.map((x) => x.place.at)), { padding: [80, 80], maxZoom: 9 }))
      g.addLayer(mk)
    }
  }, [spots, routes, zoom])

  useEffect(() => { fit() }, [spots.length]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={tall ? 'flex min-h-0 flex-1 flex-col gap-3' : 'space-y-3'}>
      <div className={`relative overflow-hidden rounded-xl border border-line bg-white ${tall ? 'min-h-0 flex-1' : 'h-[560px]'}`}>
        <div ref={el} className="size-full" />
        <div className="absolute top-2 right-2 z-[500]"><Button size="sm" variant="outline" className="bg-white" onClick={fit}><Maximize2 className="size-4" /> Fit</Button></div>
        <div className="absolute bottom-6 left-2 z-[500] rounded-lg border border-line bg-white/95 px-3 py-2 text-[11px] text-ink">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="flex items-center gap-1"><span className="inline-block size-3 rounded-full" style={{ background: BUBBLE }} />Agencies in the city (count)</span>
            <span className="flex items-center gap-1"><span className="inline-block size-3 rounded-full" style={{ background: BUBBLE_OTHER }} />City not on our list (by country)</span>
            <span className="flex items-center gap-1"><svg width="18" height="6"><line x1="1" y1="3" x2="17" y2="3" stroke={ROUTE} strokeWidth="3" strokeLinecap="round" /></svg>Connections between places (thicker = more)</span>
          </div>
          <p className="mt-0.5 text-muted">Counts only, no agency names · hover for details · scroll to zoom</p>
        </div>
      </div>
      {!tall && (
        <Card className="overflow-x-auto p-0" title="Places">
          <table className="table">
            <thead><tr><th>Place</th><th className="text-right">Agencies</th><th className="text-right">Connected</th><th className="text-right">Within the place</th><th className="text-right">To other places</th></tr></thead>
            <tbody>
              {spots.map((s) => (
                <tr key={s.place.key}><td>{s.place.label}</td><td className="text-right tabular-nums">{s.agencies}</td><td className="text-right tabular-nums">{s.connected}</td><td className="text-right tabular-nums">{s.within}</td><td className="text-right tabular-nums">{s.out}</td></tr>
              ))}
              {!spots.length && <tr><td colSpan={5} className="text-center text-muted">No agencies for these filters.</td></tr>}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  )
}
