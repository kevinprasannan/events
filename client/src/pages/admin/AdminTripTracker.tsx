// Admin → All settings → Trip & payment tracker (owner, 29 Nov 2026): the separate holiday tool (payments after booking, traveller details,
// vouchers, live tracking, guidance, support). Here: on / off, the plans that get it, the app's address (when ready) and a note for agencies.
// Super admin saves. Each agency then switches it on for itself.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { PLAN_NAMES } from '../../lib/format'
import type { PlanTier } from '../../lib/types'
import { Button, Card, ErrorNote, Input, PageHeader, Select, Spinner } from '../../components/ui'
import { CATEGORIES } from '../../lib/categories'
import { TRIP_TRACKER_FEATURES } from '../portal/TripTracker'

interface S { enabled: boolean; plans: string[]; appUrl?: string | null; note?: string | null; products: string[]; pricing: 'free' | 'per_booking' | 'per_traveller' | 'per_month'; price: number; freePerPlan: Record<string, number> }
interface V { settings: S; agenciesOn: number; allPlans: string[]; allProducts: string[] }

export default function AdminTripTracker() {
  const q = useQuery({ queryKey: ['admin', 'trip-tracker'], queryFn: () => api.get<V>('/admin/trip-tracker') })
  const [d, setD] = useState<S | null>(null)
  const s = d ?? q.data?.settings
  const set = (p: Partial<S>) => setD({ ...s!, ...p })
  const save = useMutation({ mutationFn: () => api.put('/admin/trip-tracker', s), onSuccess: () => { setD(null); void q.refetch() } })
  return (
    <div data-admin-trip-tracker>
      <PageHeader title="Trip & payment tracker" subtitle="A separate tool for holidays after booking: payment collection, traveller details before the trip, vouchers, live tracking, guidance and support for the whole trip. Switch it on here; each agency then turns it on for itself." />
      {!s ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Settings">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
              <label className="flex gap-2 text-sm"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-tt-enabled /> <b>Trip & payment tracker on</b> <span className="text-muted">(agencies see it and can switch it on)</span></label>
              <div>
                <p className="mb-1 text-xs font-bold">Plans that get it</p>
                <div className="flex flex-wrap gap-3">
                  {q.data!.allPlans.map((p) => (
                    <label key={p} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={s.plans.includes(p)} onChange={(e) => set({ plans: e.target.checked ? [...s.plans, p] : s.plans.filter((x) => x !== p) })} /> {PLAN_NAMES[p as PlanTier] ?? p}</label>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-bold">Products it works for</p>
                <div className="flex flex-wrap gap-x-3 gap-y-1" data-tt-products>
                  {CATEGORIES.filter((c) => q.data!.allProducts.includes(c.key)).map((c) => (
                    <label key={c.key} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={s.products.includes(c.key)} onChange={(e) => set({ products: e.target.checked ? [...s.products, c.key] : s.products.filter((x) => x !== c.key) })} /> {c.label}</label>
                  ))}
                </div>
              </div>
              <div className="space-y-2 rounded-xl border border-line p-3">
                <p className="text-xs font-bold">Payment (from the agency's Wallet & Services)</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select label="How agencies pay" value={s.pricing} onChange={(e) => set({ pricing: e.target.value as S['pricing'] })} data-tt-pricing>
                    <option value="free">Free</option><option value="per_booking">Per booking tracked</option><option value="per_traveller">Per traveller</option><option value="per_month">Per month</option>
                  </Select>
                  {s.pricing !== 'free' && <Input label="Price (INR)" type="number" min={0} step="0.5" value={s.price} onChange={(e) => set({ price: Number(e.target.value) })} data-tt-price />}
                </div>
                {s.pricing !== 'free' && <>
                  <p className="text-xs font-bold">{s.pricing === 'per_month' ? 'Free (included) on these plans: 1 = included' : 'Free bookings a month per plan'}</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{q.data!.allPlans.map((p) => (
                    <Input key={p} label={PLAN_NAMES[p as PlanTier] ?? p} type="number" min={0} value={s.freePerPlan[p] ?? 0} onChange={(e) => set({ freePerPlan: { ...s.freePerPlan, [p]: Number(e.target.value) } })} />
                  ))}</div>
                </>}
                <p className="text-xs text-muted">Nothing is charged until the tracker app is connected; agencies see the price on their page now.</p>
              </div>
              <Input label="App address (when the tool is ready)" placeholder="https://…" value={s.appUrl ?? ''} onChange={(e) => set({ appUrl: e.target.value })} hint="Empty = agencies see “being built”. Filled = an “Open the tracker” button." data-tt-url />
              <label className="block text-sm"><span className="mb-1 block text-xs font-bold">Note for agencies (optional)</span>
                <textarea className="input min-h-20 w-full" maxLength={500} value={s.note ?? ''} onChange={(e) => set({ note: e.target.value })} /></label>
              <ErrorNote error={save.error} />
              <Button type="submit" loading={save.isPending}>Save</Button>
            </form>
          </Card>
          <Card title={`What it does · ${q.data!.agenciesOn} agencies switched it on`}>
            <ul className="space-y-2">{TRIP_TRACKER_FEATURES.map((f) => <li key={f.title} className="text-sm"><b>{f.title}:</b> <span className="text-muted">{f.text}</span></li>)}</ul>
            <p className="mt-3 text-xs text-muted">Who switched it on: Agents &amp; plans → Agency usage → “Trip &amp; payment tracker on”.</p>
          </Card>
        </div>
      )}
    </div>
  )
}
