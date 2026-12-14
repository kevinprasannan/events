import { WORLD_MAPS_ON } from '../../lib/products'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Expand, Globe2, Maximize2, Minimize2, Minus, Plus, Search, Table2, Waypoints } from 'lucide-react'
import { api } from '../../lib/api'
import { PLAN_NAMES } from '../../lib/format'
import { csvCell } from '../../lib/csv'
import { PLAN_ORDER, type PlanTier } from '../../lib/types'
import { Button, Card, PageHeader, Spinner, cx } from '../../components/ui'
import { NetworkWorldMap } from '../../components/NetworkWorldMap'

interface Agency { id: number; name: string; plan: PlanTier; market: string; status: string; city: string }
interface Link { seller: number; buyer: number; kind: 'Handshake' | 'MyAgent'; status: 'Accepted' | 'Pending'; credit: number }
interface SubAgent { id: number; name: string; owner: number; status: string }
interface NetworkData { agencies: Agency[]; links: Link[]; subAgents: SubAgent[] }

/** Plan = ordinal, so one hue light → dark (Basic lightest, Premium Plus API darkest). */
const PLAN_FILL: Record<PlanTier, string> = { Basic: '#c6ddee', BasicPlus: '#94bedc', Premium: '#629cc6', PremiumPlus: '#1d6a9e', PremiumPlusApi: '#204d6e' }
/** Line colours (validated for colour-blind separation): handshake orange, my agent teal; sub-agents neutral. */
const EDGE = { Handshake: '#f29f05', MyAgent: '#00928c', Sub: '#a39e95' }
const SUB_FILL = '#bdb7ad'

type Node = { key: string; id: number; kind: 'agency' | 'sub'; name: string; plan?: PlanTier; market?: string; city?: string; owner?: number; deg: number; x: number; y: number }
type Edge = { a: string; b: string; kind: 'Handshake' | 'MyAgent' | 'Sub'; pending: boolean; credit?: number }

/** A small force layout (no library): nodes push apart, links pull together. Deterministic start, so the map doesn't jump. */
function layout(nodes: Node[], edges: Edge[], spread: number) {
  const n = nodes.length
  if (!n) return
  const idx = new Map(nodes.map((d, i) => [d.key, i]))
  nodes.forEach((d, i) => { const a = i * 2.39996; const r = 30 * Math.sqrt(i + 1); d.x = Math.cos(a) * r; d.y = Math.sin(a) * r })
  const vx = new Float64Array(n), vy = new Float64Array(n)
  const L = 70 * spread, K = 2600 * spread * spread
  const iters = n > 600 ? 120 : n > 250 ? 220 : 360
  for (let t = 0; t < iters; t++) {
    const cool = 1 - t / iters
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y
      let d2 = dx * dx + dy * dy
      if (d2 < 0.01) { dx = 0.1 * (i - j); dy = 0.1; d2 = 0.02 }
      if (d2 > 250000 * spread * spread) continue
      const f = K / d2, d = Math.sqrt(d2)
      vx[i] += (dx / d) * f; vy[i] += (dy / d) * f; vx[j] -= (dx / d) * f; vy[j] -= (dy / d) * f
    }
    for (const e of edges) {
      const i = idx.get(e.a)!, j = idx.get(e.b)!
      const dx = nodes[j].x - nodes[i].x, dy = nodes[j].y - nodes[i].y
      const d = Math.sqrt(dx * dx + dy * dy) || 1
      const len = e.kind === 'Sub' ? L * 0.45 : L
      const f = (d - len) * 0.06
      vx[i] += (dx / d) * f; vy[i] += (dy / d) * f; vx[j] -= (dx / d) * f; vy[j] -= (dy / d) * f
    }
    for (let i = 0; i < n; i++) {
      vx[i] -= nodes[i].x * 0.012; vy[i] -= nodes[i].y * 0.012 // gentle pull to the middle keeps loners nearby
      const cap = 30 * cool + 1
      nodes[i].x += Math.max(-cap, Math.min(cap, vx[i] * 0.1)); nodes[i].y += Math.max(-cap, Math.min(cap, vy[i] * 0.1))
      vx[i] *= 0.5; vy[i] *= 0.5
    }
  }
}

/** Admin: who is connected with whom. View only. */
export default function AdminNetwork() {
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'network'], queryFn: () => api.get<NetworkData>('/admin/network') })
  const [market, setMarket] = useState('All')
  const [show, setShow] = useState({ Handshake: true, MyAgent: true, pending: true, subs: true, loners: false })
  const [q, setQ] = useState('')
  const [spread, setSpread] = useState(1)
  const [view, setView] = useState<'map' | 'world' | 'table'>('map')
  const [full, setFull] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null)

  // ---- build the graph from the filters ----
  const graph = useMemo(() => {
    if (!data) return { nodes: [] as Node[], edges: [] as Edge[] }
    const ag = data.agencies.filter((a) => market === 'All' || a.market === market)
    const ids = new Set(ag.map((a) => a.id))
    const edges: Edge[] = data.links
      .filter((l) => ids.has(l.seller) && ids.has(l.buyer) && show[l.kind] && (show.pending || l.status === 'Accepted'))
      .map((l) => ({ a: `a${l.seller}`, b: `a${l.buyer}`, kind: l.kind, pending: l.status === 'Pending', credit: l.credit }))
    const subs = show.subs ? data.subAgents.filter((s) => ids.has(s.owner)) : []
    subs.forEach((s) => edges.push({ a: `a${s.owner}`, b: `s${s.id}`, kind: 'Sub', pending: s.status === 'Pending' }))
    const deg = new Map<string, number>()
    edges.forEach((e) => { deg.set(e.a, (deg.get(e.a) ?? 0) + 1); deg.set(e.b, (deg.get(e.b) ?? 0) + 1) })
    const nodes: Node[] = [
      ...ag.filter((a) => show.loners || deg.has(`a${a.id}`)).map((a) => ({ key: `a${a.id}`, id: a.id, kind: 'agency' as const, name: a.name, plan: a.plan, market: a.market, city: a.city, deg: deg.get(`a${a.id}`) ?? 0, x: 0, y: 0 })),
      ...subs.map((s) => ({ key: `s${s.id}`, id: s.id, kind: 'sub' as const, name: s.name, owner: s.owner, deg: 1, x: 0, y: 0 })),
    ]
    layout(nodes, edges, spread)
    return { nodes, edges }
  }, [data, market, show, spread])

  const byKey = useMemo(() => new Map(graph.nodes.map((n) => [n.key, n])), [graph])
  const neighbours = useMemo(() => {
    if (!selected) return null
    const s = new Set([selected])
    graph.edges.forEach((e) => { if (e.a === selected) s.add(e.b); if (e.b === selected) s.add(e.a) })
    return s
  }, [selected, graph])

  // ---- view box: fit, zoom, pan ----
  const svgRef = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState({ x: -400, y: -300, w: 800, h: 600 })
  const fit = () => {
    if (!graph.nodes.length) return
    const xs = graph.nodes.map((n) => n.x), ys = graph.nodes.map((n) => n.y)
    const pad = 60, x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad
    const el = svgRef.current, ar = el ? el.clientWidth / Math.max(1, el.clientHeight) : 4 / 3
    // Keep the screen's shape: widen the box on the short side.
    if (w / h > ar) { const nh = w / ar; setBox({ x: x0, y: y0 - (nh - h) / 2, w, h: nh }) } else { const nw = h * ar; setBox({ x: x0 - (nw - w) / 2, y: y0, w: nw, h }) }
  }
  useEffect(() => { fit() }, [graph, full]) // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (k: number, cx?: number, cy?: number) => setBox((b) => {
    const px = cx ?? b.x + b.w / 2, py = cy ?? b.y + b.h / 2
    return { x: px - (px - b.x) * k, y: py - (py - b.y) * k, w: b.w * k, h: b.h * k }
  })
  const toWorld = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: box.x + ((clientX - r.left) / r.width) * box.w, y: box.y + ((clientY - r.top) / r.height) * box.h }
  }
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const p = toWorld(e.clientX, e.clientY); zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, p.x, p.y) }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const justDragged = useRef(false)
  const scaleRef = useRef(1)
  // Drag to move the map: listen on the window so a fast drag never gets lost; a click (no movement) selects.
  const startDrag = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
    const move = (ev: PointerEvent) => {
      const d = drag.current; if (!d) return
      const dx = ev.clientX - d.x, dy = ev.clientY - d.y
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true
      d.x = ev.clientX; d.y = ev.clientY
      if (d.moved) setBox((b) => ({ ...b, x: b.x - dx * scaleRef.current, y: b.y - dy * scaleRef.current }))
    }
    const up = () => { justDragged.current = !!drag.current?.moved; drag.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  // ---- search: jump to an agency ----
  useEffect(() => {
    if (q.trim().length < 2) return
    const hit = graph.nodes.find((n) => n.name.toLowerCase().includes(q.trim().toLowerCase()))
    if (hit) { setSelected(hit.key); setBox((b) => ({ x: hit.x - b.w / 2, y: hit.y - b.h / 2, w: b.w, h: b.h })) }
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading || !data) return <Spinner />

  const accepted = data.links.filter((l) => l.status === 'Accepted')
  const connectedIds = new Set(accepted.flatMap((l) => [l.seller, l.buyer]))
  const tiles = [
    ['Agencies', data.agencies.length], ['Connected', connectedIds.size], ['Handshakes', accepted.filter((l) => l.kind === 'Handshake').length],
    ['My-agent links', accepted.filter((l) => l.kind === 'MyAgent').length], ['Pending requests', data.links.length - accepted.length], ['Portal sub-agents', data.subAgents.length],
  ] as const
  const r = (n: Node) => (n.kind === 'sub' ? 4 : 7 + Math.sqrt(n.deg) * 2.6)
  const topLabels = new Set([...graph.nodes].filter((n) => n.kind === 'agency').sort((a, b) => b.deg - a.deg).slice(0, 14).map((n) => n.key))
  const scale = box.w / (svgRef.current?.clientWidth || 800) // world units per screen pixel: keeps lines and text a constant size
  scaleRef.current = scale
  const sel = selected ? byKey.get(selected) : null
  const hov = hover ? byKey.get(hover.key) : null
  const nameOf = (k: string) => byKey.get(k)?.name ?? k

  // ---- report: sellers with the most buyers, buyers with the most sellers (connected links; pending shown apart) ----
  const inMarket = new Map(data.agencies.filter((a) => market === 'All' || a.market === market).map((a) => [a.id, a]))
  const rank = (side: 'seller' | 'buyer') => {
    const m = new Map<number, RankRow>()
    const row = (id: number) => {
      const a = inMarket.get(id)!
      if (!m.has(id)) m.set(id, { id, name: a.name, plan: a.plan, market: a.market, handshake: 0, myAgent: 0, pending: 0, subs: 0, total: 0 })
      return m.get(id)!
    }
    for (const l of data.links) {
      if (!inMarket.has(l.seller) || !inMarket.has(l.buyer)) continue
      const r = row(side === 'seller' ? l.seller : l.buyer)
      if (l.status === 'Pending') r.pending++
      else if (l.kind === 'Handshake') r.handshake++
      else r.myAgent++
    }
    if (side === 'seller') for (const sa of data.subAgents) if (inMarket.has(sa.owner) && sa.status === 'Active') row(sa.owner).subs++
    return [...m.values()].map((r) => ({ ...r, total: r.handshake + r.myAgent }))
      .filter((r) => r.total > 0 || r.pending > 0 || r.subs > 0)
      .sort((a, b) => b.total - a.total || b.pending - a.pending || a.name.localeCompare(b.name))
  }
  const topSellers = rank('seller'), topBuyers = rank('buyer')
  const pick = (id: number) => {
    setView('map'); setSelected(`a${id}`)
    const hit = graph.nodes.find((n) => n.key === `a${id}`)
    if (hit) setBox((b) => ({ x: hit.x - b.w / 2, y: hit.y - b.h / 2, w: b.w, h: b.h }))
    svgRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const Toggle = ({ k, label, line }: { k: keyof typeof show; label: string; line?: { c: string; dash?: boolean } }) => (
    <button type="button" onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}
      className={cx('flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold', show[k] ? 'border-brand/40 bg-brand-light text-brand' : 'border-line text-muted line-through')}>
      {line && <svg width="18" height="6"><line x1="1" y1="3" x2="17" y2="3" stroke={line.c} strokeWidth="2" strokeDasharray={line.dash ? '3 3' : undefined} strokeLinecap="round" /></svg>}
      {label}
    </button>
  )

  return (
    <>
      <PageHeader title="Network" subtitle="Who is connected with whom: handshakes, my-agent links and portal sub-agents. View only." />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([l, v]) => <div key={l} className="rounded-xl border border-line bg-white px-4 py-3"><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold text-ink tabular-nums">{v}</p></div>)}
      </div>

      <div className={cx(full && 'fixed inset-0 z-50 flex flex-col bg-paper p-3')}>
        {/* Filters and view controls: one row */}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-line bg-white p-0.5 text-xs font-semibold">
            {['All', 'IN', 'AE', 'US'].map((m) => <button key={m} type="button" onClick={() => setMarket(m)} className={cx('rounded-md px-2.5 py-1', market === m ? 'bg-brand text-on-brand' : 'text-muted')}>{m}</button>)}
          </div>
          <Toggle k="Handshake" label="Handshake" line={{ c: EDGE.Handshake }} />
          <Toggle k="MyAgent" label="My agent" line={{ c: EDGE.MyAgent }} />
          <Toggle k="pending" label="Pending" line={{ c: '#7b756b', dash: true }} />
          <Toggle k="subs" label="Sub-agents" line={{ c: EDGE.Sub }} />
          <Toggle k="loners" label="Not connected" />
          <label className="relative ml-auto">
            <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted" />
            <input type="search" enterKeyHint="search" className="input w-48 py-1.5 pl-8 text-sm" placeholder="Find agency" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="flex rounded-lg border border-line bg-white p-0.5">
            <button type="button" title="Map" onClick={() => setView('map')} className={cx('rounded-md px-2 py-1', view === 'map' ? 'bg-brand text-on-brand' : 'text-muted')}><Waypoints className="size-4" /></button>
            {WORLD_MAPS_ON && <button type="button" title="World map: agencies per city, connections between cities" onClick={() => setView('world')} className={cx('rounded-md px-2 py-1', view === 'world' ? 'bg-brand text-on-brand' : 'text-muted')}><Globe2 className="size-4" /></button>}
            <button type="button" title="Table" onClick={() => setView('table')} className={cx('rounded-md px-2 py-1', view === 'table' ? 'bg-brand text-on-brand' : 'text-muted')}><Table2 className="size-4" /></button>
          </div>
        </div>

        {view === 'world' ? (
          <div className={cx('relative', full && 'flex min-h-0 flex-1 flex-col')}>
            <div className="mb-2 flex justify-end"><Button size="sm" variant="outline" onClick={() => setFull((f) => !f)}>{full ? 'Exit full screen' : 'Full screen'}</Button></div>
            <NetworkWorldMap tall={full}
              agencies={data.agencies.filter((a) => market === 'All' || a.market === market)}
              links={data.links.filter((l) => show[l.kind] && (show.pending || l.status === 'Accepted'))} />
          </div>
        ) : view === 'table' ? (
          <Card className="overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Seller</th><th>Buyer / sub-agent</th><th>Link</th><th>Status</th><th className="text-right">Credit limit</th></tr></thead>
              <tbody>
                {graph.edges.map((e, i) => (
                  <tr key={i}><td>{nameOf(e.a)}</td><td>{nameOf(e.b)}</td><td>{e.kind === 'Sub' ? 'Portal sub-agent' : e.kind === 'MyAgent' ? 'My agent' : 'Handshake'}</td><td>{e.pending ? 'Pending' : 'Connected'}</td><td className="text-right tabular-nums">{e.credit ? e.credit.toLocaleString() : '—'}</td></tr>
                ))}
                {!graph.edges.length && <tr><td colSpan={5} className="text-center text-muted">No connections for these filters.</td></tr>}
              </tbody>
            </table>
          </Card>
        ) : (
          <div className={cx('relative flex gap-3', full ? 'min-h-0 flex-1' : 'h-[560px]')}>
            <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl border border-line bg-white">
              <svg ref={svgRef} className="size-full cursor-grab touch-none select-none active:cursor-grabbing" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
                onPointerDown={startDrag} onClick={() => { if (!justDragged.current) setSelected(null) }}>
                {graph.edges.map((e, i) => {
                  const a = byKey.get(e.a)!, b = byKey.get(e.b)!
                  const dim = neighbours && !(neighbours.has(e.a) && neighbours.has(e.b) && (e.a === selected || e.b === selected))
                  return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={EDGE[e.kind]} strokeWidth={(e.kind === 'Sub' ? 1.2 : 2) * scale}
                    strokeDasharray={e.pending ? `${4 * scale} ${4 * scale}` : undefined} strokeLinecap="round" opacity={dim ? 0.08 : e.pending ? 0.7 : 0.85} />
                })}
                {graph.nodes.map((n) => {
                  const dim = neighbours && !neighbours.has(n.key)
                  const showLabel = !dim && (n.key === selected || n.key === hover?.key || (neighbours ? neighbours.has(n.key) : topLabels.has(n.key) && scale < 2.2))
                  return (
                    <g key={n.key} opacity={dim ? 0.15 : 1} className="cursor-pointer"
                      onPointerEnter={(e) => setHover({ key: n.key, x: e.clientX, y: e.clientY })} onPointerLeave={() => setHover(null)}
                      onClick={(e) => { e.stopPropagation(); if (!justDragged.current) setSelected(n.key === selected ? null : n.key) }}>
                      <circle cx={n.x} cy={n.y} r={(r(n) + 6) * scale} fill="transparent" />
                      <circle cx={n.x} cy={n.y} r={r(n) * scale} fill={n.kind === 'sub' ? SUB_FILL : PLAN_FILL[n.plan!]} stroke={n.key === selected ? '#1f1b16' : '#fff'} strokeWidth={2 * scale} />
                      {showLabel && <text x={n.x} y={n.y - (r(n) + 5) * scale} textAnchor="middle" fontSize={11 * scale} fontWeight={600} fill="#1f1b16" stroke="#fff" strokeWidth={3 * scale} paintOrder="stroke">{n.name}</text>}
                    </g>
                  )
                })}
                {!graph.nodes.length && <text x={box.x + box.w / 2} y={box.y + box.h / 2} textAnchor="middle" fontSize={14 * scale} fill="#7b756b">No connections for these filters.</text>}
              </svg>

              {/* Fit / stretch / zoom / full screen */}
              <div className="absolute top-2 right-2 flex flex-col gap-1">
                <Button size="sm" variant="outline" title="Fit everyone on screen" onClick={fit}><Maximize2 className="size-4" /> Fit</Button>
                <Button size="sm" variant="outline" title="Stretch: spread the dots apart" onClick={() => setSpread((s) => Math.min(3, +(s + 0.35).toFixed(2)))}><Expand className="size-4" /> Stretch</Button>
                <Button size="sm" variant="outline" title="Pull the dots closer" onClick={() => setSpread((s) => Math.max(0.5, +(s - 0.35).toFixed(2)))}><Minimize2 className="size-4" /> Closer</Button>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" title="Zoom in" onClick={() => zoom(1 / 1.3)}><Plus className="size-4" /></Button>
                  <Button size="sm" variant="outline" title="Zoom out" onClick={() => zoom(1.3)}><Minus className="size-4" /></Button>
                </div>
                <Button size="sm" variant="outline" onClick={() => setFull((f) => !f)}>{full ? 'Exit full screen' : 'Full screen'}</Button>
              </div>

              {/* Legend */}
              <div className="absolute bottom-2 left-2 rounded-lg border border-line bg-white/95 px-3 py-2 text-[11px] text-ink">
                <p className="mb-1 font-semibold text-muted">Plan</p>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {PLAN_ORDER.map((p) => <span key={p} className="flex items-center gap-1"><span className="inline-block size-2.5 rounded-full" style={{ background: PLAN_FILL[p] }} />{PLAN_NAMES[p]}</span>)}
                  <span className="flex items-center gap-1"><span className="inline-block size-2 rounded-full" style={{ background: SUB_FILL }} />Portal sub-agent</span>
                </div>
                <p className="mt-1 text-muted">Bigger dot = more connections · scroll to zoom · drag to move · click a dot to see its links</p>
              </div>

              {hov && hover && !drag.current && (
                <div className="pointer-events-none fixed z-[60] rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg" style={{ left: hover.x + 14, top: hover.y + 14 }}>
                  <p className="font-semibold text-ink">{hov.name}</p>
                  {hov.kind === 'agency'
                    ? <p className="text-muted">{PLAN_NAMES[hov.plan!]} · {hov.market}{hov.city ? ` · ${hov.city}` : ''} · {hov.deg} link{hov.deg === 1 ? '' : 's'}</p>
                    : <p className="text-muted">Portal sub-agent of {nameOf(`a${hov.owner}`)}</p>}
                </div>
              )}
            </div>

            {/* Selected agency: its links */}
            {sel && (
              <Card className="w-72 shrink-0 overflow-y-auto" title={sel.name} action={<button type="button" className="text-xs text-muted" onClick={() => setSelected(null)}>Close</button>}>
                {sel.kind === 'agency' ? <p className="mb-3 text-xs text-muted">{PLAN_NAMES[sel.plan!]} · {sel.market}{sel.city ? ` · ${sel.city}` : ''}</p> : <p className="mb-3 text-xs text-muted">Portal sub-agent of {nameOf(`a${sel.owner}`)}</p>}
                {([['Sells to', (e: Edge) => e.a === sel.key && e.kind !== 'Sub', (e: Edge) => e.b], ['Buys from', (e: Edge) => e.b === sel.key && e.kind !== 'Sub', (e: Edge) => e.a],
                  ['Portal sub-agents', (e: Edge) => e.a === sel.key && e.kind === 'Sub', (e: Edge) => e.b]] as const).map(([title, test, other]) => {
                  const list = graph.edges.filter(test)
                  if (!list.length) return null
                  return (
                    <div key={title} className="mb-3">
                      <p className="label">{title} ({list.length})</p>
                      <ul className="space-y-1 text-sm">
                        {list.map((e, i) => (
                          <li key={i} className="flex items-center gap-2">
                            <span className="inline-block h-0.5 w-3 shrink-0 rounded" style={{ background: EDGE[e.kind] }} />
                            <button type="button" className="truncate text-left hover:underline" onClick={() => setSelected(other(e))}>{nameOf(other(e))}</button>
                            <span className="ml-auto shrink-0 text-[11px] text-muted">{e.pending ? 'pending' : e.kind === 'MyAgent' ? 'my agent' : e.kind === 'Handshake' ? 'handshake' : ''}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })}
                {sel.deg === 0 && <p className="text-sm text-muted">No connections yet.</p>}
              </Card>
            )}
          </div>
        )}
      </div>

      {!full && (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <Ranking title="Sellers with the most buyers" subtitle={`Connected buyers per seller${market === 'All' ? '' : ` (${market})`}. Click a name to see it on the map.`}
            rows={topSellers} otherSide="Buyers" onPick={pick} csvName="sellers-most-buyers.csv" />
          <Ranking title="Buyers with the most sellers" subtitle={`Connected sellers per buyer${market === 'All' ? '' : ` (${market})`}. Click a name to see it on the map.`}
            rows={topBuyers} otherSide="Sellers" onPick={pick} csvName="buyers-most-sellers.csv" />
        </div>
      )}
    </>
  )
}

interface RankRow { id: number; name: string; plan: PlanTier; market: string; handshake: number; myAgent: number; pending: number; subs: number; total: number }

/** Ranked bars: one row per agency, the bar split into handshake and my-agent links (2px gap), the total at the end. */
function Ranking({ title, subtitle, rows, otherSide, onPick, csvName }: { title: string; subtitle: string; rows: RankRow[]; otherSide: string; onPick: (id: number) => void; csvName: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 10)
  const max = Math.max(1, ...rows.map((r) => r.total))
  const csv = () => {
    const lines = [['Rank', 'Agency', 'Plan', 'Market', `${otherSide} (connected)`, 'Handshake', 'My agent', 'Pending', 'Portal sub-agents'].join(',')]
    rows.forEach((r, i) => lines.push([i + 1, csvCell(r.name), PLAN_NAMES[r.plan], r.market, r.total, r.handshake, r.myAgent, r.pending, r.subs].join(',')))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = csvName; a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <Card title={title} action={<Button size="sm" variant="ghost" onClick={csv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>}>
      <p className="-mt-1 mb-3 text-xs text-muted">{subtitle}</p>
      {!rows.length ? <p className="text-sm text-muted">No connections yet.</p> : (
        <ol className="space-y-1.5">
          {shown.map((r, i) => (
            <li key={r.id}>
              <button type="button" onClick={() => onPick(r.id)} className="group grid w-full grid-cols-[1.5rem_minmax(0,14rem)_1fr] items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-paper"
                title={`${r.name}: ${r.total} ${otherSide.toLowerCase()} (${r.handshake} handshake, ${r.myAgent} my agent)${r.pending ? `, ${r.pending} pending` : ''}${r.subs ? `, ${r.subs} portal sub-agents` : ''}. Click to show on the map.`}>
                <span className="text-right text-xs font-semibold text-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 truncate text-sm font-medium text-ink group-hover:underline">
                    <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: PLAN_FILL[r.plan] }} />{r.name}
                  </span>
                  <span className="block truncate pl-4 text-[11px] text-muted">{PLAN_NAMES[r.plan]} · {r.market}{r.pending ? ` · ${r.pending} pending` : ''}{r.subs ? ` · ${r.subs} sub-agent${r.subs === 1 ? '' : 's'}` : ''}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="flex h-3.5 min-w-0 flex-1 items-center gap-[2px]">
                    {r.handshake > 0 && <span className="h-full rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(r.handshake / max) * 100}%`, background: EDGE.Handshake }} />}
                    {r.myAgent > 0 && <span className="h-full first:rounded-l-[4px] rounded-r-[4px]" style={{ width: `${(r.myAgent / max) * 100}%`, background: EDGE.MyAgent }} />}
                  </span>
                  <span className="w-6 shrink-0 text-right text-sm font-semibold text-ink tabular-nums">{r.total}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: EDGE.Handshake }} />Handshake</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: EDGE.MyAgent }} />My agent</span>
        {rows.length > 10 && <button type="button" className="ml-auto font-semibold text-brand" onClick={() => setAll((x) => !x)}>{all ? 'Top 10 only' : `Show all ${rows.length}`}</button>}
      </div>
    </Card>
  )
}
