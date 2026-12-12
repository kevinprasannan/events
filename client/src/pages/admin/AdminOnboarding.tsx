// Admin → Agents & plans → Account managers (owner, 26 Nov 2026): agencies by how they came to know us and by account manager,
// plus the settings (sign-up options, auto-assign, alerts). Super admin saves the settings.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus, Settings2, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Button, Card, ErrorNote, PageHeader, Select, Spinner } from '../../components/ui'
import { TargetCards } from '../../components/Targets'
import { OTHER, useManagers } from '../../components/Onboarding'
import { brandName } from '../../lib/brand'

interface Settings { sources: string[]; sourceRequired: boolean; autoAssign: 'off' | 'turn' | 'market'; pool: number[]; byMarket: Record<string, number>; alertManager: boolean; showToAgency: boolean }
interface Row { key: string; label: string; agencies: number; active: number; pending: number; paying: number; newThisMonth: number; planEnding30: number; bookings30: number; sales30: Record<string, number> }
interface Report { bySource: Row[]; byManager: Row[]; total: number; unassigned: number; noSource: number }
const MARKETS: [string, string][] = [['IN', 'India'], ['AE', 'UAE'], ['US', 'USA']]

export default function AdminOnboarding() {
  const report = useQuery({ queryKey: ['admin', 'onboard-report'], queryFn: () => api.get<Report>('/admin/onboarding/report') })
  const r = report.data
  return (
    <>
      <PageHeader title="Account managers & sign-up sources" subtitle={`Who looks after each agency, and how agencies came to know ${brandName()}`} />
      {!r ? <Spinner /> : (
        <div className="space-y-6">
          <TargetCards scope="admin" mine hideEmpty title="My target as account manager" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="card p-4"><p className="text-xs text-muted">Agencies</p><p className="text-2xl font-bold">{r.total}</p></div>
            <Link to="/admin/agents?manager=none" className="card p-4 hover:border-brand/40"><p className="text-xs text-muted">Without a manager</p><p className="text-2xl font-bold text-amber-700">{r.unassigned}</p></Link>
            <Link to="/admin/agents?source=none" className="card p-4 hover:border-brand/40"><p className="text-xs text-muted">Source not known</p><p className="text-2xl font-bold">{r.noSource}</p></Link>
          </div>
          <Table title="By account manager" rows={r.byManager} link={(k) => `/admin/agents?manager=${k === '0' ? 'none' : k}`} data="manager" />
          <Table title="By how they came to know us" rows={r.bySource} link={(k) => `/admin/agents?source=${k === '' ? 'none' : encodeURIComponent(k)}`} data="source" />
          <SettingsCard />
        </div>
      )}
    </>
  )
}

function Table({ title, rows, link, data }: { title: string; rows: Row[]; link: (k: string) => string; data: string }) {
  return (
    <Card title={title}>
      <div className="overflow-x-auto" data-onboard-table={data}>
        <table className="table min-w-[760px]">
          <thead><tr><th /><th className="text-right">Agencies</th><th className="text-right">Active</th><th className="text-right">Waiting approval</th><th className="text-right">Paying plan</th><th className="text-right">New this month</th><th className="text-right" title="Paid plans ending in the next 30 days">Plan ends ≤ 30 d</th><th className="text-right" title="Confirmed bookings sold or bought in the last 30 days">Bookings 30 d</th><th className="text-right">Sales 30 d</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} data-onboard-row={x.key}>
                <td><Link to={link(x.key)} className="font-semibold text-brand">{x.label}</Link></td>
                <td className="text-right tabular-nums">{x.agencies}</td>
                <td className="text-right tabular-nums">{x.active}</td>
                <td className="text-right tabular-nums">{x.pending || '—'}</td>
                <td className="text-right tabular-nums">{x.paying || '—'}</td>
                <td className="text-right tabular-nums">{x.newThisMonth || '—'}</td>
                <td className={`text-right tabular-nums ${x.planEnding30 ? 'font-semibold text-amber-700' : ''}`}>{x.planEnding30 || '—'}</td>
                <td className="text-right tabular-nums">{x.bookings30 || '—'}</td>
                <td className="text-right text-xs tabular-nums">{Object.keys(x.sales30).length ? Object.entries(x.sales30).map(([c, v]) => <div key={c}>{money(v, c)}</div>) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function SettingsCard() {
  const qc = useQueryClient()
  const managers = useManagers()
  const { data } = useQuery({ queryKey: ['admin', 'onboard-settings'], queryFn: () => api.get<Settings>('/admin/onboarding/settings') })
  const [f, setF] = useState<Settings | null>(null)
  const [add, setAdd] = useState('')
  useEffect(() => { if (data && !f) setF(data) }, [data, f])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/onboarding/settings', f), onSuccess: (s) => { setF(s); void qc.invalidateQueries({ queryKey: ['heard-from'] }); void qc.invalidateQueries({ queryKey: ['admin'] }) } })
  if (!f) return <Spinner />
  const list = f.sources.filter((s) => s !== OTHER)
  const setList = (l: string[]) => setF({ ...f, sources: [...l, OTHER] })
  const move = (i: number, d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); setList(l) }
  const active = (managers.data ?? []).filter((m) => m.active)
  const tick = (k: 'sourceRequired' | 'alertManager' | 'showToAgency', label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}</label>
  )
  return (
    <Card title={<span className="flex items-center gap-2"><Settings2 className="size-4" /> Settings</span>}>
      <div className="grid gap-6 lg:grid-cols-2" data-onboard-settings>
        <div>
          <p className="label">"How did you come to know about us?" options</p>
          <ul className="space-y-1">
            {list.map((s, i) => (
              <li key={s} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-sm">
                <span className="flex-1">{s}</span>
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Up" className="p-1 text-muted disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
                <button type="button" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Down" className="p-1 text-muted disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
                <button type="button" onClick={() => setList(list.filter((x) => x !== s))} aria-label={`Remove ${s}`} className="p-1 text-red-600"><Trash2 className="size-3.5" /></button>
              </li>
            ))}
            <li className="rounded-lg border border-dashed border-line px-2 py-1 text-sm text-muted">Other (the agency types where) · always last</li>
          </ul>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = add.trim(); if (v && !list.some((x) => x.toLowerCase() === v.toLowerCase())) setList([...list, v]); setAdd('') }}>
            <input className="input flex-1" placeholder="Add an option, e.g. IATA meet-up" value={add} onChange={(e) => setAdd(e.target.value)} maxLength={80} data-onboard-add />
            <Button type="submit" variant="outline"><Plus className="size-4" /> Add</Button>
          </form>
          <div className="mt-3 space-y-1.5">{tick('sourceRequired', 'Compulsory on sign-up (agencies joining by a link or referral code are counted as "Referred by an agency")')}</div>
        </div>
        <div className="space-y-4">
          <Select label="New sign-ups get a manager" value={f.autoAssign} onChange={(e) => setF({ ...f, autoAssign: e.target.value as Settings['autoAssign'] })} data-onboard-auto>
            <option value="off">Off: admin assigns by hand</option>
            <option value="turn">In turn: the manager with the fewest agencies</option>
            <option value="market">By market (India / UAE / USA), else in turn</option>
          </Select>
          {f.autoAssign !== 'off' && (
            <div>
              <p className="label">Managers who take new sign-ups in turn</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {active.map((m) => (
                  <label key={m.id} className="flex items-center gap-2 text-sm"><input type="checkbox" data-onboard-pool={m.id} checked={f.pool.includes(m.id)} onChange={(e) => setF({ ...f, pool: e.target.checked ? [...f.pool, m.id] : f.pool.filter((x) => x !== m.id) })} /> {m.name} <span className="text-xs text-muted">({m.agencies})</span></label>
                ))}
              </div>
            </div>
          )}
          {f.autoAssign === 'market' && (
            <div className="grid gap-2 sm:grid-cols-3">
              {MARKETS.map(([code, name]) => (
                <Select key={code} label={name} value={String(f.byMarket[code] ?? '')} onChange={(e) => { const b = { ...f.byMarket }; if (e.target.value) b[code] = Number(e.target.value); else delete b[code]; setF({ ...f, byMarket: b }) }}>
                  <option value="">In turn</option>
                  {active.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            {tick('alertManager', 'The manager gets their agencies\' alerts (new sign-up, plan ending / ended / changed, suspended, fee bill overdue)')}
            {tick('showToAgency', 'Show agencies their account manager (name, phone, email, WhatsApp) on the Dashboard and My Profile')}
          </div>
        </div>
      </div>
      <ErrorNote error={save.error} />
      <div className="mt-4 flex items-center gap-3">
        <Button onClick={() => save.mutate()} loading={save.isPending} data-onboard-save>Save settings</Button>
        <span className="text-xs text-muted">Only a Super admin can save. Assign managers to agencies from Agents → Manager.</span>
      </div>
    </Card>
  )
}
