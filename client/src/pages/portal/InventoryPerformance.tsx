import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChartLine, CheckCircle2, TrendingUp } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import type { InventoryPerformance as Perf } from '../../lib/types'
import { Badge, Card, ErrorNote, Spinner, cx } from '../../components/ui'
import { InvHero, InvTabs } from '../../components/InventoryChrome'
import { AXIS } from '../../lib/dateFormat'

// Chart colours: categorical slots 1 & 2 of the validated palette (blue = revenue / sales, orange = cost / break-even).
const C = { revenue: '#2a78d6', cost: '#e8930c', grid: '#e7e4de', axis: '#8a8984', ink: '#52514e', stock: '#a8a69f' }

/** 8900 → 8.9k, 125000 → 1.25L, 12500000 → 1.25Cr (Indian style for axis labels) */
const compact = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  if (a >= 1e7) return `${s}${+(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}${+(a / 1e5).toFixed(2)}L`
  if (a >= 1e3) return `${s}${+(a / 1e3).toFixed(1)}k`
  return `${s}${Math.round(a)}`
}

function niceTicks(max: number, count = 4) {
  if (max <= 0) return [0, 1]
  const raw = max / count, mag = 10 ** Math.floor(Math.log10(raw)), norm = raw / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  const out: number[] = []
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v)
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step)
  return out
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

const UNIT_PLURAL = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

export default function InventoryPerformance() {
  const { id } = useParams()
  const { data: p, isLoading, error } = useQuery({ queryKey: ['performance', id], queryFn: () => api.get<Perf>(`/inventory/${id}/performance`) })

  if (isLoading) return <Spinner />
  if (!p) return <ErrorNote error={error} />
  const m = (v: number | null | undefined) => money(v, p.currency)

  return (
    <>
      <InvHero eyebrow="Sales, stock and break-even" title={p.title} Icon={ChartLine} />
      <InvTabs listingId={p.id} rates={p.useRateCalendar && !p.isResale} />

      <OutlookBanner p={p} />

      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Stock left" value={p.isResale ? `${p.availableUnits}` : `${p.availableUnits} / ${p.totalUnits}`}
          hint={p.isResale ? `${p.unit}s at your supplier` : p.lowStockLevel > 0 ? `Alert at ${p.lowStockLevel}${p.useRateCalendar ? ' per date' : ''}` : 'Alerts off'}
          badge={p.lowStock ? <Badge tone={p.availableUnits === 0 ? 'red' : 'amber'}><AlertTriangle className="size-3" /> {p.availableUnits === 0 ? 'Sold out' : 'Low'}</Badge> : null} />
        <Tile label="Sold" value={UNIT_PLURAL(p.soldUnits, p.unit)} hint={p.heldUnits ? `+ ${p.heldUnits} on hold (pending)` : `${p.salesPerDay}/day average`} />
        <Tile label="Revenue" value={m(p.revenue)} hint={p.pendingRevenue ? `+ ${m(p.pendingRevenue)} pending` : `Avg ${m(p.avgSellPrice)} / ${p.unit}${p.avgIsEstimate ? ' (est.)' : ''}`} />
        {p.isResale
          ? <Tile label="Margin earned" value={m(p.profit)} hint={`Paid suppliers ${m(p.resaleCost)}`} tone={(p.profit ?? 0) >= 0 ? 'good' : 'bad'} />
          : p.totalCost != null
            ? <Tile label={(p.profit ?? 0) >= 0 ? 'Profit so far' : 'Still to recover'} value={m(Math.abs(p.profit ?? 0))}
                hint={`Cost ${m(p.totalCost)} (${m(p.purchaseCost)} × ${p.totalUnits})`} tone={(p.profit ?? 0) >= 0 ? 'good' : 'bad'} />
            : <Tile label="Profit so far" value="—" hint={<Link to={`/app/inventory/${p.id}`} className="font-semibold text-brand underline">Add purchase cost</Link>} />}
      </div>

      {!p.isResale && <StockBar p={p} />}

      {!p.isResale && p.totalCost != null && p.totalUnits > 0 && (
        <Card className="mt-5" title="Break-even chart">
          <BreakEvenChart p={p} />
        </Card>
      )}

      <Card className="mt-5" title="Sales pace">
        <PaceChart p={p} />
      </Card>

      {!!p.dates?.length && <DatePnlCard p={p} />}

      {p.lowStockDates.length > 0 && (
        <Card className="mt-5" title={<span className="flex items-center gap-2"><AlertTriangle className="size-4 text-amber-600" /> Dates running short</span>}>
          <div className="flex flex-wrap gap-2">
            {p.lowStockDates.map((d) => (
              <span key={d.date} className={cx('rounded-lg border px-3 py-1.5 text-sm', d.available === 0 ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900')}>
                {date(d.date)} · {d.available === 0 ? 'sold out' : `${d.available}/${d.total} left`}
              </span>
            ))}
          </div>
        </Card>
      )}
    </>
  )
}

function Tile({ label, value, hint, badge, tone }: { label: string; value: ReactNode; hint?: ReactNode; badge?: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</p>
        {badge}
      </div>
      <p className={cx('mt-1 text-2xl font-bold tabular-nums', tone === 'good' && 'text-emerald-700', tone === 'bad' && 'text-red-700')}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  )
}

function OutlookBanner({ p }: { p: Perf }) {
  const m = (v: number | null | undefined) => money(v, p.currency)
  const toGo = Math.max(0, (p.breakEvenUnits ?? 0) - p.soldUnits)
  const days = p.daysLeft != null ? ` in ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'}` : ''
  const map: Record<Perf['outlook'], { tone: 'green' | 'amber' | 'brand'; title: string; text: ReactNode }> = {
    reached: { tone: 'green', title: 'Break-even reached', text: <>You have recovered your cost and are {m(p.profit)} in profit. Every further sale adds about {m(p.avgSellPrice)}.</> },
    'on-track': { tone: 'brand', title: `On track: ${UNIT_PLURAL(toGo, p.unit)} more to break even`, text: <>At your current pace ({p.salesPerDay}/day) you should sell about {p.projectedUnits} of {p.totalUnits}{days}. Break-even is at {p.breakEvenUnits}.</> },
    'at-risk': { tone: 'amber', title: `At risk: ${UNIT_PLURAL(toGo, p.unit)} still needed${days}`, text: <>At {p.salesPerDay}/day you are heading for about {p.projectedUnits} sold, short of the {p.breakEvenUnits} needed. Consider a lower price, sharing it with more agents or the network, or allowing resale.</> },
    cannot: { tone: 'amber', title: "This price can't recover the cost", text: <>Even if all {p.totalUnits} sell at the average {m(p.avgSellPrice)}, you'd end {m(Math.abs(p.projectedProfit ?? 0))} short. Your cost is {m(p.purchaseCost)} per {p.unit}.</> },
    'no-sales': { tone: (p.daysLeft ?? 99) < 7 ? 'amber' : 'brand', title: 'No sales yet', text: <>At the open price of {m(p.avgSellPrice)} you need to sell {p.breakEvenUnits} of {p.totalUnits} to break even{days ? ` (${p.daysLeft} days left)` : ''}.</> },
    'no-cost': { tone: 'brand', title: 'Add your purchase cost to see break-even', text: <>Enter what you paid per {p.unit} on the <Link to={`/app/inventory/${p.id}`} className="font-semibold underline">edit screen</Link>. It stays private to you.</> },
    resale: { tone: 'brand', title: 'Resale listing: no upfront cost', text: <>You buy from your supplier only when you sell, so there's nothing to break even. Your margin is the difference between what your buyers pay and your supplier's price.</> },
  }
  const o = map[p.outlook]
  const Icon = o.tone === 'green' ? CheckCircle2 : o.tone === 'amber' ? AlertTriangle : TrendingUp
  return (
    <div className={cx('flex gap-3 rounded-xl border p-4',
      o.tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : o.tone === 'amber' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-brand/20 bg-brand-light text-ink')}>
      <Icon className="mt-0.5 size-5 shrink-0" />
      <div><p className="font-semibold">{o.title}</p><p className="mt-0.5 text-sm">{o.text}</p></div>
    </div>
  )
}

function StockBar({ p }: { p: Perf }) {
  if (p.totalUnits <= 0) return null
  const pct = (n: number) => `${(n / p.totalUnits) * 100}%`
  const other = Math.max(0, p.totalUnits - p.soldUnits - p.heldUnits - p.availableUnits) // past or closed dates
  return (
    <Card className="mt-5" title="Stock">
      <div className="relative flex h-4 gap-0.5 overflow-hidden rounded-full bg-paper">
        <div style={{ width: pct(p.soldUnits), background: C.revenue }} title={`Sold: ${p.soldUnits}`} />
        <div style={{ width: pct(p.heldUnits), background: '#9cc0ea' }} title={`On hold: ${p.heldUnits}`} />
        <div style={{ width: pct(p.availableUnits) }} className={cx(p.lowStock ? 'bg-amber-200' : 'bg-line')} title={`Available: ${p.availableUnits}`} />
        {other > 0 && <div style={{ width: pct(other) }} className="bg-gray-100" title={`Past or closed dates: ${other}`} />}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <Legend color={C.revenue}>Sold {p.soldUnits}</Legend>
        <Legend color="#9cc0ea">On hold {p.heldUnits}</Legend>
        <Legend className={p.lowStock ? 'bg-amber-200' : 'bg-line'}>Available {p.availableUnits}</Legend>
        {other > 0 && <Legend className="bg-gray-100">Past / closed dates {other}</Legend>}
        {!p.useRateCalendar && p.lowStockLevel > 0 && <span>Low-stock alert at {p.lowStockLevel} left</span>}
      </div>
    </Card>
  )
}

function Legend({ color, className, dashed, children }: { color?: string; className?: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {dashed ? <svg width="16" height="4"><line x1="0" y1="2" x2="16" y2="2" stroke={color} strokeWidth="2" strokeDasharray="4 3" /></svg>
        : <span className={cx('inline-block size-2.5 rounded-sm', className)} style={color ? { background: color } : undefined} />}
      {children}
    </span>
  )
}

/** Tooltip box positioned inside the chart container. */
function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(8, x + 12), width - 200)
  return <div className="pointer-events-none absolute z-10 w-48 rounded-lg border border-line bg-white p-2.5 text-xs shadow-lg" style={{ left, top: Math.max(0, y - 10) }}>{children}</div>
}

const PAD = { l: 52, r: 16, t: 16, b: 36 }
const H = 280

/** Classic break-even chart: units sold on X, money on Y. Revenue rises with each sale; the block cost is fixed. */
function BreakEvenChart({ p }: { p: Perf }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const total = p.totalUnits, cost = p.totalCost ?? 0, avg = p.avgSellPrice
  const maxY = Math.max(cost, avg * total) * 1.05
  const yt = niceTicks(maxY)
  const iw = w - PAD.l - PAD.r, ih = H - PAD.t - PAD.b
  const x = (u: number) => PAD.l + (u / total) * iw
  const y = (v: number) => PAD.t + ih - (v / yt[yt.length - 1]) * ih
  const xt = niceTicks(total, Math.min(6, total)).filter((v) => v <= total && Number.isInteger(v))
  const be = p.breakEvenUnits
  const beExact = avg > 0 ? cost / avg : null

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const u = Math.round(((e.clientX - r.left - PAD.l) / iw) * total)
    setHover(Math.min(total, Math.max(0, u)))
  }
  const hv = hover != null ? { rev: hover * avg, profit: hover * avg - cost } : null

  return (
    <div ref={ref} className="relative">
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <Legend color={C.revenue}>Revenue ({money(avg, p.currency)} avg / {p.unit}{p.avgIsEstimate ? ', estimated' : ''})</Legend>
        <Legend color={C.cost}>Total cost of the block ({money(cost, p.currency)})</Legend>
      </div>
      <svg width={w} height={H} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
        aria-label={`Break-even chart: cost ${money(cost, p.currency)}, break-even at ${be ?? 'n/a'} of ${total} ${p.unit}s, ${p.soldUnits} sold.`}>
        {yt.map((v) => <g key={v}><line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} stroke={C.grid} /><text x={PAD.l - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill={C.axis}>{compact(v)}</text></g>)}
        {xt.map((v) => <text key={v} x={x(v)} y={H - PAD.b + 16} textAnchor="middle" fontSize="11" fill={C.axis}>{v}</text>)}
        <text x={PAD.l + iw / 2} y={H - 4} textAnchor="middle" fontSize="11" fill={C.ink}>{p.unit}s sold</text>

        {/* Profit zone after break-even, loss zone before it (subtle) */}
        {beExact != null && beExact < total && <polygon points={`${x(beExact)},${y(cost)} ${x(total)},${y(avg * total)} ${x(total)},${y(cost)}`} fill={C.revenue} opacity="0.08" />}
        {beExact != null && <polygon points={`${x(0)},${y(0)} ${x(0)},${y(cost)} ${x(Math.min(beExact, total))},${y(cost)} ${x(Math.min(beExact, total))},${y(Math.min(beExact, total) * avg)}`} fill={C.cost} opacity="0.07" />}

        <line x1={x(0)} y1={y(cost)} x2={x(total)} y2={y(cost)} stroke={C.cost} strokeWidth="2" />
        <line x1={x(0)} y1={y(0)} x2={x(total)} y2={y(avg * total)} stroke={C.revenue} strokeWidth="2" />

        {be != null && be <= total && (
          <g>
            <line x1={x(beExact!)} x2={x(beExact!)} y1={PAD.t} y2={PAD.t + ih} stroke={C.ink} strokeDasharray="4 4" strokeWidth="1" />
            <text x={x(beExact!) + (x(beExact!) > w - 140 ? -6 : 6)} y={PAD.t + 10} textAnchor={x(beExact!) > w - 140 ? 'end' : 'start'} fontSize="11" fontWeight="600" fill={C.ink}>Break-even: {be} {p.unit}s</text>
          </g>
        )}
        {/* You are here */}
        <circle cx={x(p.soldUnits)} cy={y(p.soldUnits * avg)} r="6" fill={C.revenue} stroke="#fff" strokeWidth="2" />
        <text x={x(p.soldUnits)} y={y(p.soldUnits * avg) + 20} textAnchor={p.soldUnits > total * 0.85 ? 'end' : p.soldUnits < total * 0.1 ? 'start' : 'middle'} fontSize="11" fontWeight="600" fill={C.ink}>Sold {p.soldUnits}</text>

        {hover != null && <g>
          <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke={C.axis} strokeWidth="1" />
          <circle cx={x(hover)} cy={y(hover * avg)} r="4" fill={C.revenue} stroke="#fff" strokeWidth="2" />
          <circle cx={x(hover)} cy={y(cost)} r="4" fill={C.cost} stroke="#fff" strokeWidth="2" />
        </g>}
      </svg>
      {hover != null && hv && (
        <Tip x={x(hover)} y={PAD.t} width={w}>
          <p className="mb-1 font-semibold">{UNIT_PLURAL(hover, p.unit)} sold</p>
          <TipRow color={C.revenue} label="Revenue" value={money(hv.rev, p.currency)} />
          <TipRow color={C.cost} label="Cost" value={money(cost, p.currency)} />
          <p className={cx('mt-1 border-t border-line pt-1 font-semibold', hv.profit >= 0 ? 'text-emerald-700' : 'text-red-700')}>{hv.profit >= 0 ? 'Profit' : 'Loss'} {money(Math.abs(hv.profit), p.currency)}</p>
        </Tip>
      )}
      <details className="mt-2 text-xs text-muted">
        <summary className="cursor-pointer">Show as table</summary>
        <table className="mt-2 w-full max-w-md text-left tabular-nums">
          <thead><tr><th>{p.unit}s sold</th><th className="text-right">Revenue</th><th className="text-right">Profit / loss</th></tr></thead>
          <tbody>{Array.from(new Set([0, Math.round(total / 4), Math.round(total / 2), p.soldUnits, be ?? 0, Math.round((total * 3) / 4), total])).filter((u) => u <= total).sort((a, b) => a - b).map((u) => (
            <tr key={u} className={cx(u === p.soldUnits && 'font-semibold text-ink')}><td>{u}{u === p.soldUnits ? ' (now)' : u === be ? ' (break-even)' : ''}</td><td className="text-right">{money(u * avg, p.currency)}</td><td className="text-right">{money(u * avg - cost, p.currency)}</td></tr>
          ))}</tbody>
        </table>
      </details>
    </div>
  )
}

function TipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return <p className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-muted"><span className="inline-block size-2 rounded-full" style={{ background: color }} />{label}</span><span className="font-semibold tabular-nums">{value}</span></p>
}

/** Cumulative units sold over time, with the break-even target and a projection to the sale end. */
function PaceChart({ p }: { p: Perf }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const day = 86400000
  const start = new Date(p.timeline[0]?.date ?? p.createdAt).getTime()
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime()
  const endDate = p.daysLeft != null ? today + p.daysLeft * day : today
  const end = Math.max(endDate, today, start + day)
  const pts = useMemo(() => {
    const list = p.timeline.map((t) => ({ t: new Date(t.date.slice(0, 10)).getTime(), units: t.units, revenue: t.revenue }))
    const last = list[list.length - 1]
    if (last && last.t < today) list.push({ t: today, units: last.units, revenue: last.revenue })
    return list
  }, [p.timeline, today])

  const target = p.breakEvenUnits ?? null
  const projected = p.projectedUnits ?? null
  const maxY = Math.max(p.isResale ? 1 : p.totalUnits, p.soldUnits, target ?? 0, 1)
  const yt = niceTicks(maxY).filter((v, i, a) => Number.isInteger(v) || i === a.length - 1)
  const iw = w - PAD.l - PAD.r, ih = H - PAD.t - PAD.b
  const x = (t: number) => PAD.l + ((t - start) / (end - start)) * iw
  const y = (v: number) => PAD.t + ih - (v / yt[yt.length - 1]) * ih

  // Step line: units jump on each sale date
  let d = ''
  pts.forEach((pt, i) => { d += i === 0 ? `M${x(pt.t)},${y(pt.units)}` : `H${x(pt.t)}V${y(pt.units)}` })
  const lastUnits = pts[pts.length - 1]?.units ?? 0

  const months = useMemo(() => {
    const out: number[] = []; const n = Math.max(2, Math.min(6, Math.floor(iw / 90)))
    for (let i = 0; i <= n; i++) out.push(start + ((end - start) * i) / n)
    return out
  }, [start, end, iw])

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const t = start + ((e.clientX - r.left - PAD.l) / iw) * (end - start)
    let best = 0
    pts.forEach((pt, i) => { if (Math.abs(pt.t - t) < Math.abs(pts[best].t - t)) best = i })
    setHover(best)
  }
  const fmt = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...AXIS })
  const hp = hover != null ? pts[hover] : null

  return (
    <div ref={ref} className="relative">
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <Legend color={C.revenue}>{p.unit}s sold (cumulative)</Legend>
        {projected != null && endDate > today && <Legend color={C.revenue} dashed>Projection at {p.salesPerDay}/day</Legend>}
        {target != null && <Legend color={C.cost} dashed>Break-even ({target})</Legend>}
        {!p.isResale && <Legend color={C.stock} dashed>Total stock ({p.totalUnits})</Legend>}
      </div>
      <svg width={w} height={H} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`Sales pace: ${p.soldUnits} ${p.unit}s sold so far.`}>
        {yt.map((v) => <g key={v}><line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} stroke={C.grid} /><text x={PAD.l - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill={C.axis}>{v}</text></g>)}
        {months.map((t) => <text key={t} x={x(t)} y={H - PAD.b + 16} textAnchor="middle" fontSize="11" fill={C.axis}>{fmt(t)}</text>)}

        {!p.isResale && <line x1={PAD.l} x2={w - PAD.r} y1={y(p.totalUnits)} y2={y(p.totalUnits)} stroke={C.stock} strokeWidth="1.5" strokeDasharray="4 4" />}
        {target != null && <line x1={PAD.l} x2={w - PAD.r} y1={y(target)} y2={y(target)} stroke={C.cost} strokeWidth="2" strokeDasharray="6 4" />}

        {/* Today marker and sale end */}
        <line x1={x(today)} x2={x(today)} y1={PAD.t} y2={PAD.t + ih} stroke={C.axis} strokeWidth="1" strokeDasharray="2 3" />
        <text x={x(today) - 4} y={PAD.t + 10} textAnchor="end" fontSize="11" fill={C.ink}>Today</text>
        {endDate > today && <text x={w - PAD.r} y={PAD.t + ih - 6} textAnchor="end" fontSize="11" fill={C.ink}>{p.useRateCalendar ? 'Last date' : 'Departure'} {fmt(endDate)}</text>}

        {projected != null && endDate > today && <line x1={x(today)} y1={y(lastUnits)} x2={x(endDate)} y2={y(projected)} stroke={C.revenue} strokeWidth="2" strokeDasharray="5 4" opacity="0.8" />}
        <path d={d} fill="none" stroke={C.revenue} strokeWidth="2" strokeLinejoin="round" />
        {pts.length > 0 && <circle cx={x(pts[pts.length - 1].t)} cy={y(lastUnits)} r="5" fill={C.revenue} stroke="#fff" strokeWidth="2" />}

        {hp && <g>
          <line x1={x(hp.t)} x2={x(hp.t)} y1={PAD.t} y2={PAD.t + ih} stroke={C.axis} strokeWidth="1" />
          <circle cx={x(hp.t)} cy={y(hp.units)} r="4" fill={C.revenue} stroke="#fff" strokeWidth="2" />
        </g>}
      </svg>
      {hp && (
        <Tip x={x(hp.t)} y={PAD.t} width={w}>
          <p className="mb-1 font-semibold">{new Date(hp.t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
          <TipRow color={C.revenue} label={`${p.unit}s sold`} value={String(hp.units)} />
          <TipRow color={C.revenue} label="Revenue" value={money(hp.revenue, p.currency)} />
          {target != null && <p className="mt-1 border-t border-line pt-1 text-muted">{hp.units >= target ? 'Past break-even' : `${target - hp.units} to break-even`}</p>}
        </Tip>
      )}
      {p.soldUnits === 0 && <p className="mt-2 text-sm text-muted">No confirmed sales yet.</p>}
    </div>
  )
}

/** Profit and break-even per date (owner, 25 Nov 2026: per-date and per-fare-bucket buying cost and PNR, "then only P&L will calculate and break even"). */
function DatePnlCard({ p }: { p: Perf }) {
  const m = (v?: number | null) => (v == null ? '—' : money(v, p.currency))
  const rows = p.dates ?? []
  const withCost = rows.some((r) => r.cost != null)
  return (
    <Card className="mt-5" title="Profit and break-even by date">
      {!withCost && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Add your buying cost (per date, or per fare bucket) in the Rate calendar to see profit and break-even here.</p>}
      <div className="table-wrap" data-date-pnl>
        <table className="table">
          <thead><tr><th>Date</th><th className="text-right">{p.unit}s</th><th className="text-right">Sold</th><th className="text-right">Revenue</th><th className="text-right">Cost</th><th className="text-right">Profit</th><th className="text-right">Break-even</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const toGo = r.breakEvenUnits != null ? Math.max(0, r.breakEvenUnits - r.sold) : null
              return (
                <tr key={r.date}>
                  <td className="whitespace-nowrap">{date(r.date)}</td>
                  <td className="text-right tabular-nums">{r.units}</td>
                  <td className="text-right tabular-nums">{r.sold}{r.held > 0 && <span className="text-xs text-muted"> +{r.held} held</span>}</td>
                  <td className="text-right tabular-nums">{m(r.revenue)}</td>
                  <td className="text-right tabular-nums">{m(r.cost)}</td>
                  <td className={cx('text-right font-semibold tabular-nums', r.profit == null ? '' : r.profit >= 0 ? 'text-emerald-700' : 'text-red-700')}>{m(r.profit)}</td>
                  <td className="text-right text-xs whitespace-nowrap">{r.breakEvenUnits == null ? '—' : toGo === 0 ? <Badge tone="green">Reached</Badge> : <>{r.breakEvenUnits} {p.unit}s · {toGo} to go</>}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot><tr className="font-semibold"><td>Total</td><td className="text-right">{rows.reduce((n, r) => n + r.units, 0)}</td><td className="text-right">{rows.reduce((n, r) => n + r.sold, 0)}</td>
            <td className="text-right">{m(rows.reduce((n, r) => n + r.revenue, 0))}</td><td className="text-right">{withCost ? m(rows.reduce((n, r) => n + (r.cost ?? 0), 0)) : '—'}</td>
            <td className="text-right">{withCost ? m(rows.reduce((n, r) => n + (r.profit ?? 0), 0)) : '—'}</td><td /></tr></tfoot>
        </table>
      </div>
    </Card>
  )
}
