import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { PLAN_NAMES } from '../../lib/format'
import { PLAN_ORDER, type PlanTier } from '../../lib/types'
import { Button, Card, ErrorNote, Input, Notice, PageHeader, Spinner, Tabs } from '../../components/ui'
import { LookTable, type LookPlanRule, type LookRow } from '../portal/LookLimits'
import { confirmBox } from '../../components/Dialogs'

interface Settings {
  enabled: boolean; plans: Record<PlanTier, LookPlanRule>; publicDailyLooksPerIp: number
  defaultSubAgentDailyLooks: number; defaultSubAgentMaxRatio: number; defaultVisitorDailyLooks: number; defaultPartnerDailyLooks: number; defaultPartnerMaxRatio: number
  portalFreeLooks: number; alertAtPercent: number
}

export default function AdminLookToBook() {
  const [tab, setTab] = useState<'report' | 'settings'>('report')
  return (
    <>
      <PageHeader title="Look-to-book" subtitle="Searches, listing views, price quotes and partner API calls compared with bookings. Limits per plan stop scraping and unwanted access." />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'report', label: 'Who is searching' }, { value: 'settings', label: 'Limits per plan' }]} /></div>
      {tab === 'report' ? <Report /> : <SettingsForm />}
    </>
  )
}

function Report() {
  const qc = useQueryClient()
  const [days, setDays] = useState<'1' | '7' | '30'>('1')
  const q = useQuery({ queryKey: ['admin', 'l2b', days], queryFn: () => api.get<{ enabled: boolean; rows: LookRow[] }>(`/admin/look-to-book?days=${days}`) })
  const reset = useMutation({
    mutationFn: (r: LookRow) => api.post('/admin/look-to-book/reset', { kind: r.kind, key: r.key }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'l2b'] }),
  })
  return (
    <div className="space-y-3">
      {q.data && !q.data.enabled && <Notice tone="amber">Limits are switched off. Searches are counted but nobody is warned or blocked. Switch them on under "Limits per plan".</Notice>}
      <div className="flex justify-end"><Tabs value={days} onChange={setDays} tabs={[{ value: '1', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} /></div>
      <ErrorNote error={q.error || reset.error} />
      {q.isLoading ? <Spinner /> : <LookTable rows={q.data?.rows ?? []} onReset={days === '1' ? async (r) => await confirmBox(`Clear today's count for ${r.name}? This unblocks them.`) && reset.mutate(r) : undefined} />}
    </div>
  )
}

const ACTIONS: { v: LookPlanRule['action']; l: string }[] = [{ v: 'Warn', l: 'Warn only' }, { v: 'BlockDay', l: 'Block for the day' }, { v: 'BlockUntilBooking', l: 'Block until a booking' }]

function SettingsForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'l2b', 'settings'], queryFn: () => api.get<Settings>('/admin/look-to-book/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({ mutationFn: (v: Settings) => api.put<Settings>('/admin/look-to-book/settings', v), onSuccess: (r) => { setS(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'l2b'] }) } })
  if (!s) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const set = (p: Partial<Settings>) => { setSaved(false); setS({ ...s, ...p }) }
  const setRule = (t: PlanTier, p: Partial<LookPlanRule>) => set({ plans: { ...s.plans, [t]: { ...s.plans[t], ...p } } })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  const cell = (t: PlanTier, k: keyof LookPlanRule) => (
    <input className="input w-24 py-1 text-sm" type="number" min={0} value={s.plans[t][k] as number} onChange={(e) => setRule(t, { [k]: num(e.target.value) } as Partial<LookPlanRule>)} aria-label={`${PLAN_NAMES[t]} ${k}`} />
  )
  return (
    <form className="max-w-6xl space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(s) }}>
      <Card>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span><b>Apply look-to-book limits</b><span className="block text-xs text-muted">Counts every search, listing view, price quote and partner API call. 0 = no limit.</span></span></label>
      </Card>
      <Card title="Per plan">
        <p className="mb-3 text-xs text-muted">Allowed searches today = the smaller of the daily limit and (free searches + searches per booking × bookings today). <b>Own</b> = the agency searching on the platform. <b>Website + API</b> = everything on the agency's portal and partner API together; the agency's own limits for its sub-agents and partners can't be higher.</p>
        <div className="-mx-5 overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th rowSpan={2}>Plan</th><th colSpan={4} className="text-center">Own searches</th><th colSpan={3} className="text-center">Website + API</th></tr>
              <tr><th>A day</th><th>Free</th><th>Per booking</th><th>Over the limit</th><th>A day</th><th>Free</th><th>Per order</th></tr>
            </thead>
            <tbody>{PLAN_ORDER.map((t) => (
              <tr key={t}>
                <td className="font-semibold whitespace-nowrap">{PLAN_NAMES[t]}</td>
                <td>{cell(t, 'dailyLooks')}</td><td>{cell(t, 'freeLooks')}</td><td>{cell(t, 'maxRatio')}</td>
                <td><select className="input py-1 text-sm" value={s.plans[t].action} onChange={(e) => setRule(t, { action: e.target.value as LookPlanRule['action'] })} aria-label={`${PLAN_NAMES[t]} action`}>{ACTIONS.map((a) => <option key={a.v} value={a.v}>{a.l}</option>)}</select></td>
                <td>{cell(t, 'channelDailyLooks')}</td><td>{cell(t, 'channelFreeLooks')}</td><td>{cell(t, 'channelMaxRatio')}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Defaults for agencies' websites">
          <p className="mb-3 text-xs text-muted">Used until an agency sets its own (My Portal → Search limits). Agency limits always block when reached.</p>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Sub-agent searches a day" type="number" min={0} value={s.defaultSubAgentDailyLooks} onChange={(e) => set({ defaultSubAgentDailyLooks: num(e.target.value) })} />
            <Input label="Sub-agent searches per booking" type="number" min={0} value={s.defaultSubAgentMaxRatio} onChange={(e) => set({ defaultSubAgentMaxRatio: num(e.target.value) })} />
            <Input label="Visitor searches a day (per device)" type="number" min={0} value={s.defaultVisitorDailyLooks} onChange={(e) => set({ defaultVisitorDailyLooks: num(e.target.value) })} />
            <Input label="Free searches (sub-agents, partners)" type="number" min={0} value={s.portalFreeLooks} onChange={(e) => set({ portalFreeLooks: num(e.target.value) })} />
            <Input label="API partner calls a day" type="number" min={0} value={s.defaultPartnerDailyLooks} onChange={(e) => set({ defaultPartnerDailyLooks: num(e.target.value) })} />
            <Input label="API partner calls per booking" type="number" min={0} value={s.defaultPartnerMaxRatio} onChange={(e) => set({ defaultPartnerMaxRatio: num(e.target.value) })} />
          </div>
        </Card>
        <Card title="Public site and alerts">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Public searches a day (per IP)" type="number" min={0} value={s.publicDailyLooksPerIp} onChange={(e) => set({ publicDailyLooksPerIp: num(e.target.value) })} hint="Visitors not logged in" />
            <Input label="Alert at (% of a limit)" type="number" min={10} max={100} value={s.alertAtPercent} onChange={(e) => set({ alertAtPercent: num(e.target.value) })} hint="Agency and admins are alerted" />
          </div>
        </Card>
      </div>
      <ErrorNote error={save.error} />
      {saved && <Notice tone="green">Limits saved.</Notice>}
      <Button type="submit" loading={save.isPending}>Save limits</Button>
    </form>
  )
}
