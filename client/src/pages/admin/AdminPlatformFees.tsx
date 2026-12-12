import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Receipt, Trash2 } from 'lucide-react'
import { api, qs } from '../../lib/api'
import { CATEGORIES } from '../../lib/categories'
import { PLAN_NAMES, date, money, plural, PLAN_PAIRS } from '../../lib/format'
import { PLAN_ORDER, type InventoryCategory, type PlanTier } from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, Stat, Tabs, Textarea } from '../../components/ui'
import { BILL_TONE, BillModal, type PlatformBill } from '../portal/PlatformFees'
import { confirmBox } from '../../components/Dialogs'

interface FeeRule { plan?: PlanTier | null; category?: InventoryCategory | null; percent: number; fixed: number; min?: number | null; max?: number | null }
interface FeeSettings {
  enabled: boolean; rules: FeeRule[]; fxToInr: Record<string, number>; redeemMonthly: boolean; redeemYearly: boolean; redeemMonths: number
  dueDays: number; pauseWhenOverdue: boolean; chargeResaleChain: boolean; chargeFrom?: string | null; chargeOffline: boolean; allowFromBuyer: boolean; chargeIssued?: boolean
  feePayer?: 'SellerChoice' | 'Seller' | 'Buyer'; chargeWebsiteSales?: boolean; monthlyCap?: Record<string, number>
}
interface Overview {
  thisMonth: number; thisMonthCount: number; unbilled: number; openBills: number; overdue: number; paidThisMonth: number; redeemed: number
  bills: PlatformBill[]; sellers: { sellerId: number; seller: string; plan: string; bookings: number; fees: number; unbilled: number; due: number }[]
}

export default function AdminPlatformFees() {
  const [tab, setTab] = useState<'overview' | 'settings'>('overview')
  return (
    <>
      <PageHeader title="Platform fees" subtitle="A fee on every confirmed sale, paid by the seller on a monthly bill. Paid fees count toward the seller's plan payment." />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Bills & sellers' }, { value: 'settings', label: 'Settings' }]} /></div>
      {tab === 'overview' ? <FeeOverview /> : <FeeSettingsForm />}
    </>
  )
}

function FeeOverview() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'platform-fees'], queryFn: () => api.get<Overview>('/admin/platform-fees') })
  const [filter, setFilter] = useState<'all' | 'unpaid'>('unpaid')
  const [view, setView] = useState<PlatformBill | null>(null)
  const [act, setAct] = useState<{ bill: PlatformBill; kind: 'paid' | 'waive' } | null>(null)
  const [ran, setRan] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: (current: boolean) => api.post<{ feesCharged: number; feesReversed: number; billsCreated: number; overdue: number; paused: number }>(`/admin/platform-fees/run${qs({ includeCurrentMonth: current ? 'true' : undefined })}`),
    onSuccess: (r) => { setRan(`${plural(r.feesCharged, 'fee')} charged, ${r.feesReversed} reversed, ${plural(r.billsCreated, 'bill')} made, ${r.overdue} overdue, ${plural(r.paused, 'seller')} paused.`); void qc.invalidateQueries({ queryKey: ['admin', 'platform-fees'] }) },
  })
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorNote error={q.error} />
  const d = q.data
  const bills = filter === 'unpaid' ? d.bills.filter((b) => b.status === 'Open' || b.status === 'Overdue') : d.bills
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Fees this month" value={money(d.thisMonth)} hint={`${plural(d.thisMonthCount, 'sale')}`} icon={<Receipt className="size-5" />} />
        <Stat label="Not billed yet" value={money(d.unbilled)} />
        <Stat label="Open bills" value={money(d.openBills)} hint={d.overdue > 0 ? `${money(d.overdue)} overdue` : 'None overdue'} />
        <Stat label="Paid this month" value={money(d.paidThisMonth)} hint={`${money(d.redeemed)} redeemed against plans`} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" loading={run.isPending} onClick={() => run.mutate(false)}>Run billing now (last month)</Button>
        <Button variant="outline" size="sm" loading={run.isPending} onClick={async () => await confirmBox('Bill this month\'s fees now, before the month ends?') && run.mutate(true)}>Bill this month too</Button>
        <span className="text-xs text-muted">Bills are made automatically on the 1st of each month.</span>
      </div>
      {ran && <div className="mt-2"><Notice tone="green">{ran}</Notice></div>}
      <ErrorNote error={run.error} />

      <Card title="Bills" className="mt-6" action={<select className="input w-auto py-1 text-sm" value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'unpaid')} aria-label="Filter"><option value="unpaid">Unpaid</option><option value="all">All</option></select>}>
        {!bills.length ? <p className="text-sm text-muted">No {filter === 'unpaid' ? 'unpaid ' : ''}bills.</p> : (
          <div className="-m-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Bill</th><th>Seller</th><th>Month</th><th className="text-right">Amount</th><th>Due</th><th>Status</th><th /></tr></thead>
              <tbody>
                {bills.map((b) => (
                  <tr key={b.id} className={b.status === 'Overdue' ? 'bg-red-50/60' : undefined}>
                    <td><button className="font-mono font-semibold text-brand underline" onClick={() => setView(b)}>{b.number}</button></td>
                    <td>{b.seller}</td>
                    <td className="text-xs">{new Date(b.month).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })} · {plural(b.feeCount, 'sale')}</td>
                    <td className="text-right font-semibold tabular-nums">{money(b.amount)}</td>
                    <td className="text-xs whitespace-nowrap">{b.paidAt ? `${b.paidVia} ${date(b.paidAt)}` : date(b.dueAt)}</td>
                    <td><Badge tone={BILL_TONE[b.status]}>{b.status}</Badge></td>
                    <td>{(b.status === 'Open' || b.status === 'Overdue') && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="success" onClick={() => setAct({ bill: b, kind: 'paid' })}>Mark paid</Button>
                        <Button size="sm" variant="outline" onClick={() => setAct({ bill: b, kind: 'waive' })}>Waive</Button>
                      </div>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Sellers" className="mt-6">
        {!d.sellers.length ? <p className="text-sm text-muted">No fees charged yet.</p> : (
          <div className="-m-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Seller</th><th>Plan</th><th className="text-right">Sales</th><th className="text-right">Fees</th><th className="text-right">Not billed</th><th className="text-right">On open bills</th></tr></thead>
              <tbody>
                {d.sellers.map((s) => (
                  <tr key={s.sellerId}><td className="font-semibold">{s.seller}</td><td>{s.plan}</td><td className="text-right tabular-nums">{s.bookings}</td><td className="text-right font-semibold tabular-nums">{money(s.fees)}</td><td className="text-right tabular-nums">{money(s.unbilled)}</td><td className="text-right tabular-nums">{money(s.due)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {view && <BillModal bill={view} onClose={() => setView(null)} />}
      {act && <BillActionModal bill={act.bill} kind={act.kind} onClose={() => setAct(null)} />}
    </>
  )
}

function BillActionModal({ bill, kind, onClose }: { bill: PlatformBill; kind: 'paid' | 'waive'; onClose: () => void }) {
  const qc = useQueryClient()
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: () => api.post(`/admin/platform-fees/bills/${bill.id}/${kind === 'paid' ? 'mark-paid' : 'waive'}`, { reference: reference || null, note: note || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'platform-fees'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`${kind === 'paid' ? 'Mark paid' : 'Waive'}: ${bill.number}`} size="sm">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm">{bill.seller} · <b>{money(bill.amount)}</b></p>
        {kind === 'paid' && <Input label="Payment reference" required value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque / transaction no." />}
        <Textarea label={kind === 'waive' ? 'Reason (required, shown to the seller)' : 'Note (optional)'} required={kind === 'waive'} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorNote error={m.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant={kind === 'paid' ? 'success' : 'accent'} loading={m.isPending}>{kind === 'paid' ? 'Mark paid' : 'Waive bill'}</Button></div>
      </form>
    </Modal>
  )
}

const num = (v: string) => (v.trim() === '' ? null : Number(v))

function FeeSettingsForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'platform-fees', 'settings'], queryFn: () => api.get<FeeSettings>('/admin/platform-fees/settings') })
  const [s, setS] = useState<FeeSettings | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: (v: FeeSettings) => api.put<FeeSettings>('/admin/platform-fees/settings', v),
    onSuccess: (r) => { setS(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['admin', 'platform-fees'] }) },
  })
  if (!s) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const set = (patch: Partial<FeeSettings>) => { setSaved(false); setS({ ...s, ...patch }) }
  const setRule = (i: number, patch: Partial<FeeRule>) => set({ rules: s.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const Toggle = ({ label, hint, value, on }: { label: string; hint?: string; value: boolean; on: (v: boolean) => void }) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={value} onChange={(e) => on(e.target.checked)} /><span><b>{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>
  )
  return (
    <form className="max-w-4xl space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(s) }}>
      <Card>
        <Toggle label="Charge a platform fee on every sale" hint={s.chargeFrom ? `Charging sales confirmed since ${date(s.chargeFrom, true)}.` : 'When you switch this on, only sales confirmed from that moment are charged.'} value={s.enabled} on={(v) => set({ enabled: v })} />
      </Card>

      <Card title="Fee rules" action={<Button type="button" size="sm" variant="outline" onClick={() => set({ rules: [...s.rules, { plan: null, category: null, percent: 1, fixed: 0, min: null, max: null }] })}><Plus className="size-4" /> Add rule</Button>}>
        <p className="mb-3 text-xs text-muted">Fee = % of the sale (in ₹) + fixed ₹, kept between min and max. The most specific rule wins: a product rule beats a plan rule, and plan + product beats both. Keep one rule for "Any plan / Any product".</p>
        {!s.rules.length ? <Empty title="No rules">Add at least one rule.</Empty> : (
          <div className="-mx-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Plan</th><th>Product</th><th>%</th><th>Fixed ₹</th><th>Min ₹</th><th>Max ₹</th><th /></tr></thead>
              <tbody>
                {s.rules.map((r, i) => (
                  <tr key={i}>
                    <td><select className="input py-1 text-sm" value={r.plan ?? ''} onChange={(e) => setRule(i, { plan: (e.target.value || null) as PlanTier | null })} aria-label="Plan"><option value="">Any plan</option>{PLAN_ORDER.map((p) => <option key={p} value={p}>{PLAN_NAMES[p]}</option>)}</select></td>
                    <td><select className="input py-1 text-sm" value={r.category ?? ''} onChange={(e) => setRule(i, { category: (e.target.value || null) as InventoryCategory | null })} aria-label="Product"><option value="">Any product</option>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></td>
                    <td><input className="input w-20 py-1 text-sm" type="number" min={0} max={50} step="0.01" value={r.percent} onChange={(e) => setRule(i, { percent: Number(e.target.value) })} aria-label="Percent" /></td>
                    <td><input className="input w-24 py-1 text-sm" type="number" min={0} step="1" value={r.fixed} onChange={(e) => setRule(i, { fixed: Number(e.target.value) })} aria-label="Fixed" /></td>
                    <td><input className="input w-24 py-1 text-sm" type="number" min={0} step="1" value={r.min ?? ''} placeholder="—" onChange={(e) => setRule(i, { min: num(e.target.value) })} aria-label="Minimum" /></td>
                    <td><input className="input w-24 py-1 text-sm" type="number" min={0} step="1" value={r.max ?? ''} placeholder="—" onChange={(e) => setRule(i, { max: num(e.target.value) })} aria-label="Maximum" /></td>
                    <td><button type="button" className="text-muted hover:text-red-600" onClick={() => set({ rules: s.rules.filter((_, j) => j !== i) })} aria-label="Remove rule"><Trash2 className="size-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Fees count toward the plan">
          <div className="space-y-3">
            <Toggle label="Monthly plans" hint="Paid fees are deducted from the next monthly plan payment." value={s.redeemMonthly} on={(v) => set({ redeemMonthly: v })} />
            <Toggle label="Yearly plans" hint="Paid fees are deducted from a yearly plan payment too." value={s.redeemYearly} on={(v) => set({ redeemYearly: v })} />
            <Input label="Use fees paid within (months)" type="number" min={1} max={24} value={s.redeemMonths} onChange={(e) => set({ redeemMonths: Number(e.target.value) })} />
          </div>
        </Card>
        <Card title="Monthly bill">
          <div className="space-y-3">
            <Input label="Days to pay after the bill date" type="number" min={0} max={60} value={s.dueDays} onChange={(e) => set({ dueDays: Number(e.target.value) })} />
            <Toggle label="Pause listings when a bill is overdue" hint="After the due date plus the plan grace days. Restored when the bill is paid." value={s.pauseWhenOverdue} on={(v) => set({ pauseWhenOverdue: v })} />
            <Toggle label="Charge every seller in a resale chain" hint="Off: only the sale to the final buyer is charged." value={s.chargeResaleChain} on={(v) => set({ chargeResaleChain: v })} />
            <Toggle label="Charge requests completed offline" hint="When buyer and seller finish a request outside the platform, the fee is charged on the amount they agreed. Off: offline deals are free." value={s.chargeOffline} on={(v) => set({ chargeOffline: v })} />
            <Toggle label="Charge manual bookings" hint="A seller issues a booking to an agent for a product that isn't on the platform (My inventory → Manual booking): charged on the total the seller entered. Off: manual bookings are free." value={s.chargeIssued ?? true} on={(v) => set({ chargeIssued: v })} />
            <Toggle label="Suppliers may collect the fee from the buyer" hint="Each supplier chooses (default + per listing): the fee is added to the buyer's booking as a separate line and the supplier passes it on with the monthly bill. Off: suppliers always pay it." value={s.allowFromBuyer ?? true} on={(v) => set({ allowFromBuyer: v })} />
          </div>
        </Card>
      </div>

      {/* Ticket fees (EventGaruda phase 4, owner 12 Dec 2026: fee from the seller, a booking fee paid by the buyer, fees on website sales, caps per plan). */}
      <Card title="Who pays and where" tour="fee-models">
        <div className="grid gap-4 lg:grid-cols-2" data-fee-models>
          <div className="space-y-3">
            <p className="label">Who pays the fee</p>
            {([['SellerChoice', "The seller's choice", 'Each seller picks (default + per event) whether buyers pay it as a booking fee. Needs "Suppliers may collect the fee from the buyer".'],
               ['Seller', 'Always the seller', 'Taken from the organiser or agency on its monthly bill; buyers never see it.'],
               ['Buyer', 'Always the buyer (booking fee)', 'Added on top of the ticket price at checkout as its own line, on websites and between agencies; the seller passes it on with the monthly bill.']] as const).map(([k, l, h]) => (
              <label key={k} className="flex items-start gap-2 text-sm">
                <input type="radio" name="feePayer" className="mt-1 accent-brand" checked={(s.feePayer ?? 'SellerChoice') === k} onChange={() => set({ feePayer: k })} data-fee-payer={k} />
                <span><b>{l}</b><span className="block text-xs text-muted">{h}</span></span>
              </label>
            ))}
            <Toggle label="Charge tickets sold on sellers' own websites" hint="Their own events sold on their website, mini-sites or API, on what the customer paid. Resold events are charged at the original seller's sale, never twice." value={s.chargeWebsiteSales ?? true} on={(v) => set({ chargeWebsiteSales: v })} />
          </div>
          <div className="space-y-2">
            <p className="label">Monthly cap per plan (₹, 0 = no cap)</p>
            <p className="text-xs text-muted">The most a seller pays in fees in a calendar month. Higher plans can have a lower cap or a lower % (fee rules above). Fees the buyer pays are not capped.</p>
            {PLAN_PAIRS.map(([t, name]) => (
              <div key={t} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                <span className="text-sm font-semibold">{name}</span>
                <Input aria-label={`${name} monthly cap`} type="number" min={0} step="1" value={s.monthlyCap?.[t] ?? 0} onChange={(e) => set({ monthlyCap: { ...(s.monthlyCap ?? {}), [t]: Number(e.target.value) } })} data-fee-cap={t} />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card title="Exchange rates for fees">
        <p className="mb-3 text-xs text-muted">Fees are billed in ₹. Sales in other currencies are converted at these rates (1 unit = ₹).</p>
        <div className="flex flex-wrap gap-3">
          {Object.entries(s.fxToInr).filter(([c]) => c !== 'INR').map(([c, v]) => (
            <Input key={c} label={`1 ${c} =`} type="number" min={0.0001} step="0.0001" className="w-36" value={v} onChange={(e) => set({ fxToInr: { ...s.fxToInr, [c]: Number(e.target.value) } })} hint="₹" />
          ))}
        </div>
      </Card>

      <ErrorNote error={save.error} />
      {saved && <Notice tone="green">Settings saved.</Notice>}
      <Button type="submit" loading={save.isPending}>Save settings</Button>
    </form>
  )
}
