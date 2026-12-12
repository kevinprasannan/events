// Admin → Agents & plans → Sign-up interest (owner, 30 Nov 2026): what each new agency said it wants at sign-up, a "ready to upgrade" list
// (wants to sell / needs a website or API / picked a paid plan, but still on a lower plan, or in its free trial) with Promote (the normal
// Change plan on Agents), filters, and the settings (required, free trial days and plans, manager alert, dashboard nudge).
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Rocket } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, Card, ErrorNote, PageHeader, Spinner } from '../../components/ui'
import type { InterestOptions } from '../../components/SignupInterest'
import { brandName } from '../../lib/brand'

interface Rec { wants: string; products: string[]; plan?: string | null; volume?: string | null; staff?: string | null; needs: string[]; at: string; trialTier?: string | null; trialUntil?: string | null }
interface Lead { id: number; agencyName: string; name: string; city: string; phone: string; email: string; status: string; currentPlan: string; joined: string; managerName?: string | null; interest: Rec; suggested?: string | null; suggestedName?: string | null; ready: boolean; trialActive: boolean }
interface Settings { enabled: boolean; wantsRequired: boolean; trialDays: number; trialPlans: string[]; alertManager: boolean; alertAll: boolean; nudge: boolean }
interface View { items: Lead[]; settings: Settings; options: InterestOptions; counts: { total: number; ready: number; sell: number; trials: number; last30: number; byPlan: Record<string, number>; byProduct: Record<string, number> } }

const label = (list: { value: string; label: string }[], v?: string | null) => list.find((x) => x.value === v)?.label ?? v ?? ''

export default function AdminSignupInterest() {
  const [params, setParams] = useSearchParams()
  const f = { wants: params.get('wants') ?? '', product: params.get('product') ?? '', plan: params.get('plan') ?? '', ready: params.get('ready') === '1', q: params.get('q') ?? '', manager: params.get('manager') ?? '' }
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const qs = new URLSearchParams({ ...(f.wants && { wants: f.wants }), ...(f.product && { product: f.product }), ...(f.plan && { plan: f.plan }), ...(f.ready && { ready: 'true' }), ...(f.q && { q: f.q }), ...(f.manager && { manager: f.manager }) })
  const q = useQuery({ queryKey: ['admin-signup-interest', qs.toString()], queryFn: () => api.get<View>(`/admin/signup-interest?${qs}`) })
  const [showSettings, setShowSettings] = useState(params.get('tab') === 'settings')
  const v = q.data
  return (
    <div data-admin-interest>
      <PageHeader title="Sign-up interest" subtitle="What new agencies told us at sign-up: buy or sell, products, the plan they want, size and needs. Everyone starts on the free plan; promote the ones ready to upgrade." />
      {!v ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            {([['Answered', v.counts.total, ''], ['Ready to upgrade', v.counts.ready, 'ready'], ['Want to sell', v.counts.sell, 'sell'], ['In a free trial', v.counts.trials, ''], ['Last 30 days', v.counts.last30, '']] as const).map(([l, n, k]) => (
              <button key={l} type="button" onClick={() => { if (k === 'ready') set('ready', f.ready ? '' : '1'); else if (k === 'sell') set('wants', f.wants === 'sell' ? '' : 'sell') }}
                className={`card p-3 text-start ${(k === 'ready' && f.ready) || (k === 'sell' && f.wants === 'sell') ? 'ring-2 ring-brand' : ''}`} data-interest-tile={k || l}>
                <p className="text-xs text-muted">{l}</p><p className="text-2xl font-bold">{n}</p>
              </button>
            ))}
          </div>
          <Card className="mb-4">
            <div className="flex flex-wrap items-end gap-2">
              <input className="input w-56" placeholder="Search agency, name, phone, city" defaultValue={f.q} onKeyDown={(e) => { if (e.key === 'Enter') set('q', (e.target as HTMLInputElement).value) }} />
              <select className="input w-auto" value={f.wants} onChange={(e) => set('wants', e.target.value)}><option value="">Buy / sell: all</option>{v.options.wants.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select>
              <select className="input w-auto" value={f.product} onChange={(e) => set('product', e.target.value)}><option value="">All products</option>{v.options.products.map((w) => <option key={w.value} value={w.value}>{w.label}{v.counts.byProduct[w.value] ? ` (${v.counts.byProduct[w.value]})` : ''}</option>)}</select>
              <select className="input w-auto" value={f.plan} onChange={(e) => set('plan', e.target.value)}><option value="">Any plan interest</option>{v.options.plans.map((w) => <option key={w.value} value={w.value}>{w.label}{v.counts.byPlan[w.value] ? ` (${v.counts.byPlan[w.value]})` : ''}</option>)}</select>
              <select className="input w-auto" value={f.manager} onChange={(e) => set('manager', e.target.value)}><option value="">All managers</option><option value="me">My agencies</option></select>
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.ready} onChange={(e) => set('ready', e.target.checked ? '1' : '')} data-interest-ready /> Ready to upgrade</label>
              <Button size="sm" variant="outline" className="ms-auto" onClick={() => setShowSettings((s) => !s)} data-interest-settings-open>Settings</Button>
            </div>
          </Card>
          {showSettings && <SettingsCard s={v.settings} options={v.options} onSaved={() => void q.refetch()} />}
          <Card title={`Agencies · ${v.items.length}`}>
            {v.items.length === 0 ? <p className="py-6 text-center text-sm text-muted">No sign-up answers match.</p> : (
              <ul className="divide-y divide-line-soft">
                {v.items.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-start gap-3 py-3" data-interest-row={x.id}>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{x.agencyName} <span className="font-normal text-muted">· {x.name} · {x.city} · {x.phone}</span></p>
                      <p className="mt-0.5 text-sm">
                        <span className={`me-1 rounded-full px-2 py-0.5 text-xs font-semibold ${x.interest.wants === 'buy' ? 'bg-blue-100 text-blue-900' : 'bg-green-100 text-green-900'}`}>{label(v.options.wants, x.interest.wants)}</span>
                        {x.interest.plan && <span className="me-1 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-900">Wants {label(v.options.plans, x.interest.plan)}</span>}
                        {x.trialActive && <span className="me-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Trial until {date(x.interest.trialUntil!)}</span>}
                        {x.ready && <span className="me-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" data-interest-ready-chip>Ready to upgrade{x.suggestedName ? ` → ${x.suggestedName}` : ''}</span>}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Now on {x.currentPlan} · {x.status} · joined {date(x.joined)}{x.managerName ? ` · manager ${x.managerName}` : ' · no manager'}
                        {x.interest.products.length > 0 && <> · {x.interest.products.map((p) => label(v.options.products, p)).join(', ')}</>}
                        {x.interest.volume && <> · {label(v.options.volumes, x.interest.volume)}</>}
                        {x.interest.staff && <> · team {label(v.options.staff, x.interest.staff)}</>}
                        {x.interest.needs.length > 0 && <> · needs {x.interest.needs.map((n) => label(v.options.needs, n)).join(', ')}</>}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <a href={`tel:${x.phone}`} className="rounded-lg border border-line px-2.5 py-1.5 text-sm">Call</a>
                      <Link to={`/admin/agents?q=${encodeURIComponent(x.email)}`} className="inline-flex items-center gap-1 rounded-lg bg-brand px-2.5 py-1.5 text-sm font-semibold text-on-brand" data-interest-promote>
                        <Rocket className="size-3.5" /> Promote
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function SettingsCard({ s, options, onSaved }: { s: Settings; options: InterestOptions; onSaved: () => void }) {
  const [f, setF] = useState(s)
  const save = useMutation({ mutationFn: () => api.put('/admin/signup-interest/settings', f), onSuccess: onSaved })
  const tick = (k: 'enabled' | 'wantsRequired' | 'alertManager' | 'alertAll' | 'nudge', l: string) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {l}</label>
  return (
    <Card title="Sign-up interest settings" className="mb-4">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-interest-settings>
        {tick('enabled', 'Ask the interest questions on sign-up')}
        {tick('wantsRequired', '"Buy, sell or both" is required (not for agents joining by a join link or referral code)')}
        {tick('alertManager', `Alert the account manager (or ${brandName()} admins when there is none) when a sign-up wants to sell, a paid plan or extras`)}
        {tick('alertAll', `Alert ${brandName()} admins about every new sign-up (buyers too) with what it wants; opens the agency on Agents`)}
        {tick('nudge', 'Show agencies a dashboard card with the plan that fits their answers')}
        <div className="rounded-lg border border-line-soft p-3">
          <label className="flex items-center gap-2 text-sm">Free trial of the plan they pick: <input type="number" min={0} max={90} className="input w-20" value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: Math.max(0, Number(e.target.value) || 0) })} data-interest-trial-days /> days (0 = no trial)</label>
          <div className="mt-2 flex flex-wrap gap-3">
            {options.plans.filter((p) => p.value !== 'Basic' && p.value !== 'unsure').map((p) => (
              <label key={p.value} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.trialPlans.includes(p.value)} onChange={(e) => setF({ ...f, trialPlans: e.target.checked ? [...f.trialPlans, p.value] : f.trialPlans.filter((x) => x !== p.value) })} /> {p.label}</label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">The trial starts at sign-up, sends the usual "plan ends in N days" reminders, has no grace days and then moves the agency back to the free plan (listings paused, not deleted) unless they pay on Plans.</p>
        </div>
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending}>Save</Button>
      </form>
    </Card>
  )
}
