import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, Input, PageHeader, Spinner } from '../../components/ui'

interface Rule { id: number; eventKey: string; title: string; description: string; enabled: boolean; notifyAdmins: boolean; notifyOwner: boolean; email: boolean; sms: boolean; threshold?: number | null; thresholdLabel?: string | null }
interface Settings { rules: Rule[]; retentionDays: number }
const GROUP: Record<string, string> = { security: 'Logins & security', money: 'Money', change: 'Listings', booking: 'Bookings', settings: 'Platform', admin: 'Platform' }

export default function AdminAlerts() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-alerts'], queryFn: () => api.get<Settings>('/admin/alerts') })
  const [s, setS] = useState<Settings | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/alerts', s), onSuccess: (d) => { setS(d); setSaved(true); setTimeout(() => setSaved(false), 2500); void qc.invalidateQueries({ queryKey: ['admin-alerts'] }) } })
  if (q.isLoading || !s) return <Spinner />
  const set = (id: number, patch: Partial<Rule>) => setS({ ...s, rules: s.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  const groups = [...new Set(s.rules.map((r) => GROUP[r.eventKey.split('.')[0]] ?? 'Other'))]
  return (
    <>
      <PageHeader title="Alert rules" subtitle="Choose which events raise an alert, who gets it (admins whose role covers that area, and/or the account it happened on), and how. Alerts always appear in-app; email is optional." />
      <div className="space-y-5">
        {groups.map((g) => (
          <Card key={g} title={g}>
            <div className="divide-y divide-line/70">
              {s.rules.filter((r) => (GROUP[r.eventKey.split('.')[0]] ?? 'Other') === g).map((r) => (
                <div key={r.id} className="grid items-center gap-3 py-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={r.enabled} onChange={(e) => set(r.id, { enabled: e.target.checked })} />
                    <span><b>{r.title}</b><span className="block text-xs text-muted">{r.description}</span></span>
                  </label>
                  <div className={`flex flex-wrap items-center gap-3 text-sm ${r.enabled ? '' : 'opacity-40'}`}>
                    {r.thresholdLabel && <Input aria-label={r.thresholdLabel} className="w-36" type="number" min={0} value={r.threshold ?? ''} onChange={(e) => set(r.id, { threshold: e.target.value === '' ? null : Number(e.target.value) })} placeholder={r.thresholdLabel} />}
                    {([['notifyAdmins', 'Admins'], ['notifyOwner', 'The account'], ['email', 'Email']] as const).map(([k, l]) => (
                      <label key={k} className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand" disabled={!r.enabled} checked={r[k]} onChange={(e) => set(r.id, { [k]: e.target.checked })} /> {l}</label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        ))}
        <Card title="Keep the log">
          <div className="flex items-end gap-3">
            <Input label="Days to keep audit entries" type="number" min={30} max={3650} className="w-48" value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: Number(e.target.value) })} />
            <p className="pb-2 text-xs text-muted">Older entries are deleted automatically once a day (minimum 30 days).</p>
          </div>
        </Card>
        <ErrorNote error={save.error} />
        <div className="flex items-center justify-end gap-3">{saved && <span className="text-sm text-emerald-700">Saved</span>}<Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
      </div>
    </>
  )
}
