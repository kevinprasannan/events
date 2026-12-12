// CRM usage pricing (owner, 28 Nov 2026: "CRM usage based amount + usage cost"; chose leads, emails, staff seats and automation; a free amount per
// plan each month, then the Wallet & Services wallet; nothing blocked when the wallet is empty, the amount shows as due; off until admin sets prices).
// CrmCostCard: the agency's usage and cost this month (CRM dashboard, Wallet & Services). AdminCrmPricing: admin settings + every agency.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Coins, Play, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { Button, Card, ErrorNote, Input, Spinner, cx } from './ui'

export interface CrmCostLine { key: string; label: string; unit: string; used: number; free: number; billable: number; charged: number; due: number; price: number; chargedAmount: number; dueAmount: number }
export interface CrmCost { enabled: boolean; month: string; plan: string; lines: CrmCostLine[]; charged: number; due: number; wallet: number; currency: string }
interface Price { price: number; free: Record<string, number> }
interface Settings { enabled: boolean; leads: Price; emails: Price; seats: Price; automation: Price; remind: boolean }
interface Row { agencyId: number; agency: string; plan: string; leads: number; emails: number; seats: number; automation: number; charged: number; due: number }

const inr = (v: number) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const PLANS = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']] as const
const KINDS = [['leads', 'Leads', 'per lead'], ['emails', 'Emails', 'per email'], ['seats', 'Staff seats', 'per staff login a month'], ['automation', 'Automation', 'per auto-fill']] as const

/** The table of one agency's usage and cost this month. */
function CostTable({ d }: { d: CrmCost }) {
  return (
    <div className="table-wrap">
      <table className="table text-sm" data-crm-cost-table>
        <thead><tr><th>What</th><th className="text-right">Used</th><th className="text-right">Free</th><th className="text-right">Price</th><th className="text-right">Charged</th><th className="text-right">Due</th></tr></thead>
        <tbody>
          {d.lines.map((l) => (
            <tr key={l.key} data-crm-cost={l.key}>
              <td className="font-medium">{l.label}</td>
              <td className="text-right tabular-nums">{l.used}</td>
              <td className="text-right tabular-nums text-muted">{l.free}</td>
              <td className="text-right tabular-nums text-muted">{inr(l.price)}</td>
              <td className="text-right tabular-nums">{l.chargedAmount ? inr(l.chargedAmount) : '—'}</td>
              <td className={cx('text-right tabular-nums', l.dueAmount > 0 && 'font-semibold text-amber-700')}>{l.dueAmount ? inr(l.dueAmount) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** "CRM usage & cost" for the agency: nothing when CRM pricing is off. */
export function CrmCostCard({ compact }: { compact?: boolean }) {
  const q = useQuery({ queryKey: ['crm-cost'], queryFn: () => api.get<CrmCost>('/crm/usage'), staleTime: 60_000 })
  const d = q.data
  if (!d?.enabled) return null
  const over = d.lines.some((l) => l.used > l.free)
  return (
    <div data-crm-cost-card>
    <Card title={<span className="flex items-center gap-2"><Coins className="size-4 text-brand" /> CRM usage &amp; cost · {monthName(d.month)}</span>}>
      <p className="mb-3 text-sm text-muted">
        Each month your plan includes a free amount of CRM use. Above it, each item is charged from your Wallet &amp; Services wallet. Nothing is ever stopped:
        if the wallet is short the amount shows as due and is charged when you top up.
      </p>
      {!compact && <CostTable d={d} />}
      {compact && (
        <div className="flex flex-wrap gap-2 text-sm">
          {d.lines.map((l) => <span key={l.key} className={cx('rounded-full border px-2.5 py-1', l.used > l.free ? 'border-amber-300 bg-amber-50' : 'border-line bg-white')}>{l.label}: <b className="tabular-nums">{l.used}</b> / {l.free} free</span>)}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <span>Charged this month <b className="tabular-nums">{inr(d.charged)}</b></span>
        <span className={cx(d.due > 0 && 'font-semibold text-amber-700')} data-crm-due>Due <b className="tabular-nums">{inr(d.due)}</b></span>
        <span className="text-muted">Wallet {inr(d.wallet)}</span>
        {d.due > 0 && <Link to="/app/price-service" className="ml-auto inline-flex items-center gap-1.5 font-semibold text-brand underline"><Wallet className="size-4" /> Top up the wallet</Link>}
        {!over && <span className="ml-auto text-xs text-emerald-700">All within your free amount.</span>}
      </div>
    </Card>
    </div>
  )
}

/** Admin → CRM usage & data → Usage pricing. */
export function AdminCrmPricing() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-crm-billing'], queryFn: () => api.get<{ settings: Settings; agencies: Row[] }>('/admin/crm-billing') })
  const [s, setS] = useState<Settings | null>(null)
  useEffect(() => { if (q.data && !s) setS(q.data.settings) }, [q.data, s])
  const save = useMutation({ mutationFn: (v: Settings) => api.put<Settings>('/admin/crm-billing', v), onSuccess: (v) => { setS(v); void qc.invalidateQueries({ queryKey: ['admin-crm-billing'] }) } })
  const run = useMutation({ mutationFn: () => api.post('/admin/crm-billing/run', {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-crm-billing'] }) })
  const [open, setOpen] = useState<number | null>(null)
  const one = useQuery({ enabled: open != null, queryKey: ['admin-crm-billing', open], queryFn: () => api.get<CrmCost>(`/admin/crm-billing/${open}`) })
  if (q.isLoading || !s) return <Spinner />
  const setP = (k: (typeof KINDS)[number][0], p: Partial<Price>) => setS({ ...s, [k]: { ...s[k], ...p } })
  const rows = q.data?.agencies ?? []
  return (
    <div className="space-y-4" data-admin-crm-pricing>
      <Card title="CRM usage pricing">
        <p className="mb-3 text-sm text-muted">
          Agencies pay for CRM use above a free amount per plan each month, from their Wallet &amp; Services wallet (charged every hour). Leads = new own,
          website and email leads (not spam, not network bookings); emails = received into a lead + replies sent; staff seats = staff logins that
          worked in the CRM that month (the owner is free); automation = "fill from customer data". AI reading and WhatsApp are charged by their own
          add-ons, never twice. Nothing is blocked when a wallet is empty: the amount is due and the agency is reminded once a day.
        </p>
        <label className="mb-2 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} data-crm-pricing-on /> Charge CRM usage</label>
        <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={s.remind} onChange={(e) => setS({ ...s, remind: e.target.checked })} /> Remind agencies about an unpaid amount (once a day)</label>
        <div className="table-wrap">
          <table className="table text-sm">
            <thead><tr><th>What</th><th>Price (₹)</th>{PLANS.map(([k, l]) => <th key={k} className="text-right">Free: {l}</th>)}</tr></thead>
            <tbody>
              {KINDS.map(([k, label, per]) => (
                <tr key={k}>
                  <td className="font-medium">{label}<span className="block text-xs text-muted">{per}</span></td>
                  <td><Input type="number" min={0} step="0.5" className="w-24" value={s[k].price} onChange={(e) => setP(k, { price: Number(e.target.value) })} data-price={k} /></td>
                  {PLANS.map(([p]) => (
                    <td key={p} className="text-right"><Input type="number" min={0} className="ml-auto w-20" value={s[k].free[p] ?? 0} onChange={(e) => setP(k, { free: { ...s[k].free, [p]: Number(e.target.value) } })} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ErrorNote error={save.error || run.error} />
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="outline" loading={run.isPending} onClick={() => run.mutate()} disabled={!q.data?.settings.enabled}><Play className="size-4" /> Charge now</Button>
          <Button loading={save.isPending} onClick={() => save.mutate(s)} data-crm-pricing-save>Save</Button>
        </div>
      </Card>

      <Card title={`Agencies this month (${rows.length})`}>
        {rows.length === 0 ? <p className="text-sm text-muted">No CRM use this month yet.</p> : (
          <div className="table-wrap">
            <table className="table text-sm" data-crm-billing-rows>
              <thead><tr><th>Agency</th><th className="text-right">Leads</th><th className="text-right">Emails</th><th className="text-right">Seats</th><th className="text-right">Auto-fills</th><th className="text-right">Charged</th><th className="text-right">Due</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.agencyId} className="cursor-pointer" onClick={() => setOpen(r.agencyId)}>
                    <td><span className="font-semibold text-brand">{r.agency}</span><span className="block text-xs text-muted">{r.plan}</span></td>
                    <td className="text-right tabular-nums">{r.leads}</td>
                    <td className="text-right tabular-nums">{r.emails}</td>
                    <td className="text-right tabular-nums">{r.seats}</td>
                    <td className="text-right tabular-nums">{r.automation}</td>
                    <td className="text-right tabular-nums">{r.charged ? inr(r.charged) : '—'}</td>
                    <td className={cx('text-right tabular-nums', r.due > 0 && 'font-semibold text-amber-700')}>{r.due ? inr(r.due) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {open != null && (
          <div className="mt-4 rounded-xl border border-line p-3" data-crm-billing-one>
            <div className="mb-2 flex items-center justify-between text-sm font-semibold"><span>{rows.find((r) => r.agencyId === open)?.agency}</span><button type="button" className="text-xs text-muted underline" onClick={() => setOpen(null)}>Close</button></div>
            {one.data ? <CostTable d={one.data} /> : <Spinner />}
          </div>
        )}
      </Card>
    </div>
  )
}
