import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { CATEGORIES } from '../../lib/categories'
import type { CompareSource, DealSettings, PublicDealsMode } from '../../lib/types'
import { Button, Card, ErrorNote, PageHeader, Spinner, cx } from '../../components/ui'

interface SettingsResponse { settings: DealSettings }

const MODES: { value: PublicDealsMode; label: string; text: string }[] = [
  { value: 'Prices', label: 'Show fares', text: 'Website visitors see routes, "from" prices (Open price) and savings vs the market price.' },
  { value: 'Savings', label: 'Savings only', text: 'Routes and "12% below market" badges; the fare itself appears only after login.' },
  { value: 'Off', label: 'Logged-in only', text: 'No deals on the public website. Agents still see them in the portal (if switched on below).' },
]

/** Admin: control lowest-price advertising and the comparison with the seller-entered market price. */
export default function AdminDeals() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'deals'], queryFn: () => api.get<SettingsResponse>('/admin/deals/settings') })
  const [s, setS] = useState<DealSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (data && !s) setS(data.settings) }, [data, s])

  const save = useMutation({
    mutationFn: () => api.put<{ message: string }>('/admin/deals/settings', s),
    onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin', 'deals'] }); void qc.invalidateQueries({ queryKey: ['deals'] }); void qc.invalidateQueries({ queryKey: ['public-deals'] }) },
  })
  if (isLoading || !data || !s) return <Spinner />
  const set = <K extends keyof DealSettings>(k: K, v: DealSettings[K]) => { setMsg(null); setS({ ...s, [k]: v }) }

  return (
    <>
      <PageHeader title="Deals & price comparison" subtitle="Advertise the lowest price for each event and compare it with the market price the seller entered." />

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
              <span><b>Deals in the portal</b><br /><span className="text-xs text-muted">"Lowest price" badges, market comparison and the deals strip for logged-in agents.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={s.onlyWhenCheaper} onChange={(e) => set('onlyWhenCheaper', e.target.checked)} />
              <span><b>Only advertise when cheaper than the market</b><br /><span className="text-xs text-muted">A lowest price above the market price is left out of the deals.</span></span>
            </label>
          </div>
        </Card>

        <Card title="Compare by category" className="lg:col-span-2">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {CATEGORIES.map((c) => {
              const options: CompareSource[] = ['Manual', 'Off']
              return (
                <div key={c.key} className="rounded-lg border border-line p-3">
                  <p className="flex items-center gap-1.5 text-sm font-semibold"><c.icon className="size-4 text-accent" /> {c.label}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {options.map((o) => (
                      <button type="button" key={o} onClick={() => set('compare', { ...s.compare, [c.key]: o })}
                        className={cx('rounded-full border px-2.5 py-0.5 text-xs font-semibold', s.compare[c.key] === o ? 'border-brand bg-brand text-on-brand' : 'border-line text-muted hover:border-brand')}>
                        {o === 'Manual' ? 'Seller price' : 'Off'}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-3 text-xs text-muted">Sellers enter the market price they have seen elsewhere on the listing.</p>
        </Card>

        <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
          <Button type="submit" loading={save.isPending}>Save settings</Button>
          {msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}
          <ErrorNote error={save.error} />
        </div>
      </form>

    </>
  )
}
