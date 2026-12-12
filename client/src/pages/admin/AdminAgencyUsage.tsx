// Admin → Agents & plans → Agency usage (owner, 29 Nov 2026: "which agency the plan, if he is using own WhatsApp or own mail or how many
// suppliers, all angles agency-wise or whole wide just a count; if I select WhatsApp, who is using, all dimensions").
// Tiles = whole-platform counts per feature (they follow the plan / market / status / search filters); click a tile = the agencies using it
// (or not using it); click an agency = every dimension for it. CSV of the list.
import { Fragment, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { money, PLAN_NAMES } from '../../lib/format'
import { csvText } from '../../lib/csv'
import { Card, Modal, PageHeader, Select, Spinner } from '../../components/ui'
import { PremiumBadge } from '../../components/PremiumBadge'
import type { PlanTier } from '../../lib/types'
import { brandName } from '../../lib/brand'

interface Feature { key: string; label: string; group: string; kind: 'yes' | 'count' | 'money'; agencies: number; total: number; hint?: string | null }
interface Row { id: number; name: string; email: string; city: string; market: string; plan: PlanTier; status: string; createdAt: string; v: Record<string, number> }
interface Report { agencies: number; plans: { key: string; count: number }[]; markets: { key: string; count: number }[]; features: Feature[]; rows: Row[]; rowsTotal: number; days: number }

// Finance level (owner, 29 Nov 2026: "one check box enable finance level, show amount and order by"): money columns in INR.
const FIN_COLS: [string, string][] = [['fin_paid_mp4', `Paid to ${brandName()}`], ['fin_spend', 'Add-on spend'], ['fin_fees', 'Platform fees'], ['fin_wallet', 'Wallet'], ['fin_sold', 'Sales'], ['fin_bought', 'Purchases']]
const COLS: [string, string][] = [['wa', 'WhatsApp'], ['mail_own', 'Own email'], ['gateway', 'Gateway'], ['supplier_api', 'Supplier APIs'], ['website', 'Website'], ['own_api', 'API'],
  ['staff', 'Staff'], ['suppliers', 'Suppliers'], ['buyers', 'Buyers'], ['listings', 'Listings'], ['sold', 'Sold'], ['bought', 'Bought']]

export default function AdminAgencyUsage() {
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const set = (k: string, val: string) => { const n = new URLSearchParams(params); if (val) n.set(k, val); else n.delete(k); if (k === 'feature') n.delete('not'); setParams(n, { replace: true }) }
  const [text, setText] = useState(get('q'))
  const [open, setOpen] = useState<number | null>(null)
  const qs = new URLSearchParams(Object.fromEntries(['plan', 'market', 'status', 'q', 'feature', 'not', 'days', 'finance', 'sort'].filter((k) => get(k)).map((k) => [k, get(k)]))).toString()
  const q = useQuery({ queryKey: ['admin', 'agency-usage', qs], queryFn: () => api.get<Report>(`/admin/agency-usage${qs ? '?' + qs : ''}`), placeholderData: (p) => p })
  const r = q.data
  const feature = get('feature'), not = get('not') === 'true', finance = get('finance') === 'true', sort = get('sort')
  const cols: [string, string][] = finance ? [...FIN_COLS, ...COLS] : COLS
  const sel = r?.features.find((f) => f.key === feature)
  const label = (k: string) => r?.features.find((f) => f.key === k)?.label ?? k
  const cell = (row: Row, k: string) => {
    const n = row.v[k]
    if (k === 'wa') return row.v.wa_own ? 'Own' : row.v.wa_mp4 ? `${brandName()}'s` : '—'
    if (!n) return '—'
    const kind = r?.features.find((f) => f.key === k)?.kind
    return kind === 'yes' ? '✓' : kind === 'money' ? money(n, 'INR') : n.toLocaleString()
  }
  const csv = () => {
    if (!r) return
    const keys = r.features.map((f) => f.key)
    const text = csvText([['ID', 'Agency', 'Email', 'City', 'Market', 'Plan', 'Status', ...r.features.map((f) => f.label)],
      ...r.rows.map((x) => [x.id, x.name, x.email, x.city, x.market, PLAN_NAMES[x.plan] ?? x.plan, x.status, ...keys.map((k) => x.v[k] ?? 0)])])
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = `agency-usage${feature ? '-' + feature : ''}.csv`; a.click()
  }
  const groups = r ? [...new Set(r.features.map((f) => f.group))].sort((a, b) => Number(b === 'Finance') - Number(a === 'Finance')) : []
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs font-semibold ${on ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/40'}`

  const listActions = !r ? null : (<div className="flex flex-wrap items-center gap-2">
              {sel && <div className="flex gap-1" data-usage-not>
                <button type="button" className={chip(!not)} onClick={() => set('not', '')}>Using</button>
                <button type="button" className={chip(not)} onClick={() => set('not', 'true')}>Not using</button>
              </div>}
              <button type="button" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold" onClick={csv} data-usage-csv><Download className="h-3.5 w-3.5" /> CSV</button>
            </div>)
  const listBody = !r ? null : (<>
            {r.rowsTotal > r.rows.length && <p className="mb-2 text-xs text-muted">Showing the first {r.rows.length.toLocaleString()}; narrow with the filters or download the CSV.</p>}
            {r.rows.length === 0 ? <p className="py-6 text-center text-sm text-muted">No agencies here.</p> : (
              <>
                <div className="max-md:hidden overflow-x-auto">
                  <table className="table w-full text-sm" data-usage-table>
                    <thead><tr><th className="text-left">Agency</th><th className="text-left">Plan</th>{sel && <th className="bg-brand/10 text-brand">{sel.label}</th>}{cols.filter(([k]) => k !== feature).map(([k, l]) => <th key={k} className={k === sort ? 'text-brand' : ''}>{l}{k === sort ? ' ↓' : ''}</th>)}</tr></thead>
                    <tbody>
                      {r.rows.map((x) => (
                        <Fragment key={x.id}>
                          <tr className="cursor-pointer" onClick={() => setOpen(open === x.id ? null : x.id)} data-usage-row={x.id}>
                            <td><p className="font-semibold">{x.name || x.email} <PremiumBadge id={x.id} compact /></p><p className="text-xs text-muted">{[x.city, x.market, x.status !== 'Active' ? x.status : ''].filter(Boolean).join(' · ')}</p></td>
                            <td className="whitespace-nowrap">{PLAN_NAMES[x.plan] ?? x.plan}</td>
                            {sel && <td className="bg-brand/5 text-center text-base font-bold" data-usage-value>{cell(x, sel.key)}</td>}
                            {cols.filter(([k]) => k !== feature).map(([k]) => <td key={k} className={`whitespace-nowrap ${k.startsWith('fin_') ? 'text-right' : 'text-center'} ${k === sort ? 'font-bold' : ''}`}>{cell(x, k)}</td>)}
                          </tr>
                          {open === x.id && <tr key={`d${x.id}`}><td colSpan={cols.length + 3}><div className="sticky left-0 max-w-[min(calc(75vw-4rem),calc(100vw-22rem))]"><Details x={x} label={label} r={r} /></div></td></tr>}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-2 md:hidden">
                  {r.rows.map((x) => (
                    <button key={x.id} type="button" className="card w-full p-3 text-left" onClick={() => setOpen(open === x.id ? null : x.id)}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><p className="truncate font-semibold">{x.name || x.email}</p><PremiumBadge id={x.id} compact /><p className="text-xs text-muted">{[x.city, x.market].filter(Boolean).join(' · ')}</p></div>
                        <span className="shrink-0 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">{PLAN_NAMES[x.plan] ?? x.plan}</span>
                      </div>
                      {sel && <p className="mt-1 text-sm">{sel.label}: <b>{cell(x, sel.key)}</b></p>}
                      {finance && sort && <p className="mt-1 text-sm">{label(sort)}: <b>{cell(x, sort)}</b></p>}
                      {open === x.id && <Details x={x} label={label} r={r} />}
                    </button>
                  ))}
                </div>
              </>
            )}
  </>)
  return (
    <div data-agency-usage>
      <PageHeader title="Agency usage" subtitle="Which agency uses what: plan, own WhatsApp, own email, gateway, supplier APIs, website, API, staff, suppliers, listings and activity. Counts are for the whole platform; click one to see the agencies." />
      {!r ? <Spinner /> : (
        <div className="space-y-5">
          <div className="card space-y-3 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <form className="relative min-w-0 flex-1 basis-56" onSubmit={(e) => { e.preventDefault(); set('q', text.trim()) }}>
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                <input className="input w-full pl-9" placeholder="Agency, email, city or ID (Enter)" value={text} onChange={(e) => setText(e.target.value)} data-usage-search />
              </form>
              <Select aria-label="Market" value={get('market')} onChange={(e) => set('market', e.target.value)} className="w-32">
                <option value="">All markets</option>{r.markets.map((m) => <option key={m.key} value={m.key}>{m.key} ({m.count})</option>)}
              </Select>
              <Select aria-label="Status" value={get('status')} onChange={(e) => set('status', e.target.value)} className="w-36">
                <option value="">Any status</option><option value="Active">Active</option><option value="Pending">Waiting approval</option><option value="Suspended">Suspended</option>
              </Select>
              <Select aria-label="Activity period" value={get('days') || '30'} onChange={(e) => set('days', e.target.value === '30' ? '' : e.target.value)} className="w-36">
                <option value="7">Activity: 7 days</option><option value="30">Activity: 30 days</option><option value="90">Activity: 90 days</option><option value="365">Activity: 1 year</option>
              </Select>
              <label className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm font-semibold" title="Show amounts per agency (INR) and sort by them">
                <input type="checkbox" checked={finance} onChange={(e) => { const n = new URLSearchParams(params); if (e.target.checked) { n.set('finance', 'true'); n.set('sort', 'fin_paid_mp4') } else { n.delete('finance'); n.delete('sort') } setParams(n, { replace: true }) }} data-usage-finance /> Finance level
              </label>
              {finance && <Select aria-label="Order by amount" value={sort} onChange={(e) => set('sort', e.target.value)} className="w-48" data-usage-sort>
                {FIN_COLS.map(([k, l]) => <option key={k} value={k}>Order by: {l}</option>)}
              </Select>}
            </div>
            <div className="flex flex-wrap gap-2" data-usage-plans>
              <button type="button" className={chip(!get('plan'))} onClick={() => set('plan', '')}>All plans ({r.plans.reduce((s, p) => s + p.count, 0)})</button>
              {r.plans.map((p) => <button key={p.key} type="button" className={chip(get('plan') === p.key)} onClick={() => set('plan', p.key)} data-usage-plan={p.key}>{PLAN_NAMES[p.key as PlanTier] ?? p.key} ({p.count})</button>)}
            </div>
          </div>

          <p className="text-sm text-muted"><b className="text-ink">{r.agencies.toLocaleString()}</b> agencies in this view{q.isFetching ? ' · updating…' : ''}</p>

          {groups.map((g) => (
            <section key={g}>
              <h2 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{g === 'Activity' ? `Activity (last ${r.days} days)` : g}</h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {r.features.filter((f) => f.group === g).map((f) => {
                  const pct = r.agencies ? Math.round((f.agencies / r.agencies) * 100) : 0
                  return (
                    <button key={f.key} type="button" title={f.hint ?? undefined} data-usage-tile={f.key} onClick={() => set('feature', feature === f.key ? '' : f.key)}
                      className={`card hx-lift p-3 text-left ${feature === f.key ? 'ring-2 ring-brand' : ''}`}>
                      <p className="truncate text-xs text-muted">{f.label}</p>
                      <p className="mt-1 text-xl font-bold"><span data-usage-count>{f.agencies.toLocaleString()}</span> <span className="text-xs font-medium text-muted">agencies · {pct}%</span></p>
                      {f.kind === 'count' && <p className="text-xs text-muted">Total {f.total.toLocaleString()}</p>}
                      {f.kind === 'money' && <p className="text-sm font-bold text-brand" data-usage-money={f.key}>{money(f.total, 'INR')}</p>}
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line-soft"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}

          {!sel && <Card title={`All agencies · ${r.rowsTotal.toLocaleString()}`} action={listActions}>{listBody}</Card>}
          {!sel && <p className="text-center text-xs text-muted">Click any tile above to see the agencies using it.</p>}
          <Modal open={!!sel} onClose={() => { set('feature', ''); setOpen(null) }} size="xl" title={sel ? <span data-usage-panel-title>{`${not ? 'Not using' : 'Using'}: ${sel.label} · ${r.rowsTotal.toLocaleString()} agencies`}</span> : ''}>
            {sel && <div data-usage-panel>
              {sel.hint && <p className="mb-2 text-xs text-muted">{sel.hint}</p>}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{listActions}<span className="text-xs text-muted">{[get('plan') && (PLAN_NAMES[get('plan') as PlanTier] ?? get('plan')), get('market'), get('status'), get('q') && `“${get('q')}”`].filter(Boolean).join(' · ') || 'All agencies'}</span></div>
              {listBody}
            </div>}
          </Modal>
        </div>
      )}
    </div>
  )
}

function Details({ x, label, r }: { x: Row; label: (k: string) => string; r: Report }) {
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-line-soft/40 p-3 text-left" data-usage-details>
      <p className="text-xs text-muted">{x.email} · ID {x.id} · joined {new Date(x.createdAt).toLocaleDateString()} · <Link className="font-semibold text-brand" to={`/admin/agents?q=${encodeURIComponent(x.email)}`} onClick={(e) => e.stopPropagation()}>Open in Agents</Link></p>
      {[...new Set(r.features.map((f) => f.group))].map((g) => (
        <div key={g} className="flex flex-wrap items-center gap-1.5">
          <span className="w-20 shrink-0 text-xs font-bold text-muted">{g}</span>
          {r.features.filter((f) => f.group === g).map((f) => {
            const n = x.v[f.key]
            return <span key={f.key} className={`rounded-full border px-2 py-0.5 text-xs ${n ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-line text-muted'}`}>{label(f.key)}{n ? (f.kind === 'count' ? `: ${n.toLocaleString()}` : ' ✓') : ': no'}</span>
          })}
        </div>
      ))}
    </div>
  )
}
