import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Download, Gift, Pause, Pencil, Play, Plus, XCircle } from 'lucide-react'
import { api, getToken } from '../../lib/api'
import { money } from '../../lib/format'
import { Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Spinner, Tabs } from '../../components/ui'
import { CampaignForm, CampaignRow, ReportView, draftBody, draftFrom, newDraft, type AdCampaign, type AdReport, type CampaignDraft } from '../../components/Ads'
import { promptBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

interface Settings { enabled: boolean; pointsPerTicket: number; pointValue: number; minRedeemPoints: number; maxTicketsPerBooking: number; pointsForPlans: boolean; pointsForServices: boolean; cpm: number; cpc: number; flatCityWeek: number; flatStateWeek: number; flatCountryWeek: number; flatAllWeek: number; minBudget: number; selfService: boolean }
interface PointsRow { agencyId: number; agency: string; tickets: number; earned: number; spent: number; balance: number; balanceValue: number }
type Tab = 'campaigns' | 'review' | 'reports' | 'points' | 'settings'

/** Admin → Advertising: campaigns (create, approve, pause), rates, reports, agencies' reward points. */
export default function AdminAds() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<Tab>('campaigns')
  const [edit, setEdit] = useState<AdCampaign | 'new' | null>(null)
  const camps = useQuery({ queryKey: ['admin', 'ads'], queryFn: () => api.get<AdCampaign[]>('/admin/ads/campaigns') })
  const act = useMutation({
    mutationFn: ({ id, a, body }: { id: number; a: string; body?: object }) => api.post(`/admin/ads/campaigns/${id}/${a}`, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'ads'] }),
  })
  const pending = (camps.data ?? []).filter((c) => c.status === 'PendingApproval')
  const csv = async () => { const r = await fetch('/api/admin/ads/export.csv', { headers: { Authorization: `Bearer ${getToken() ?? ''}` } }); const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'ad-campaigns.csv'; a.click() }
  return (
    <>
      <PageHeader title="Advertising" subtitle={`Outside advertisers on e-tickets, vouchers, booking messages, agency websites, ${brandName()}'s website and agent screens, by country / state / city. Agencies earn reward points for ticket copies issued with an ad.`}
        action={<div className="flex gap-2"><Button variant="outline" onClick={() => void csv()}><Download className="size-4" /> CSV</Button><Button onClick={() => setEdit('new')}><Plus className="size-4" /> New campaign</Button></div>} />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { value: 'campaigns', label: 'Campaigns' },
        { value: 'review', label: <>To approve {pending.length > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-[11px] text-deep">{pending.length}</span>}</> },
        { value: 'reports', label: 'Reports' }, { value: 'points', label: 'Reward points' }, { value: 'settings', label: 'Rates & settings' },
      ]} />
      <ErrorNote error={camps.error || act.error} />
      {tab === 'settings' ? <SettingsCard /> : tab === 'reports' ? <Reports /> : tab === 'points' ? <Points /> : camps.isLoading ? <Spinner /> : (
        (tab === 'review' ? pending : camps.data ?? []).length === 0 ? <Empty title={tab === 'review' ? 'Nothing to approve' : 'No campaigns yet'}>{tab === 'review' ? 'Paid advertiser campaigns wait here for your check.' : 'Create one, or share the advertiser sign-up page: /ads/register'}</Empty> : (
          <div className="space-y-2">{(tab === 'review' ? pending : camps.data!).map((c) => (
            <CampaignRow key={c.id} c={c}>
              <div className="flex flex-wrap gap-1">
                {c.status === 'PendingApproval' && <>
                  <Button size="sm" variant="success" onClick={() => act.mutate({ id: c.id, a: 'review', body: { approve: true } })}><CheckCircle2 className="size-3.5" /> Approve</Button>
                  <Button size="sm" variant="outline" onClick={async () => { const r = await promptBox('Why is this ad not approved? The advertiser sees this.'); if (r?.trim()) act.mutate({ id: c.id, a: 'review', body: { approve: false, reason: r } }) }}><XCircle className="size-3.5" /> Reject</Button>
                </>}
                {c.status === 'Active' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: c.id, a: 'pause' })}><Pause className="size-3.5" /></Button>}
                {c.status === 'Paused' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: c.id, a: 'resume' })}><Play className="size-3.5" /></Button>}
                <Button size="sm" variant="ghost" onClick={() => setEdit(c)}><Pencil className="size-3.5" /></Button>
              </div>
            </CampaignRow>
          ))}</div>
        )
      )}
      {edit && <EditModal c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  )
}

function EditModal({ c, onClose }: { c: AdCampaign | null; onClose: () => void }) {
  const qc = useQueryClient()
  const adv = useQuery({ queryKey: ['admin', 'advertisers'], queryFn: () => api.get<{ id: number; name: string; email: string }[]>('/admin/ads/advertisers') })
  const [d, setD] = useState<CampaignDraft>(c ? draftFrom(c) : newDraft())
  const save = useMutation({
    mutationFn: () => (c ? api.put(`/admin/ads/campaigns/${c.id}`, draftBody(d, true)) : api.post('/admin/ads/campaigns', draftBody(d, true))),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={c ? `Edit: ${c.name}` : 'New campaign (goes live at once)'} size="xl">
      <CampaignForm value={d} onChange={setD} admin advertisers={adv.data} onSubmit={() => save.mutate()} busy={save.isPending} error={save.error} submitLabel={c ? 'Save' : 'Create and go live'} />
    </Modal>
  )
}

function SettingsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ads', 'settings'], queryFn: () => api.get<Settings>('/admin/ads/settings') })
  const [s, setS] = useState<Settings | null>(null)
  useEffect(() => { if (q.data && !s) setS(q.data) }, [q.data, s])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/ads/settings', s), onSuccess: (x) => { setS(x); void qc.invalidateQueries({ queryKey: ['admin', 'ads'] }) } })
  if (!s) return <Spinner />
  const n = (k: keyof Settings) => ({ value: String(s[k]), onChange: (e: { target: { value: string } }) => setS({ ...s, [k]: Number(e.target.value) || 0 }) })
  return (
    <Card>
      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Show ads</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.selfService} onChange={(e) => setS({ ...s, selfService: e.target.checked })} /> Advertisers can sign up and pay online (/ads/register)</label>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Input label="Per 1,000 views (₹)" type="number" min={0} {...n('cpm')} />
        <Input label="Per click (₹)" type="number" min={0} {...n('cpc')} />
        <Input label="Minimum budget (₹)" type="number" min={0} {...n('minBudget')} />
        <Input label="Flat: per city / week (₹)" type="number" min={0} {...n('flatCityWeek')} />
        <Input label="Flat: per state / week (₹)" type="number" min={0} {...n('flatStateWeek')} />
        <Input label="Flat: per country / week (₹)" type="number" min={0} {...n('flatCountryWeek')} />
        <Input label="Flat: all locations / week (₹)" type="number" min={0} {...n('flatAllWeek')} />
      </div>
      <h3 className="mt-6 flex items-center gap-2 font-semibold"><Gift className="size-4 text-accent" /> Agency reward points</h3>
      <p className="mt-1 text-xs text-muted">Agencies are not paid per view or click. The agency that issues a ticket or voucher carrying an ad earns points once per booking, per ticket. Points are not cash: they can only go toward plans or platform services.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Input label="Points per ticket" type="number" min={0} {...n('pointsPerTicket')} />
        <Input label="Value of 1 point (₹)" type="number" min={0} step="0.01" value={String(s.pointValue)} onChange={(e) => setS({ ...s, pointValue: Number(e.target.value) || 0 })} />
        <Input label="Most tickets counted per booking" type="number" min={1} {...n('maxTicketsPerBooking')} />
        <Input label="Minimum points to use" type="number" min={0} {...n('minRedeemPoints')} />
      </div>
      <div className="mt-3 flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.pointsForPlans} onChange={(e) => setS({ ...s, pointsForPlans: e.target.checked })} /> Points count toward plan upgrades and renewals</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={s.pointsForServices} onChange={(e) => setS({ ...s, pointsForServices: e.target.checked })} /> Points can be moved to Wallet & Services (price checks, scanner, featured)</label>
      </div>
      <p className="mt-3 text-xs text-muted">Placeholder prices and points until you set the real ones. Agent screens and {brandName()}'s own website earn no points. Agencies can switch ads off on their tickets and website.</p>
      <ErrorNote error={save.error} />
      <Button className="mt-3" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
    </Card>
  )
}

function Reports() {
  const [days, setDays] = useState(30)
  const r = useQuery({ queryKey: ['admin', 'ads', 'report', days], queryFn: () => api.get<AdReport>(`/admin/ads/report?days=${days}`) })
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><select className="input w-40" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select></div>
      {r.data ? <ReportView r={r.data} /> : <Spinner />}
    </div>
  )
}

function Points() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ads', 'points'], queryFn: () => api.get<PointsRow[]>('/admin/ads/points') })
  const [adj, setAdj] = useState<PointsRow | null>(null)
  const [pts, setPts] = useState(''), [note, setNote] = useState('')
  const save = useMutation({
    mutationFn: () => api.post(`/admin/ads/points/${adj!.agencyId}/adjust`, { points: Number(pts), note }),
    onSuccess: () => { setAdj(null); setPts(''); setNote(''); void qc.invalidateQueries({ queryKey: ['admin', 'ads', 'points'] }) },
  })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No reward points yet">Agencies earn points when a ticket or voucher they issue carries an ad.</Empty>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Agency</th><th className="text-right">Bookings</th><th className="text-right">Earned</th><th className="text-right">Used</th><th className="text-right">Balance</th><th className="text-right">Worth</th><th /></tr></thead>
        <tbody>{q.data.map((e) => (
          <tr key={e.agencyId}><td className="font-semibold">{e.agency}</td><td className="text-right tabular-nums">{e.tickets}</td><td className="text-right tabular-nums">{e.earned.toLocaleString('en-IN')}</td><td className="text-right tabular-nums">{e.spent.toLocaleString('en-IN')}</td>
            <td className="text-right font-semibold tabular-nums">{e.balance.toLocaleString('en-IN')}</td><td className="text-right tabular-nums">{money(e.balanceValue)}</td>
            <td><Button size="sm" variant="outline" onClick={() => setAdj(e)}>Adjust</Button></td></tr>
        ))}</tbody>
      </table>
      {adj && (
        <Modal open onClose={() => setAdj(null)} title={`Adjust points: ${adj.agency}`} size="sm">
          <div className="space-y-3">
            <Input label="Points (minus to deduct)" type="number" value={pts} onChange={(e) => setPts(e.target.value)} />
            <Input label="Note (the agency sees it)" value={note} onChange={(e) => setNote(e.target.value)} />
            <ErrorNote error={save.error} />
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!Number(pts)}>Save</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
