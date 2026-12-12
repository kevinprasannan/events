import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, RefreshCw, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../../lib/categories'
import { money } from '../../lib/format'
import type { CompareSource, DealSettings, InventoryCategory, MarketQuote, PublicDealsMode } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Spinner, cx } from '../../components/ui'
import { ago } from '../../components/Deals'

interface ProviderLite { id: number; name: string; kind: string; usable: boolean; categories: InventoryCategory[] }
interface SettingsResponse { settings: DealSettings; providers: ProviderLite[]; apiCategories: InventoryCategory[]; callsToday: number }

const MODES: { value: PublicDealsMode; label: string; text: string }[] = [
  { value: 'Prices', label: 'Show fares', text: 'Website visitors see routes, "from" prices (Open price) and savings vs Google.' },
  { value: 'Savings', label: 'Savings only', text: 'Routes and "12% below Google" badges; the fare itself appears only after login.' },
  { value: 'Off', label: 'Logged-in only', text: 'No deals on the public website. Agents still see them in the portal (if switched on below).' },
]

/** Admin: control lowest-fare advertising and the Google / market price comparison. */
export default function AdminDeals() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'deals'], queryFn: () => api.get<SettingsResponse>('/admin/deals/settings') })
  const quotes = useQuery({ queryKey: ['admin', 'deal-quotes'], queryFn: () => api.get<MarketQuote[]>('/admin/deals/quotes') })
  const [s, setS] = useState<DealSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (data && !s) setS(data.settings) }, [data, s])

  const save = useMutation({
    mutationFn: () => api.put<{ message: string }>('/admin/deals/settings', s),
    onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin', 'deals'] }); void qc.invalidateQueries({ queryKey: ['deals'] }); void qc.invalidateQueries({ queryKey: ['public-deals'] }) },
  })
  const refresh = useMutation({
    mutationFn: () => api.post<{ message: string }>('/admin/deals/refresh', {}),
    onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin'] }) },
  })
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/deals/quotes/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'deal-quotes'] }),
  })

  if (isLoading || !data || !s) return <Spinner />
  const set = <K extends keyof DealSettings>(k: K, v: DealSettings[K]) => { setMsg(null); setS({ ...s, [k]: v }) }

  return (
    <>
      <PageHeader title="Deals & price comparison" subtitle="Advertise the lowest fare on each route and compare it with Google Flights, Google Hotels or a seller-entered market price." />

      {(() => {
        const usable = data.providers.filter((p) => p.usable)
        if (!usable.length) return <Notice tone="amber">No price API is active. <Link to="/admin/price-apis" className="font-semibold underline">Set one up under Price APIs</Link> (SerpApi has a free plan). Until then, only seller-entered market prices are compared.</Notice>
        if (usable.every((p) => p.kind === 'Simulated')) return <Notice tone="amber"><b>Test mode:</b> prices are simulated. <Link to="/admin/price-apis" className="font-semibold underline">Add a real API key</Link> to use Google Flights / Hotels prices.</Notice>
        return <Notice tone="green">Active price APIs: {usable.map((p) => p.name).join(', ')}. {data.callsToday} of {s.dailyBudget} lookups used today.</Notice>
      })()}

      <form className="mt-5 grid gap-5 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Card title="Public website">
          <div className="space-y-2">
            {MODES.map((m) => (
              <label key={m.value} className={cx('flex cursor-pointer gap-3 rounded-lg border p-3', s.publicMode === m.value ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="radio" name="mode" className="mt-1 accent-brand" checked={s.publicMode === m.value} onChange={() => set('publicMode', m.value)} />
                <span><span className="block text-sm font-semibold">{m.label}</span><span className="text-xs text-muted">{m.text}</span></span>
              </label>
            ))}
          </div>
        </Card>

        <Card title="Portal & rules">
          <div className="space-y-3">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={s.portalEnabled} onChange={(e) => set('portalEnabled', e.target.checked)} />
              <span><b>Deals in the portal</b><br /><span className="text-xs text-muted">"Lowest fare" badges, Google comparison and the deals strip for logged-in agents.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={s.onlyWhenCheaper} onChange={(e) => set('onlyWhenCheaper', e.target.checked)} />
              <span><b>Only advertise when cheaper than the market</b><br /><span className="text-xs text-muted">A lowest fare that costs more than Google is left out of the deals.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={s.watchOnSave ?? true} onChange={(e) => set('watchOnSave', e.target.checked)} />
              <span><b>Check the market fare when a listing is saved</b><br /><span className="text-xs text-muted">Right after a seller saves a flight (or any product compared by a price API) its market fare is looked up for them to watch. Counts as an automatic check (plan free checks, then the seller's billing).</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={s.watchAllListings ?? true} onChange={(e) => set('watchAllListings', e.target.checked)} />
              <span><b>Keep every listing's market fare fresh</b><br /><span className="text-xs text-muted">Off = only listings advertised in the deals are re-checked.</span></span>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Re-check listings every" type="number" min={1} max={168} value={s.cacheHours} onChange={(e) => set('cacheHours', Number(e.target.value))} hint="hours" />
              <Input label="API lookups per day (max)" type="number" min={0} max={10000} value={s.dailyBudget} onChange={(e) => set('dailyBudget', Number(e.target.value))} hint="Caps your API cost" />
            </div>
          </div>
        </Card>

        <Card title="Compare by category" className="lg:col-span-2">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {CATEGORIES.map((c) => {
              const api = data.apiCategories.includes(c.key)
              const options: CompareSource[] = api ? ['Api', 'Manual', 'Off'] : ['Manual', 'Off']
              const providers = data.providers.filter((p) => p.usable && p.categories.includes(c.key))
              return (
                <div key={c.key} className="rounded-lg border border-line p-3">
                  <p className="flex items-center gap-1.5 text-sm font-semibold"><c.icon className="size-4 text-accent" /> {c.label}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {options.map((o) => (
                      <button type="button" key={o} onClick={() => set('compare', { ...s.compare, [c.key]: o })}
                        className={cx('rounded-full border px-2.5 py-0.5 text-xs font-semibold', s.compare[c.key] === o ? 'border-brand bg-brand text-on-brand' : 'border-line text-muted hover:border-brand')}>
                        {o === 'Api' ? 'Price API' : o === 'Manual' ? 'Seller price' : 'Off'}
                      </button>
                    ))}
                  </div>
                  {s.compare[c.key] === 'Api' && providers.length > 1 && (
                    <select className="input mt-2 py-1 text-xs" value={s.providers?.[c.key] ?? ''} onChange={(e) => set('providers', { ...s.providers, [c.key]: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">First available</option>
                      {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  )}
                  {s.compare[c.key] === 'Api' && providers.length === 1 && <p className="mt-1.5 truncate text-[11px] text-muted">{providers[0].name}</p>}
                </div>
              )
            })}
          </div>
          <p className="mt-3 text-xs text-muted">"Price API" is offered for products an active API covers (SerpApi: flights and hotels; custom APIs: whatever you set). Otherwise sellers enter the market price they've seen (e.g. on MakeMyTrip).</p>
        </Card>

        <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
          <Button type="submit" loading={save.isPending}>Save settings</Button>
          {data.providers.some((p) => p.usable) && <Button type="button" variant="outline" onClick={() => refresh.mutate()} loading={refresh.isPending}><RefreshCw className="size-4" /> Run due checks now</Button>}
          {msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}
          <ErrorNote error={save.error || refresh.error} />
        </div>
      </form>

      <Card className="mt-6 overflow-hidden" title="Cached market prices">
        {!quotes.data?.length ? <p className="text-sm text-muted">No Google prices fetched yet.</p> : (
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Search</th><th>Source</th><th className="text-right">Lowest</th><th>Level</th><th>Checked</th><th></th></tr></thead>
              <tbody>
                {quotes.data.map((q) => (
                  <tr key={q.id}>
                    <td className="text-xs"><span className="font-semibold">{CATEGORY_MAP[q.category]?.label}</span><br /><span className="font-mono text-muted">{q.key}</span>{q.carrier && <><br />{q.carrier}</>}</td>
                    <td><Badge tone={q.source === 'Simulated' ? 'gray' : 'green'}>{q.source}</Badge></td>
                    <td className="text-right font-semibold tabular-nums">{q.lowestPrice != null ? money(q.lowestPrice, q.currency) : <span className="text-xs font-normal text-amber-700">{q.error}</span>}</td>
                    <td className="text-xs">{q.priceLevel ?? '—'}</td>
                    <td className="text-xs whitespace-nowrap text-muted">{ago(q.fetchedAt)}</td>
                    <td className="whitespace-nowrap text-right">
                      {q.link && <a href={q.link} target="_blank" rel="noreferrer" className="mr-2 inline-flex text-brand" title="Open on Google"><ExternalLink className="size-4" /></a>}
                      <button className="text-muted hover:text-red-600" title="Clear (fetch again on next refresh)" onClick={() => remove.mutate(q.id)}><Trash2 className="size-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
