// Staff SLA page (owner, 26 Nov 2026): /app/staff-sla. Tabs Overview (per person on time / late / overdue, period, CSV), Open work
// (time left / late by, Hand over) and Settings (owner / Manager edit). Staff and Read-only logins see only their own rows and work.
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { api, getToken } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Notice, PageHeader, Spinner, Tabs, cx } from '../../components/ui'
import { HandoverModal, OpenWorkList, SlaPeopleTable, SlaSettingsForm, SlaStats, span, type SlaItem, type SlaOpen, type SlaReport, type SlaSettings } from '../../components/StaffSla'

type Tab = 'overview' | 'open' | 'settings'
const RANGES: [string, number][] = [['7 days', 7], ['30 days', 30], ['90 days', 90]]

export default function StaffSlaPage() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const tab = (['overview', 'open', 'settings'].includes(params.get('tab') ?? '') ? params.get('tab') : 'overview') as Tab
  const setTab = (t: Tab) => setParams((p) => { p.set('tab', t); return p }, { replace: true })
  const [days, setDays] = useState(30)
  const [hand, setHand] = useState<SlaItem | null>(null)
  const [person, setPerson] = useState<number | null>(null)
  const range = useMemo(() => { const to = new Date(Date.now() + 60_000); return { from: new Date(to.getTime() - days * 86_400_000), to } }, [days])
  const qs = `from=${range.from.toISOString()}&to=${range.to.toISOString()}`
  const report = useQuery({ queryKey: ['staff-sla', 'report', days], queryFn: () => api.get<SlaReport>(`/staff-sla?${qs}`) })
  const open = useQuery({ queryKey: ['staff-sla', 'open'], queryFn: () => api.get<SlaOpen>('/staff-sla/open') })
  const settings = useQuery({ queryKey: ['staff-sla', 'settings'], queryFn: () => api.get<{ settings: SlaSettings; canEdit: boolean; zone: string }>('/staff-sla/settings') })
  const items = useQuery({ queryKey: ['staff-sla', 'items', days], enabled: person != null, queryFn: () => api.get<SlaItem[]>(`/staff-sla/items?${qs}`) })
  const refresh = () => qc.invalidateQueries({ queryKey: ['staff-sla'] })
  const r = report.data
  const csv = async () => {
    const res = await fetch(`/api/staff-sla/items.csv?${qs}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
    const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `staff-sla-${days}-days.csv`; a.click()
  }
  const mine = r && !r.canEdit
  const overdue = open.data?.items.filter((i) => i.state === 'overdue').length ?? 0
  return (
    <div data-staff-sla>
      <PageHeader title="Staff SLA" subtitle={mine ? 'Your work with a time limit: on time, late and what is waiting on you.' : 'Time limits for your team\'s work: CRM leads, to-dos, booking requests, supplier requests and visas. Who is on time, who is late, and hand-overs.'}
        action={tab === 'overview' && r?.enabled ? <Button variant="outline" onClick={() => void csv()} data-sla-csv><Download className="size-4" /> CSV</Button> : undefined} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'open', label: <span data-sla-tab="open">Open work{overdue > 0 && <Badge tone="amber" className="ml-1.5">{overdue}</Badge>}</span> },
        { value: 'settings', label: 'Settings' },
      ]} />
      <ErrorNote error={report.error || open.error || settings.error} />
      {r && !r.enabled && tab !== 'settings' && (
        <Notice tone="amber">Staff SLA is off for your agency. {r.canEdit ? <button type="button" className="font-semibold underline" onClick={() => setTab('settings')}>Switch it on in Settings</button> : 'Ask the owner or a Manager to switch it on.'}</Notice>
      )}
      {tab === 'overview' && (!r ? <Spinner /> : r.enabled && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-xl border border-line bg-white p-1">
              {RANGES.map(([l, n]) => <button key={n} type="button" onClick={() => setDays(n)} data-sla-range={n} className={cx('rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors', days === n ? 'bg-brand text-on-brand' : 'text-muted hover:bg-paper hover:text-ink')}>{l}</button>)}
            </div>
            <span className="text-xs text-muted">Work started in the period · times on your clock ({r.zone})</span>
          </div>
          <SlaStats report={r} />
          <Card title={mine ? 'My work' : 'Per person'}>
            <SlaPeopleTable report={r} onPick={(p) => setPerson(p.id)} />
            <p className="mt-3 text-xs text-muted">Click a person for their items. "Team" = work nobody was given yet; once done it counts for whoever did it. See also <Link to="/app/productivity" className="font-semibold text-brand">Productivity</Link>.</p>
          </Card>
          {person != null && (
            <Card title={`Items: ${r.people.find((p) => p.id === person)?.name ?? ''}`} action={<button type="button" className="text-sm text-muted hover:text-ink" onClick={() => setPerson(null)}>Close</button>}>
              {!items.data ? <Spinner /> : (
                <ul className="divide-y divide-line-soft text-sm" data-sla-items>
                  {items.data.filter((i) => i.person === person).length === 0 && <li className="py-2 text-muted">No items in this period.</li>}
                  {items.data.filter((i) => i.person === person).map((i) => (
                    <li key={i.key} className="flex flex-wrap items-center gap-2 py-2">
                      <Badge tone={i.state === 'ontime' ? 'green' : i.state === 'late' ? 'red' : i.state === 'overdue' ? 'amber' : 'brand'}>{i.state === 'ontime' ? 'On time' : i.state === 'late' ? 'Late' : i.state === 'overdue' ? 'Overdue' : 'Open'}</Badge>
                      <span className="text-xs text-muted">{i.label}</span>
                      <Link to={i.link} className="min-w-0 flex-1 truncate font-medium text-ink hover:text-brand">{i.title}</Link>
                      <span className="text-xs text-muted">due {dateTime(i.due)}{i.doneAt ? ` · done ${dateTime(i.doneAt)}` : ''}{i.state === 'late' && i.doneAt ? ` (${span((new Date(i.doneAt).getTime() - new Date(i.due).getTime()) / 60000)} late)` : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      ))}
      {tab === 'open' && (!open.data ? <Spinner /> : open.data.enabled && (
        <OpenWorkList open={open.data} readOnly={!r?.canHandover} onHandover={setHand} />
      ))}
      {tab === 'settings' && (!settings.data ? <Spinner /> : <SlaSettingsForm initial={settings.data.settings} canEdit={settings.data.canEdit} zone={settings.data.zone} onSaved={refresh} />)}
      {hand && open.data && <HandoverModal item={hand} people={open.data.people} onClose={() => setHand(null)} onDone={refresh} />}
    </div>
  )
}
