// Admin → All settings → Deal announcements (29 Nov 2026): on / off, Open level, minimum plan per level, limits, prices (placeholders), free per plan,
// blocked sellers; every announcement with "Take down" (a reason, the seller is told).
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Button, Card, ErrorNote, Input, PageHeader, Select, Spinner } from '../../components/ui'
import { promptBox } from '../../components/Dialogs'
import { AnnounceTable, type AnnounceRow } from '../../components/Announcements'

interface S { enabled: boolean; openEnabled: boolean; minPlanMyAgents: string; minPlanHandshake: string; minPlanOpen: string; perDay: number; perListingPerDay: number; maxDays: number; maxRecipients: number
  pricePerLevel: Record<string, number>; pricePerEmail: number; pricePerWhatsApp: number; freePerMonth: Record<string, number>; blockedSellers: number[] }
const PLANS = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]
const LEVELS = [['myagents', 'My agents'], ['handshake', 'Handshake agents'], ['open', 'Open (every agency)']]

export default function AdminAnnouncements() {
  const q = useQuery({ queryKey: ['admin', 'announcements'], queryFn: () => api.get<{ settings: S; items: AnnounceRow[]; last30: { count: number; recipients: number; revenue: number } }>('/admin/announcements') })
  const [v, setV] = useState<S | null>(null)
  const s = v ?? q.data?.settings
  const set = (p: Partial<S>) => setV({ ...s!, ...p })
  const save = useMutation({ mutationFn: () => api.put('/admin/announcements', s), onSuccess: () => void q.refetch() })
  const down = useMutation({ mutationFn: (x: { id: number; reason: string }) => api.post(`/admin/announcements/${x.id}/takedown`, { reason: x.reason }), onSuccess: () => void q.refetch() })
  const minKey = (l: string) => (l === 'myagents' ? 'minPlanMyAgents' : l === 'handshake' ? 'minPlanHandshake' : 'minPlanOpen') as 'minPlanMyAgents'
  return (
    <div data-admin-announce>
      <PageHeader title="Deal announcements" subtitle="Sellers announce a better deal on a listing to their own agents, handshake agents or every agency. Paid from their Wallet & Services wallet; prices here are placeholders until real prices are set." />
      {!s ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Rules and prices">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
              <label className="flex gap-2 text-sm"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-ann-enabled /> <b>Deal announcements on</b></label>
              <label className="flex gap-2 text-sm"><input type="checkbox" checked={s.openEnabled} onChange={(e) => set({ openEnabled: e.target.checked })} /> Sellers may announce to every agency (Open)</label>
              <div className="grid gap-2 sm:grid-cols-3">
                {LEVELS.map(([k, label]) => (
                  <div key={k} className="space-y-2 rounded-xl border border-line p-2">
                    <p className="text-xs font-bold">{label}</p>
                    <Select label="Minimum plan" value={s[minKey(k)]} onChange={(e) => set({ [minKey(k)]: e.target.value } as Partial<S>)}>{PLANS.map(([p, n]) => <option key={p} value={p}>{n}</option>)}</Select>
                    <Input label="Price (INR)" type="number" min={0} step="0.5" value={s.pricePerLevel[k] ?? 0} onChange={(e) => set({ pricePerLevel: { ...s.pricePerLevel, [k]: Number(e.target.value) } })} data-ann-price={k} />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input label="Per email (INR)" type="number" min={0} step="0.1" value={s.pricePerEmail} onChange={(e) => set({ pricePerEmail: Number(e.target.value) })} />
                <Input label="Per WhatsApp (INR)" type="number" min={0} step="0.1" value={s.pricePerWhatsApp} onChange={(e) => set({ pricePerWhatsApp: Number(e.target.value) })} />
              </div>
              <p className="text-xs font-bold">Free announcements a month per plan</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{PLANS.map(([p, n]) => <Input key={p} label={n} type="number" min={0} value={s.freePerMonth[p] ?? 0} onChange={(e) => set({ freePerMonth: { ...s.freePerMonth, [p]: Number(e.target.value) } })} />)}</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Input label="Per seller a day" hint="0 = no limit" type="number" min={0} value={s.perDay} onChange={(e) => set({ perDay: Number(e.target.value) })} />
                <Input label="Per listing a day" hint="0 = no limit" type="number" min={0} value={s.perListingPerDay} onChange={(e) => set({ perListingPerDay: Number(e.target.value) })} />
                <Input label="Longest days in feed" type="number" min={1} max={90} value={s.maxDays} onChange={(e) => set({ maxDays: Number(e.target.value) })} />
                <Input label="Most agencies per send" hint="0 = no limit" type="number" min={0} value={s.maxRecipients} onChange={(e) => set({ maxRecipients: Number(e.target.value) })} />
              </div>
              <Input label="Blocked sellers (agency IDs, comma separated)" value={s.blockedSellers.join(', ')} onChange={(e) => set({ blockedSellers: e.target.value.split(/[,\s]+/).map(Number).filter((n) => n > 0) })} />
              <ErrorNote error={save.error} />
              <Button type="submit" loading={save.isPending}>Save</Button>
            </form>
          </Card>
          <Card title={`Announcements · last 30 days: ${q.data!.last30.count} sent to ${q.data!.last30.recipients} agencies, ${money(q.data!.last30.revenue, 'INR')}`}>
            <AnnounceTable admin items={q.data!.items} onTakeDown={async (id) => {
              const reason = await promptBox('Why is it taken down? The seller is told.', { okLabel: 'Take down', required: true })
              if (reason && reason.trim()) down.mutate({ id, reason })
            }} />
          </Card>
        </div>
      )}
    </div>
  )
}
