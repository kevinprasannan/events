// Admin → CRM usage & data.
// CRM usage (owner, 27 Nov 2026: "report CRM usage level and SLA level"; chose agency + MP4 admin): how much each agency uses its CRM and how well it
// keeps its CRM times, read only; click an agency for its full dashboard.
// CRM data (owner, 25 Nov 2026: "when close, is there a purge option?"; chose an admin limit for all): the longest any agency keeps closed
// (won / lost) CRM leads; older ones are deleted every hour. Agencies set their own archive / delete within it.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtZoned } from '../../lib/zone'
import { Button, Card, ErrorNote, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { AdminCrmPricing } from '../../components/CrmUsage'
import { CrmDashboard, LevelChip } from '../../components/CrmDashboard'
import { brandName } from '../../lib/brand'

interface UsageRow {
  agencyId: number; agency: string; plan: string; leads: number; open: number; won: number; conversion: number; emails: number; actions: number; activePeople: number; people: number
  actionsPerWeek: number; usageLevel: string; firstOnTimePct?: number | null; followOnTimePct?: number | null; slaPct?: number | null; slaLevel: string; overdueNow: number; lastUsed?: string | null
}
interface Usage { days: number; rows: UsageRow[]; byUsage: Record<string, number>; bySla: Record<string, number>; agencies: number; leads: number; actions: number }
const pct = (v?: number | null) => (v == null ? '—' : `${Math.round(v)}%`)

function CrmUsage() {
  const [days, setDays] = useState(30)
  const [agency, setAgency] = useState<UsageRow | null>(null)
  const [sort, setSort] = useState<'actions' | 'sla' | 'leads'>('actions')
  const q = useQuery({ queryKey: ['admin', 'crm-usage', days], queryFn: () => api.get<Usage>(`/admin/crm-usage?days=${days}`), enabled: !agency })
  if (agency) return (
    <div data-admin-crm-agency={agency.agencyId}>
      <button type="button" onClick={() => setAgency(null)} className="mb-3 flex items-center gap-1 text-sm font-semibold text-brand"><ArrowLeft className="size-4" /> All agencies</button>
      <h2 className="mb-2 text-lg font-bold">{agency.agency} <span className="text-sm font-normal text-muted">· {agency.plan} · read only</span></h2>
      <CrmDashboard base={`/admin/crm-usage/${agency.agencyId}`} initialDays={days} />
    </div>
  )
  const u = q.data
  const rows = [...(u?.rows ?? [])].sort((a, b) => sort === 'sla' ? (a.slaPct ?? 101) - (b.slaPct ?? 101) : sort === 'leads' ? b.leads - a.leads : b.actions - a.actions)
  return (
    <div className="space-y-4" data-admin-crm-usage>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted">Agencies that had CRM leads or CRM work in the period (top 200). Click one for its dashboard. {brandName()} only watches: agencies run their own CRM.</p>
        <Select className="ml-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select>
      </div>
      <ErrorNote error={q.error} />
      {!u ? <Spinner /> : <>
        <div className="grid gap-3 md:grid-cols-2">
          <Card title="Usage level">
            <div className="flex flex-wrap gap-2">{Object.entries(u.byUsage).map(([k, v]) => <span key={k} className="flex items-center gap-1.5"><LevelChip level={k} kind="usage" /><b className="tabular-nums">{v}</b></span>)}</div>
            <p className="mt-2 text-xs text-muted">{u.agencies} agencies · {u.leads} leads · {u.actions} CRM actions. High = 25+ actions a week per person, Medium 8+, Low under 8.</p>
          </Card>
          <Card title="SLA level">
            <div className="flex flex-wrap gap-2">{Object.entries(u.bySla).map(([k, v]) => <span key={k} className="flex items-center gap-1.5"><LevelChip level={k} kind="sla" /><b className="tabular-nums">{v}</b></span>)}</div>
            <p className="mt-2 text-xs text-muted">First contact with new website / email / own leads and follow-ups done on time, against each agency's Staff SLA targets (default 2 h first contact).</p>
          </Card>
        </div>
        <div className="flex gap-1 text-xs">Sort: {(['actions', 'leads', 'sla'] as const).map((s) => <button key={s} type="button" onClick={() => setSort(s)} className={cx('rounded-full border px-2 py-0.5 font-semibold', sort === s ? 'border-brand bg-brand-light text-brand' : 'border-line bg-white')}>{s === 'sla' ? 'Weakest SLA first' : s === 'leads' ? 'Most leads' : 'Most used'}</button>)}</div>
        {rows.length === 0 ? <p className="py-8 text-center text-sm text-muted">No agency used the CRM in this period.</p> : (
          <div className="table-wrap">
            <table className="table text-sm">
              <thead><tr><th>Agency</th><th>Usage</th><th className="text-right">Actions / week / person</th><th className="text-right">People active</th><th className="text-right">Leads</th><th className="text-right">Won · conv.</th><th className="text-right">Emails in</th><th className="text-right">First contact</th><th className="text-right">Follow-ups</th><th className="text-right">Overdue</th><th>SLA</th><th>Last used</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.agencyId} className="cursor-pointer hover:bg-paper" onClick={() => setAgency(r)} data-usage-row={r.agencyId}>
                  <td><b>{r.agency}</b><span className="block text-xs text-muted">{r.plan}</span></td>
                  <td><LevelChip level={r.usageLevel} kind="usage" /></td>
                  <td className="text-right tabular-nums">{r.actionsPerWeek}<span className="block text-xs text-muted">{r.actions} actions</span></td>
                  <td className="text-right tabular-nums">{r.activePeople} / {r.people}</td>
                  <td className="text-right tabular-nums">{r.leads}<span className="block text-xs text-muted">{r.open} open</span></td>
                  <td className="text-right tabular-nums">{r.won} · {r.conversion}%</td>
                  <td className="text-right tabular-nums">{r.emails}</td>
                  <td className="text-right tabular-nums">{pct(r.firstOnTimePct)}</td>
                  <td className="text-right tabular-nums">{pct(r.followOnTimePct)}</td>
                  <td className={cx('text-right tabular-nums', r.overdueNow > 0 && 'font-semibold text-red-600')}>{r.overdueNow}</td>
                  <td><LevelChip level={r.slaLevel} kind="sla" /></td>
                  <td className="text-xs whitespace-nowrap text-muted">{r.lastUsed ? fmtZoned(r.lastUsed) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </>}
    </div>
  )
}

function CrmData() {
  const q = useQuery({ queryKey: ['admin', 'crm-cleanup'], queryFn: () => api.get<{ maxKeepMonths: number }>('/admin/crm-cleanup') })
  const [v, setV] = useState<string | null>(null)
  const value = v ?? String(q.data?.maxKeepMonths ?? 0)
  const save = useMutation({ mutationFn: () => api.put('/admin/crm-cleanup', { maxKeepMonths: Number(value) }), onSuccess: () => void q.refetch() })
  return !q.data ? <Spinner /> : (
    <Card>
      <form className="max-w-xl space-y-4" data-admin-crm onSubmit={async (e) => { e.preventDefault(); if (Number(value) > 0 && !(await confirmBox(`Closed leads older than ${value} months will be deleted for every agency, now and every hour. Continue?`))) return; save.mutate() }}>
        <Select label="Keep closed leads (won / lost) at most" value={value} onChange={(e) => setV(e.target.value)}
          hint="Each agency can also archive and delete sooner on its own (CRM → Clean-up). Deleted leads cannot be brought back. Spam is deleted after each agency's spam days (7–90).">
          {[0, 6, 9, 12, 18, 24, 36, 48, 60, 120].map((m) => <option key={m} value={m}>{m === 0 ? 'No limit (agencies decide)' : `${m} months after closing`}</option>)}
        </Select>
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending}>Save</Button>
      </form>
    </Card>
  )
}

export default function AdminCrm() {
  const [tab, setTab] = useState<'usage' | 'pricing' | 'data'>(() => { const t = new URLSearchParams(location.search).get('tab'); return t === 'data' || t === 'pricing' ? t : 'usage' })
  return (
    <div>
      <PageHeader title="CRM usage & data" subtitle="How much each agency uses its CRM and its CRM SLA level; how long closed leads are kept." />
      <div className="mb-4 flex rounded-lg border border-line bg-white p-0.5 text-sm font-semibold w-fit">
        {([['usage', 'CRM usage'], ['pricing', 'Usage pricing'], ['data', 'Closed-lead limit']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setTab(k)} data-admin-crm-tab={k} className={cx('rounded-md px-3 py-1.5', tab === k ? 'bg-brand text-on-brand' : 'text-ink/70')}>{l}</button>)}
      </div>
      {tab === 'usage' ? <CrmUsage /> : tab === 'pricing' ? <AdminCrmPricing /> : <CrmData />}
    </div>
  )
}
