import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { PLAN_NAMES, date, money } from '../../lib/format'
import type { BillingSettings, PlanTier, SellerAccountRow, Usage } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, cx } from '../../components/ui'

const TIERS: PlanTier[] = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']

/** Admin: what sellers pay for the price-check service, and their accounts. */
export default function AdminBilling() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['admin', 'billing'], queryFn: () => api.get<BillingSettings>('/admin/deals/billing') })
  const accounts = useQuery({ queryKey: ['admin', 'billing-accounts'], queryFn: () => api.get<SellerAccountRow[]>('/admin/deals/accounts') })
  const [s, setS] = useState<BillingSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [open, setOpen] = useState<SellerAccountRow | null>(null)
  useEffect(() => { if (data && !s) setS(data) }, [data, s])
  const save = useMutation({
    mutationFn: () => api.put<{ message: string }>('/admin/deals/billing', s),
    onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin', 'billing'] }) },
  })
  if (!s) return <Spinner />
  const set = <K extends keyof BillingSettings>(k: K, v: BillingSettings[K]) => { setMsg(null); setS({ ...s, [k]: v }) }
  const num = (k: keyof BillingSettings) => (e: { target: { value: string } }) => set(k, Number(e.target.value) as never)
  const totals = (accounts.data ?? []).reduce((t, a) => ({ month: t.month + a.spentThisMonth, owed: t.owed + a.outstanding, wallets: t.wallets + a.walletBalance }), { month: 0, owed: 0, wallets: 0 })

  return (
    <>
      <PageHeader title="Service billing" subtitle="Charge sellers for price checks and featured placement. Set a cheaper prepaid rate and a higher pay-later rate so prepaying pays off." />
      <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="space-y-5">
        <Card>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 size-4 accent-brand" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} />
            <span><b>Charge sellers for the price service</b><br /><span className="text-sm text-muted">Off = everything is free and the platform pays the API cost.</span></span>
          </label>
          <div className={cx('mt-4 grid gap-2 sm:grid-cols-3', !s.enabled && 'pointer-events-none opacity-50')}>
            {([['chargeAutoChecks', 'Automatic checks', 'Background re-checks of advertised listings'], ['chargeManualChecks', '"Check now"', 'On-demand checks from the listing form'], ['chargeFeatured', 'Featured placement', 'Top spot in the lowest-fare deals']] as const).map(([k, t, d]) => (
              <label key={k} className="flex items-start gap-2 rounded-lg border border-line p-3 text-sm">
                <input type="checkbox" className="mt-1 accent-brand" checked={s[k]} onChange={(e) => set(k, e.target.checked)} />
                <span><b>{t}</b><br /><span className="text-xs text-muted">{d}</span></span>
              </label>
            ))}
          </div>
        </Card>

        <div className={cx('grid gap-5 lg:grid-cols-3', !s.enabled && 'pointer-events-none opacity-50')}>
          <Card title={<Toggle on={s.prepaidEnabled} onChange={(v) => set('prepaidEnabled', v)}>Prepaid wallet</Toggle>}>
            <div className="space-y-3">
              <Input label="Per check (₹)" type="number" min={0} step="0.01" value={s.prepaidRate} onChange={num('prepaidRate')} />
              <Input label="Featured, per period (₹)" type="number" min={0} step="1" value={s.featuredPrepaid} onChange={num('featuredPrepaid')} />
              <Input label="Minimum top-up (₹)" type="number" min={0} step="1" value={s.minTopUp} onChange={num('minTopUp')} />
            </div>
          </Card>
          <Card title={<Toggle on={s.payLaterEnabled} onChange={(v) => set('payLaterEnabled', v)}>Pay later</Toggle>}>
            <div className="space-y-3">
              <Input label="Per check (₹)" type="number" min={0} step="0.01" value={s.payLaterRate} onChange={num('payLaterRate')} hint={s.payLaterRate <= s.prepaidRate ? 'Tip: keep this above the prepaid rate' : undefined} />
              <Input label="Featured, per period (₹)" type="number" min={0} step="1" value={s.featuredPayLater} onChange={num('featuredPayLater')} />
              <Input label="Default bill limit (₹)" type="number" min={0} step="1" value={s.payLaterLimit} onChange={num('payLaterLimit')} hint="Per seller; change it for one seller below" />
            </div>
          </Card>
          <Card title={<Toggle on={s.subscriptionEnabled} onChange={(v) => set('subscriptionEnabled', v)}>Monthly subscription</Toggle>}>
            <div className="space-y-3">
              <Input label="Fee per 30 days (₹)" type="number" min={0} step="1" value={s.subscriptionFee} onChange={num('subscriptionFee')} />
              <Input label="Checks included" type="number" min={0} step="1" value={s.subscriptionChecks} onChange={num('subscriptionChecks')}
                hint={s.subscriptionChecks > 0 ? `≈ ₹${(s.subscriptionFee / s.subscriptionChecks).toFixed(2)} per check` : undefined} />
              <Input label="Featured period (days)" type="number" min={1} max={365} value={s.featuredDays} onChange={num('featuredDays')} />
            </div>
          </Card>
        </div>

        <Card title="Free checks included in each plan (per month)" className={cx(!s.enabled && 'pointer-events-none opacity-50')}>
          <div className="grid gap-3 sm:grid-cols-5">
            {TIERS.map((t) => <Input key={t} label={PLAN_NAMES[t]} type="number" min={0} value={s.planFreeChecks[t] ?? 0} onChange={(e) => set('planFreeChecks', { ...s.planFreeChecks, [t]: Number(e.target.value) })} />)}
          </div>
          <p className="mt-2 text-xs text-muted">Order for each check: plan's free checks → active subscription → wallet (prepaid) or bill (pay later), whichever the seller chose.</p>
        </Card>

        <div className="flex items-center gap-3">
          <Button type="submit" loading={save.isPending}>Save billing</Button>
          {msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}
          <ErrorNote error={save.error} />
        </div>
      </form>

      <Card className="mt-6 overflow-hidden" title="Seller accounts">
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <span>Charged this month: <b>{money(totals.month)}</b></span>
          <span>Unpaid bills: <b>{money(totals.owed)}</b></span>
          <span>Wallet balances held: <b>{money(totals.wallets)}</b></span>
        </div>
        {!accounts.data?.length ? <p className="text-sm text-muted">No seller has used the price service yet.</p> : (
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Seller</th><th>Method</th><th className="text-right">Wallet</th><th className="text-right">Bill due</th><th className="text-right">Checks (month)</th><th className="text-right">Charged (month)</th><th className="text-right">Total</th><th></th></tr></thead>
              <tbody>
                {accounts.data.map((a) => (
                  <tr key={a.userId}>
                    <td><b>{a.agencyName}</b><br /><span className="text-xs text-muted">{PLAN_NAMES[a.plan]}</span></td>
                    <td><Badge tone={a.method === 'PayLater' ? 'amber' : a.method === 'Subscription' ? 'blue' : 'green'}>{a.method === 'PayLater' ? 'Pay later' : a.method}</Badge>
                      {a.subscriptionUntil && new Date(a.subscriptionUntil) > new Date() && <p className="text-[11px] text-muted">sub. to {date(a.subscriptionUntil)}</p>}</td>
                    <td className="text-right tabular-nums">{money(a.walletBalance)}</td>
                    <td className="text-right tabular-nums">{money(a.outstanding)}<p className="text-[11px] text-muted">limit {money(a.payLaterLimit)}</p></td>
                    <td className="text-right tabular-nums">{a.checksThisMonth}</td>
                    <td className="text-right tabular-nums">{money(a.spentThisMonth)}</td>
                    <td className="text-right tabular-nums">{money(a.spentTotal)}</td>
                    <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setOpen(a)}><Wallet className="size-4" /> Manage</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <AccountModal row={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={on} onChange={(e) => onChange(e.target.checked)} /> {children}</label>
}

function AccountModal({ row, onClose }: { row: SellerAccountRow; onClose: () => void }) {
  const qc = useQueryClient()
  const usage = useQuery({ queryKey: ['admin', 'usage', row.userId], queryFn: () => api.get<Usage[]>(`/admin/deals/accounts/${row.userId}/usage`) })
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [limit, setLimit] = useState(String(row.payLaterLimit))
  const m = useMutation({
    mutationFn: () => api.post(`/admin/deals/accounts/${row.userId}/adjust`, { amount: Number(amount || 0), note, payLaterLimit: Number(limit) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={row.agencyName} size="lg">
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <Input label="Wallet credit / debit (₹)" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 100 or -50" hint={`Balance ${money(row.walletBalance)}`} />
        <Input label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Goodwill credit" />
        <Input label="Pay-later limit (₹)" type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} />
        <div className="sm:col-span-3"><ErrorNote error={m.error} /><Button type="submit" loading={m.isPending}>Save</Button></div>
      </form>
      <h3 className="mt-5 mb-2 font-semibold">Statement</h3>
      {usage.isLoading ? <Spinner /> : !usage.data?.length ? <Notice>No activity.</Notice> : (
        <div className="max-h-72 overflow-auto">
          <table className="table text-sm">
            <tbody>{usage.data.map((u) => (
              <tr key={u.id}><td className="text-xs whitespace-nowrap text-muted">{date(u.createdAt)}</td><td>{u.description}</td>
                <td className="text-xs">{u.coveredBy ?? (u.method === 'PayLater' ? (u.settled ? 'bill · paid' : 'bill · due') : u.method?.toLowerCase())}</td>
                <td className="text-right tabular-nums">{u.amount < 0 ? `+${money(-u.amount)}` : money(u.amount)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
