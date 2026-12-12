import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bot, CalendarClock, Flame, TrendingDown, TrendingUp } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Spinner, cx } from '../../components/ui'

export type Level = 'Expired' | 'High' | 'Medium' | 'Fast' | 'Low'
export interface RiskRow {
  id: number; title: string; category: string; currency: string; unit: string; calendar: boolean; rateCard: boolean
  expiresOn?: string | null; daysLeft?: number | null; available: number; total: number; soldRecent: number; pacePerDay: number
  projectedSold: number; projectedUnsold: number; sellThroughPercent: number; valueAtRisk: number; costBasis: string
  level: Level; reason: string; currentPrice: number; suggestedPrice?: number | null; suggestedPercent: number; floor: number; canApply: boolean
  autoPricing: boolean; floorPrice?: number | null; maxDiscountPercent: number; allowRaise: boolean; maxRaisePercent: number; lastAutoPriceAt?: string | null
  riskyDates: { date: string; daysLeft: number; available: number; price: number }[]
  seller?: { agencyName: string; city: string } | null
}
export interface RiskReport {
  summary: { valueAtRisk: { currency: string; amount: number }[]; high: number; medium: number; low: number; fast: number; expired: number }
  rows: RiskRow[]
  settings: { autoPricingEnabled: boolean; elasticity: number; defaultMaxDiscount: number; recentDays: number }
}

export const LEVEL: Record<Level, { label: string; tone: 'red' | 'amber' | 'green' | 'blue' | 'gray' }> = {
  Expired: { label: 'Date passed, unsold', tone: 'gray' }, High: { label: 'High risk', tone: 'red' }, Medium: { label: 'Medium risk', tone: 'amber' },
  Fast: { label: 'Selling fast', tone: 'blue' }, Low: { label: 'On track', tone: 'green' },
}
// Two-part bar (projected to sell vs left unsold) using the app's validated chart pair.
const SOLD = '#2a78d6', UNSOLD = '#e8930c'

export function SummaryTiles({ r }: { r: RiskReport }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="card p-4">
        <p className="label">Money at risk</p>
        {r.summary.valueAtRisk.length ? r.summary.valueAtRisk.map((v) => <p key={v.currency} className="text-2xl font-bold text-ink">{money(v.amount, v.currency)}</p>) : <p className="text-2xl font-bold text-ink">Nothing</p>}
        <p className="text-xs text-muted">Stock likely to be left after its date</p>
      </div>
      <div className="card p-4"><p className="label">High risk</p><p className="text-2xl font-bold text-ink">{r.summary.high}</p><p className="text-xs text-muted">Listings that need action now</p></div>
      <div className="card p-4"><p className="label">Medium risk</p><p className="text-2xl font-bold text-ink">{r.summary.medium}</p><p className="text-xs text-muted">Selling slower than needed</p></div>
      <div className="card p-4"><p className="label">Selling fast</p><p className="text-2xl font-bold text-ink">{r.summary.fast}</p><p className="text-xs text-muted">Room to raise the price</p></div>
    </div>
  )
}

export function SellBar({ row }: { row: RiskRow }) {
  const sold = row.available ? (row.projectedSold / row.available) * 100 : 100
  return (
    <div title={`${row.projectedSold} likely to sell, ${row.projectedUnsold} likely left of ${row.available}`} className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-paper">
      {sold > 0 && <span style={{ width: `${sold}%`, background: SOLD }} className="rounded-full" />}
      {sold < 100 && <span style={{ width: `${100 - sold}%`, background: UNSOLD }} className="rounded-full" />}
    </div>
  )
}

export function BarLegend() {
  return (
    <p className="flex flex-wrap items-center gap-4 text-xs text-muted">
      <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full" style={{ background: SOLD }} /> Likely to sell before the date</span>
      <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full" style={{ background: UNSOLD }} /> Likely left unsold</span>
    </p>
  )
}

export default function StockRisk() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['stock-risk'], queryFn: () => api.get<RiskReport>('/stock-risk') })
  const [filter, setFilter] = useState<Level | ''>('')
  const [auto, setAuto] = useState<RiskRow | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['stock-risk'] })
  const apply = useMutation({ mutationFn: (r: RiskRow) => api.post(`/stock-risk/${r.id}/apply`, { percent: null }), onSuccess: refresh })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const rows = q.data.rows.filter((r) => !filter || r.level === filter)
  return (
    <>
      <PageHeader title="Stock risk" subtitle={`Travel stock is worth nothing after its date. This compares what's left, the days to go and how fast it's selling (last ${q.data.settings.recentDays} days), and suggests a price to sell out in time.`} />
      <div className="space-y-5">
        <SummaryTiles r={q.data} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(['', 'High', 'Medium', 'Fast', 'Low', 'Expired'] as const).map((l) => (
              <button key={l} onClick={() => setFilter(l)} className={cx('rounded-full border px-3 py-1.5 text-sm font-semibold', filter === l ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{l ? LEVEL[l].label : 'All'}</button>
            ))}
          </div>
          <BarLegend />
        </div>
        <ErrorNote error={apply.error} />
        {!rows.length ? <Empty title="Nothing to show">Listings with a date and stock left appear here.</Empty> : rows.map((r) => (
          <div key={r.id} className={cx('card p-4', r.level === 'High' && 'border-red-200')}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2"><Link to={`/app/inventory/${r.id}`} className="font-semibold hover:text-brand">{r.title}</Link><Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge>{r.autoPricing && <Badge tone="brand"><Bot className="size-3" /> Auto-pricing</Badge>}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted">
                  <span className="flex items-center gap-1"><CalendarClock className="size-3.5" />{r.calendar ? 'Next date' : 'Date'} {date(r.expiresOn)} · {r.daysLeft != null && r.daysLeft >= 0 ? `${plural(r.daysLeft, 'day')} left` : 'passed'}</span>
                  <span>{r.available} of {r.total} {r.unit}s left</span>
                  <span>{r.pacePerDay} sold / day</span>
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted">At risk ({r.costBasis})</p>
                <p className={cx('text-lg font-bold', r.valueAtRisk > 0 ? 'text-red-700' : 'text-ink')}>{money(r.valueAtRisk, r.currency)}</p>
              </div>
            </div>
            <div className="mt-3 grid items-center gap-3 md:grid-cols-[1fr_auto]">
              <div>
                <SellBar row={r} />
                <p className="mt-1 text-xs text-muted">{r.projectedSold} likely to sell · <b className="text-ink">{r.projectedUnsold} likely left</b> · {r.reason}</p>
                {r.riskyDates.length > 0 && <p className="mt-1 flex flex-wrap gap-1">{r.riskyDates.map((d) => <span key={d.date} className="rounded bg-paper px-1.5 py-0.5 text-[11px]">{date(d.date)}: {d.available} left</span>)}</p>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
                <span>{money(r.currentPrice, r.currency)}{r.calendar ? ' avg' : ''}</span>
                {r.suggestedPrice != null && <>
                  <span className={cx('flex items-center gap-1 font-semibold', r.suggestedPercent < 0 ? 'text-red-700' : 'text-emerald-700')}>
                    {r.suggestedPercent < 0 ? <TrendingDown className="size-4" /> : <TrendingUp className="size-4" />}{money(r.suggestedPrice, r.currency)} ({r.suggestedPercent > 0 ? '+' : ''}{r.suggestedPercent}%)
                  </span>
                  {r.canApply && <Button size="sm" variant={r.suggestedPercent < 0 ? 'accent' : 'success'} loading={apply.isPending && apply.variables?.id === r.id} onClick={() => apply.mutate(r)}>Apply</Button>}
                </>}
                {r.rateCard ? <span className="text-xs text-muted">Rate card: change prices on the listing</span>
                  : <Button size="sm" variant="outline" onClick={() => setAuto(r)}><Bot className="size-3.5" /> {r.autoPricing ? 'Auto settings' : 'Auto-price'}</Button>}
              </div>
            </div>
            {r.floor > 0 && r.suggestedPrice === r.floor && <p className="mt-2 flex items-center gap-1 text-xs text-amber-800"><AlertTriangle className="size-3.5" /> Suggestion stopped at your floor price ({money(r.floor, r.currency)}).</p>}
          </div>
        ))}
      </div>
      {auto && <AutoModal row={auto} enabledByPlatform={q.data.settings.autoPricingEnabled} onClose={() => setAuto(null)} onSaved={refresh} />}
    </>
  )
}

function AutoModal({ row, enabledByPlatform, onClose, onSaved }: { row: RiskRow; enabledByPlatform: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ enabled: row.autoPricing || true, floorPrice: row.floorPrice != null ? String(row.floorPrice) : '', maxDiscountPercent: String(row.maxDiscountPercent), allowRaise: row.allowRaise, maxRaisePercent: String(row.maxRaisePercent) })
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.put(`/stock-risk/${row.id}/auto`, { enabled, floorPrice: f.floorPrice === '' ? null : Number(f.floorPrice), maxDiscountPercent: Number(f.maxDiscountPercent), allowRaise: f.allowRaise, maxRaisePercent: Number(f.maxRaisePercent) }),
    onSuccess: () => { onSaved(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Auto-pricing" size="md">
      <div className="space-y-4 text-sm">
        <p className="text-muted"><Flame className="mr-1 inline size-4 text-accent" />When <b className="text-ink">{row.title}</b> is at risk of going unsold, the price is lowered step by step (at most once a day) as the date nears. If it sells fast, it can go back up. You're told every time it changes.</p>
        {!enabledByPlatform && <p className="rounded-lg bg-amber-50 p-2 text-amber-800">Auto-pricing is switched off by the platform right now.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={`Floor price (${row.currency})`} type="number" min={0} value={f.floorPrice} onChange={(e) => setF({ ...f, floorPrice: e.target.value })} placeholder={row.floor > 0 ? `Purchase cost ${row.floor}` : 'No floor'} hint="Never priced below this." />
          <Input label="Maximum discount (%)" type="number" min={0} max={90} value={f.maxDiscountPercent} onChange={(e) => setF({ ...f, maxDiscountPercent: e.target.value })} hint="From today's price." />
          <label className="flex items-center gap-2 self-end pb-2"><input type="checkbox" className="size-4 accent-brand" checked={f.allowRaise} onChange={(e) => setF({ ...f, allowRaise: e.target.checked })} /> Raise the price when selling fast</label>
          {f.allowRaise && <Input label="Maximum raise (%)" type="number" min={0} max={50} value={f.maxRaisePercent} onChange={(e) => setF({ ...f, maxRaisePercent: e.target.value })} />}
        </div>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          {row.autoPricing && <Button variant="outline" onClick={() => save.mutate(false)} loading={save.isPending}>Turn off</Button>}
          <Button disabled={!enabledByPlatform} onClick={() => save.mutate(true)} loading={save.isPending}>{row.autoPricing ? 'Save' : 'Turn on auto-pricing'}</Button>
        </div>
      </div>
    </Modal>
  )
}

/** Admin: the whole platform's stock risk, and the auto-pricing settings. */
export function AdminStockRisk() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-stock-risk'], queryFn: () => api.get<RiskReport>('/admin/stock-risk') })
  const [s, setS] = useState<RiskReport['settings'] | null>(null)
  const save = useMutation({ mutationFn: () => api.put('/admin/stock-risk/settings', s), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-stock-risk'] }) })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const st = s ?? q.data.settings
  const risky = q.data.rows.filter((r) => r.level === 'High' || r.level === 'Medium' || r.level === 'Expired')
  return (
    <>
      <PageHeader title="Stock risk" subtitle="Across all sellers: stock likely to go unsold before its date, and the money at risk." />
      <div className="space-y-5">
        <SummaryTiles r={q.data} />
        <Card title="Riskiest listings" action={<BarLegend />}>
          {!risky.length ? <p className="text-sm text-muted">No listings at risk right now.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Listing</th><th>Seller</th><th>Date</th><th className="w-48">Sell-through</th><th className="text-right">At risk</th><th>Pricing</th></tr></thead>
                <tbody>
                  {risky.slice(0, 50).map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.title}</b><span className="block"><Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge></span></td>
                      <td>{r.seller?.agencyName}<span className="block text-xs text-muted">{r.seller?.city}</span></td>
                      <td className="text-xs">{date(r.expiresOn)}<span className="block text-muted">{r.daysLeft != null && r.daysLeft >= 0 ? `${r.daysLeft} days` : 'passed'}</span></td>
                      <td><SellBar row={r} /><span className="text-xs text-muted">{r.projectedUnsold} of {r.available} likely left</span></td>
                      <td className="text-right font-semibold">{money(r.valueAtRisk, r.currency)}</td>
                      <td className="text-xs">{r.autoPricing ? 'Auto' : r.suggestedPrice != null ? `Suggest ${r.suggestedPercent}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Auto-pricing settings">
          <div className="grid gap-4 md:grid-cols-4">
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={st.autoPricingEnabled} onChange={(e) => setS({ ...st, autoPricingEnabled: e.target.checked })} /> Sellers may use auto-pricing</label>
            <Input label="Price sensitivity" type="number" step="0.1" min={0.5} max={10} value={st.elasticity} onChange={(e) => setS({ ...st, elasticity: Number(e.target.value) })} hint="2 = a 10% cut sells about 20% more." />
            <Input label="Default max discount (%)" type="number" min={0} max={90} value={st.defaultMaxDiscount} onChange={(e) => setS({ ...st, defaultMaxDiscount: Number(e.target.value) })} />
            <Input label="Selling speed window (days)" type="number" min={3} max={90} value={st.recentDays} onChange={(e) => setS({ ...st, recentDays: Number(e.target.value) })} />
          </div>
          <ErrorNote error={save.error} />
          <div className="mt-3 flex justify-end"><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!s}>Save</Button></div>
        </Card>
      </div>
    </>
  )
}
