// Admin → All settings → Premium customer badges (owner, 29 Nov 2026: "serve very well if it's a premium customer, need some badge all level";
// chose plan + VIP + top buyer / seller, everywhere, support first + alert the account manager). Settings (Super admin), VIP agencies
// (Super admin / Support mark with a reason), counts. VipButton is also on Admin → Agents.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Crown } from 'lucide-react'
import { api } from '../../lib/api'
import { PLAN_NAMES } from '../../lib/format'
import type { PlanTier } from '../../lib/types'
import { Button, Card, ErrorNote, Input, PageHeader, Spinner } from '../../components/ui'
import { promptBox, confirmBox } from '../../components/Dialogs'
import { PremiumBadge, useBadges } from '../../components/PremiumBadge'

interface S { enabled: boolean; planBadges: boolean; plans: string[]; vip: boolean; top: boolean; topDays: number; topBuyerMin: number; topSellerMin: number
  showToAgencies: boolean; supportFirst: boolean; supportHours: number; alertManager: boolean }
interface Vip { id: number; name: string; plan: PlanTier; reason: string; by: string; at: string }
interface V { settings: S; vips: Vip[]; counts: Record<string, number>; allPlans: string[] }
interface UserRow { id: number; agencyName: string; email: string; city?: string }

/** Mark / unmark VIP for one agency (asks the reason). */
export function VipButton({ id, name }: { id: number; name: string }) {
  const qc = useQueryClient()
  const { data } = useBadges()
  const vip = !!data?.items[String(id)]?.v
  const m = useMutation({ mutationFn: (b: { vip: boolean; reason?: string }) => api.put(`/admin/badges/vip/${id}`, b), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['badges'] }); void qc.invalidateQueries({ queryKey: ['admin', 'badges'] }) } })
  return (
    <Button size="sm" variant="outline" data-vip-button={id} onClick={async () => {
      if (vip) { if (await confirmBox(`Remove VIP from ${name}?`, { okLabel: 'Remove VIP' })) m.mutate({ vip: false }) }
      else { const r = await promptBox(`Mark ${name} as VIP. Why? (your team sees this)`, { okLabel: 'Mark VIP', required: true }); if (r?.trim()) m.mutate({ vip: true, reason: r.trim() }) }
    }}><Crown className="h-3.5 w-3.5" /> {vip ? 'Remove VIP' : 'Mark VIP'}</Button>
  )
}

export default function AdminBadges() {
  const q = useQuery({ queryKey: ['admin', 'badges'], queryFn: () => api.get<V>('/admin/badges') })
  const qc = useQueryClient()
  const [d, setD] = useState<S | null>(null)
  const s = d ?? q.data?.settings
  const set = (p: Partial<S>) => setD({ ...s!, ...p })
  const save = useMutation({ mutationFn: () => api.put('/admin/badges', s), onSuccess: () => { setD(null); void q.refetch(); void qc.invalidateQueries({ queryKey: ['badges'] }) } })
  const [find, setFind] = useState('')
  const found = useQuery({ queryKey: ['admin', 'users', 'vipfind', find], queryFn: () => api.get<{ items: UserRow[] }>(`/admin/users?q=${encodeURIComponent(find)}`).then((r) => r.items), enabled: find.trim().length >= 2 })
  const c = q.data?.counts
  const box = (label: string, checked: boolean, on: (v: boolean) => void, extra?: string, data?: string) => (
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={checked} onChange={(e) => on(e.target.checked)} data-badge-set={data} /> <span><b>{label}</b>{extra && <span className="text-muted"> {extra}</span>}</span></label>
  )
  return (
    <div data-admin-badges>
      <PageHeader title="Premium customer badges" subtitle="Badges next to agency names on every screen, so your team and other agencies know whom to serve first: plan, VIP and top buyer / seller. Premium agencies' support tickets and technical complaints come first, and their account manager is alerted." />
      {!s || !c ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[['any', 'With a badge'], ['vip', 'VIP'], ['plan', 'Plan badge'], ['topBuyer', 'Top buyers'], ['topSeller', 'Top sellers']].map(([k, l]) => (
              <div key={k} className="card p-3"><p className="text-xs text-muted">{l}</p><p className="text-2xl font-bold" data-badge-count={k}>{c[k] ?? 0}</p></div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Settings">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
                {box('Badges on', s.enabled, (v) => set({ enabled: v }), undefined, 'enabled')}
                <div className="space-y-2 rounded-xl border border-line p-3">
                  {box('Plan badge', s.planBadges, (v) => set({ planBadges: v }))}
                  <div className="flex flex-wrap gap-3 pl-6">{q.data!.allPlans.map((p) => (
                    <label key={p} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={s.plans.includes(p)} onChange={(e) => set({ plans: e.target.checked ? [...s.plans, p] : s.plans.filter((x) => x !== p) })} /> {PLAN_NAMES[p as PlanTier] ?? p}</label>
                  ))}</div>
                </div>
                <div className="rounded-xl border border-line p-3">{box('VIP badge', s.vip, (v) => set({ vip: v }), '(admin marks agencies by hand, with a reason)')}</div>
                <div className="space-y-2 rounded-xl border border-line p-3">
                  {box('Top buyer / Top seller badges', s.top, (v) => set({ top: v }), '(from confirmed bookings)')}
                  <div className="grid grid-cols-3 gap-2">
                    <Input label="Last N days" type="number" min={7} max={365} value={s.topDays} onChange={(e) => set({ topDays: Number(e.target.value) })} />
                    <Input label="Top buyer: bookings ≥" type="number" min={1} value={s.topBuyerMin} onChange={(e) => set({ topBuyerMin: Number(e.target.value) })} />
                    <Input label="Top seller: sales ≥" type="number" min={1} value={s.topSellerMin} onChange={(e) => set({ topSellerMin: Number(e.target.value) })} />
                  </div>
                </div>
                {box('Agencies see each other’s badges', s.showToAgencies, (v) => set({ showToAgencies: v }), '(bookings, requests, handshakes, search results)')}
                <div className="space-y-2 rounded-xl border border-line p-3">
                  {box('Support first', s.supportFirst, (v) => set({ supportFirst: v }), '(their support tickets and technical complaints at the top of the lists and to-do)')}
                  <div className="max-w-48 pl-6"><Input label="Answer target (hours)" type="number" min={1} max={72} value={s.supportHours} onChange={(e) => set({ supportHours: Number(e.target.value) })} hint="Others: 24 h" /></div>
                  {box('Alert their account manager at once', s.alertManager, (v) => set({ alertManager: v }))}
                </div>
                <ErrorNote error={save.error} />
                <Button type="submit" loading={save.isPending}>Save</Button>
              </form>
            </Card>
            <Card title={`VIP agencies · ${q.data!.vips.length}`}>
              <Input label="Find an agency to mark VIP" placeholder="Name, email or city" value={find} onChange={(e) => setFind(e.target.value)} data-vip-find />
              {find.trim().length >= 2 && (
                <ul className="mt-2 divide-y divide-line-soft rounded-xl border border-line">
                  {(found.data ?? []).slice(0, 8).map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2 p-2 text-sm">
                      <span className="min-w-0"><b className="truncate">{u.agencyName}</b> <PremiumBadge id={u.id} /><br /><span className="text-xs text-muted">{u.email}</span></span>
                      <VipButton id={u.id} name={u.agencyName} />
                    </li>
                  ))}
                  {found.data && found.data.length === 0 && <li className="p-2 text-sm text-muted">No agency found.</li>}
                </ul>
              )}
              <ul className="mt-3 space-y-2" data-vip-list>
                {q.data!.vips.length === 0 && <li className="text-sm text-muted">No VIP agencies yet.</li>}
                {q.data!.vips.map((v) => (
                  <li key={v.id} className="flex items-start justify-between gap-2 rounded-xl border border-line p-2 text-sm">
                    <span className="min-w-0"><b>{v.name}</b> <PremiumBadge id={v.id} /><br /><span className="text-xs text-muted">“{v.reason}” · {v.by}, {new Date(v.at).toLocaleDateString()}</span></span>
                    <VipButton id={v.id} name={v.name} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
