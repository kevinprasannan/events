// Admin → All settings → Gift cards & vouchers (2 Dec 2026): the add-on's settings (on / off, plans, fee per card: 0 = free, limits, which
// directions are allowed), MP4's own cards for agencies (spent on Wallet & Services) and every card issued on the platform.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Button, Card, Empty, ErrorNote, Input, PageHeader, Spinner, Tabs, Textarea } from '../../components/ui'
import { CardList, IssueForm, TypeForm, TypeList, type GiftType } from '../../components/GiftCards'
import { GivenPanel, PoolsPanel, RewardTiles, RulesPanel } from '../../components/Rewards'
import { brandName } from '../../lib/brand'

interface Settings { enabled: boolean; plans: string[]; feePerCard: number; maxBulk: number; maxValue: number; maxValidDays: number; suppliersToAgencies: boolean; agenciesToCustomers: boolean; note?: string | null }
interface AdminData { settings: Settings; mp4Types: GiftType[]; issuers: number; activeCards: number; activeBalanceInr: number }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]
type Tab = 'cards' | 'mp4' | 'issue' | 'rewards' | 'pools' | 'given' | 'settings'

export default function AdminGiftCards() {
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') as Tab) || 'cards')
  const [editing, setEditing] = useState<GiftType | 'new' | null>(null)
  const q = useQuery({ queryKey: ['gift', 'admin'], queryFn: () => api.get<AdminData>('/admin/gift-cards') })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const d = q.data
  return (
    <>
      <PageHeader title="Coupons & vouchers" subtitle={`Agencies' own food coupons, service vouchers and gift cards, and ${brandName()}'s cards for agencies. ${d.issuers} agencies issue cards · ${d.activeCards} active cards · ${money(d.activeBalanceInr, 'INR')} INR balance outstanding.`} />
      <Tabs value={tab} onChange={(t) => { setTab(t); setEditing(null) }} tabs={[{ value: 'cards', label: 'Every card' }, { value: 'mp4', label: `${brandName()}'s card types (${d.mp4Types.length})` }, { value: 'issue', label: `Give ${brandName()} cards to agencies` }, { value: 'rewards', label: `${brandName()} booking rewards` }, { value: 'pools', label: `${brandName()} brand vouchers` }, { value: 'given', label: 'Rewards given' }, { value: 'settings', label: 'Settings & price' }]} />
      <div className="mt-4">
        {tab === 'cards' && <CardList base="/admin/gift-cards/all" />}
        {tab === 'mp4' && (editing
          ? <Card title={editing === 'new' ? `New ${brandName()} card type` : `Edit: ${editing.title}`}><TypeForm base="/admin/gift-cards" mp4 type={editing === 'new' ? null : editing} issuerName={`${brandName()}`} onDone={() => setEditing(null)} /></Card>
          : <div className="space-y-3">
              <p className="text-sm text-muted">{brandName()}'s cards go to agencies; the agency adds the balance to its Wallet & Services (AI, WhatsApp, mini-sites, price checks…). Use them for promotions, goodwill or sales incentives.</p>
              <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New {brandName()} card type</Button>
              <TypeList types={d.mp4Types} onEdit={setEditing} empty={<Empty title={`No ${brandName()} card types yet`} />} />
            </div>)}
        {tab === 'issue' && <Card title={`Give a ${brandName()} card to an agency`}><IssueForm base="/admin/gift-cards" types={d.mp4Types} issuerName={`${brandName()}`} /></Card>}
        {tab === 'settings' && <SettingsCard s={d.settings} />}
        {tab === 'rewards' && <div className="space-y-4"><RewardTiles base="/admin/rewards" /><RulesPanel base="/admin/rewards" couponTypes={d.mp4Types} mp4 /></div>}
        {tab === 'pools' && <PoolsPanel base="/admin/rewards" />}
        {tab === 'given' && <GivenPanel base="/admin/rewards" />}
      </div>
    </>
  )
}

function SettingsCard({ s: initial }: { s: Settings }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  useEffect(() => setS(initial), [initial])
  const save = useMutation({ mutationFn: () => api.put('/admin/gift-cards/settings', s), onSuccess: () => qc.invalidateQueries({ queryKey: ['gift'] }) })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  return (
    <Card title="Add-on settings">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Coupons & vouchers on</label>
      <p className="mt-4 text-sm font-semibold">Plans that may sell cards</p>
      <div className="mt-1 flex flex-wrap gap-3 text-sm">{PLANS.map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={s.plans.includes(k)} onChange={(e) => setS({ ...s, plans: e.target.checked ? [...s.plans, k] : s.plans.filter((p) => p !== k) })} /> {l}</label>)}</div>
      <p className="mt-1 text-xs text-muted">Every agency can hold and use cards given to it, whatever its plan.</p>
      <div className="mt-4 space-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.agenciesToCustomers} onChange={(e) => setS({ ...s, agenciesToCustomers: e.target.checked })} /> Agencies may sell cards to their customers</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.suppliersToAgencies} onChange={(e) => setS({ ...s, suppliersToAgencies: e.target.checked })} /> Suppliers may give cards to other agencies (paying bookings with them)</label>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Input label={`${brandName()} fee per card issued (₹)`} type="number" min={0} value={String(s.feePerCard)} onChange={(e) => setS({ ...s, feePerCard: num(e.target.value) })} hint="0 = free. From Wallet & Services when the card is issued." />
        <Input label="Most cards at a time" type="number" min={1} value={String(s.maxBulk)} onChange={(e) => setS({ ...s, maxBulk: num(e.target.value) })} />
        <Input label="Highest card value" type="number" min={1} value={String(s.maxValue)} onChange={(e) => setS({ ...s, maxValue: num(e.target.value) })} />
        <Input label="Longest validity (days)" type="number" min={1} value={String(s.maxValidDays)} onChange={(e) => setS({ ...s, maxValidDays: num(e.target.value) })} />
        <Textarea className="sm:col-span-4" label="Note for agencies (optional)" rows={2} value={s.note ?? ''} onChange={(e) => setS({ ...s, note: e.target.value })} />
      </div>
      <div className="mt-4 flex items-center gap-3"><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button><ErrorNote error={save.error} /></div>
    </Card>
  )
}
