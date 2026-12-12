import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Gift, Receipt } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { useCheckout } from '../../components/Checkout'
import { Badge, Button, Card, Empty, ErrorNote, Modal, Notice, PageHeader, Spinner, Stat, Tabs, cx } from '../../components/ui'
import { brandName } from '../../lib/brand'

export interface PlatformBill {
  id: number; number: string; sellerId: number; seller: string; month: string; feeCount: number; feesTotal: number; adjustment: number; amount: number
  status: 'Open' | 'Paid' | 'Overdue' | 'Waived'; dueAt: string; paidAt?: string | null; paidVia?: string | null; paymentReference?: string | null; adminNote?: string | null; createdAt: string
}
export interface PlatformFeeRow {
  id: number; bookingId: number; bookingReference: string; title: string; category: string; buyer?: string | null; chargedAt: string
  saleAmount: number; saleCurrency: string; fxRate: number; basis: string; amount: number; status: string; billNumber?: string | null; redeemedAmount: number; note?: string | null; fromBuyer?: boolean
}
interface Summary {
  enabled: boolean; thisMonth: number; thisMonthCount: number; unbilled: number; due: number; overdue: number; redeemableCredit: number
  redeemMonthly: boolean; redeemYearly: boolean; redeemMonths: number; ruleText: string; bills: PlatformBill[]; recent: PlatformFeeRow[]
  feeFromBuyer: boolean; allowFromBuyer: boolean; listingsFromBuyer: number; listingsSupplierPays: number
  feePayer?: 'SellerChoice' | 'Seller' | 'Buyer'; monthlyCap?: number | null; chargeWebsiteSales?: boolean
}

export const BILL_TONE: Record<string, 'amber' | 'green' | 'red' | 'gray'> = { Open: 'amber', Paid: 'green', Overdue: 'red', Waived: 'gray' }
export const FEE_TONE: Record<string, 'amber' | 'blue' | 'green' | 'gray' | 'red'> = { Pending: 'blue', Billed: 'amber', Paid: 'green', Reversed: 'gray', Waived: 'gray' }
const FEE_LABEL: Record<string, string> = { Pending: 'This month', Billed: 'On bill', Paid: 'Paid', Reversed: 'Reversed', Waived: 'Waived' }
const monthName = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export default function PlatformFees() {
  const q = useQuery({ queryKey: ['platform-fees'], queryFn: () => api.get<Summary>('/platform-fees') })
  const [tab, setTab] = useState<'bills' | 'fees'>('bills')
  const [open, setOpen] = useState<PlatformBill | null>(null)
  const checkout = useCheckout(() => void q.refetch())
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorNote error={q.error} />
  const d = q.data
  const unpaid = d.bills.filter((b) => b.status === 'Open' || b.status === 'Overdue')

  return (
    <>
      <PageHeader title="Platform fees" subtitle="A small fee on each sale you make on the platform, billed once a month. Paid fees count toward your plan payment." />
      {!d.enabled && !d.bills.length && !d.recent.length && <div className="mb-4"><Notice>Platform fees are switched off right now. Nothing is charged on your sales.</Notice></div>}
      {d.overdue > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> You have an overdue bill of <b>{money(d.overdue)}</b>. Please pay it to keep your listings live.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="This month so far" value={money(d.thisMonth)} hint={`${d.thisMonthCount} sale${d.thisMonthCount === 1 ? '' : 's'}`} icon={<Receipt className="size-5" />} />
        <Stat label="To be billed" value={money(d.unbilled)} hint="On your next monthly bill" />
        <Stat label="Due now" value={money(d.due + d.overdue)} hint={d.overdue > 0 ? `${money(d.overdue)} overdue` : unpaid.length ? `${plural(unpaid.length, 'bill')}` : 'Nothing due'} />
        <Stat label="Credit for your plan" value={money(d.redeemableCredit)} hint="Paid fees you can use" icon={<Gift className="size-5" />} />
      </div>
      <Card className="mt-4">
        <p className="text-sm"><b>Your fee:</b> {d.ruleText}</p>
        <p className="mt-1 text-xs text-muted">
          Charged when a sale is confirmed; taken off again if the booking is cancelled. Sales in AED or USD are converted to INR at the platform rate.
          {(d.redeemMonthly || d.redeemYearly) && <> Fees you have paid in the last {plural(d.redeemMonths, 'month')} are deducted from your next {d.redeemMonthly && d.redeemYearly ? 'plan' : d.redeemMonthly ? 'monthly plan' : 'yearly plan'} payment.</>}
        </p>
      </Card>

      <WhoPays d={d} onChange={() => void q.refetch()} />

      <div className="mt-6 mb-3"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'bills', label: `Monthly bills (${d.bills.length})` }, { value: 'fees', label: 'Fees per sale' }]} /></div>
      {tab === 'bills' ? (
        !d.bills.length ? <Empty title="No bills yet">Your first bill is made at the start of next month for the fees of this month.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Bill</th><th>Month</th><th className="text-right">Sales</th><th className="text-right">Amount</th><th>Due</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.bills.map((b) => (
                  <tr key={b.id} className={b.status === 'Overdue' ? 'bg-red-50/60' : undefined}>
                    <td><button className="font-mono font-semibold text-brand underline" onClick={() => setOpen(b)}>{b.number}</button></td>
                    <td>{monthName(b.month)}</td>
                    <td className="text-right tabular-nums">{b.feeCount}</td>
                    <td className="text-right font-semibold tabular-nums">{money(b.amount)}{b.adjustment < 0 && <span className="block text-xs font-normal text-emerald-700">incl. {money(-b.adjustment)} credit</span>}</td>
                    <td className="whitespace-nowrap text-xs">{b.status === 'Paid' || b.status === 'Waived' ? `${b.paidVia ?? ''} ${b.paidAt ? date(b.paidAt) : ''}` : date(b.dueAt)}</td>
                    <td><Badge tone={BILL_TONE[b.status]}>{b.status}</Badge></td>
                    <td className="text-right">{(b.status === 'Open' || b.status === 'Overdue') && b.amount > 0 && <Button size="sm" variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/platform-bill-checkout', { billId: b.id })}>Pay {money(b.amount)}</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : <FeeTable rows={d.recent} />}
      {open && <BillModal bill={open} onClose={() => setOpen(null)} />}
      {checkout.element}
    </>
  )
}

export function FeeTable({ rows, showBill = true }: { rows: PlatformFeeRow[]; showBill?: boolean }) {
  if (!rows.length) return <Empty title="No fees yet">Fees appear here when your sales are confirmed.</Empty>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Date</th><th>Booking</th><th className="text-right">Sale</th><th>How</th><th className="text-right">Fee (₹)</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className={f.status === 'Reversed' ? 'text-muted line-through decoration-gray-300' : undefined}>
              <td className="whitespace-nowrap text-xs">{date(f.chargedAt, true)}</td>
              <td><span className="font-mono text-xs font-semibold">{f.bookingReference}</span><span className="block max-w-64 truncate text-xs">{f.title}</span>{f.buyer && <span className="block text-xs text-muted">to {f.buyer}</span>}</td>
              <td className="text-right whitespace-nowrap tabular-nums">{money(f.saleAmount, f.saleCurrency)}</td>
              <td className="text-xs text-muted">{f.fromBuyer && <Badge tone="blue">Paid by the buyer</Badge>} {f.basis.replace('Collected from the buyer: ', '')}</td>
              <td className="text-right font-semibold tabular-nums">{money(f.amount)}{f.redeemedAmount > 0 && <span className="block text-xs font-normal text-emerald-700">{money(f.redeemedAmount)} used for plan</span>}</td>
              <td><Badge tone={FEE_TONE[f.status] ?? 'gray'}>{FEE_LABEL[f.status] ?? f.status}</Badge>{showBill && f.billNumber && <span className="block font-mono text-xs text-muted">{f.billNumber}</span>}{f.note && <span className="block max-w-48 text-xs text-muted no-underline">{f.note}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function BillModal({ bill, onClose }: { bill: PlatformBill; onClose: () => void }) {
  const q = useQuery({ queryKey: ['platform-bill', bill.id], queryFn: () => api.get<{ bill: PlatformBill; fees: PlatformFeeRow[] }>(`/platform-fees/bills/${bill.id}`) })
  return (
    <Modal open onClose={onClose} title={`Bill ${bill.number}`} size="lg">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{bill.seller && <b>{bill.seller} · </b>}{monthName(bill.month)} · {plural(bill.feeCount, 'sale')}</span>
          <Badge tone={BILL_TONE[bill.status]}>{bill.status}</Badge>
        </div>
        <div className="rounded-lg bg-paper p-3 text-sm">
          <p className="flex justify-between"><span>Fees</span><span className="tabular-nums">{money(bill.feesTotal)}</span></p>
          {bill.adjustment !== 0 && <p className="flex justify-between text-emerald-700"><span>Credit for cancelled bookings</span><span className="tabular-nums">{money(bill.adjustment)}</span></p>}
          <p className="mt-1 flex justify-between border-t border-line pt-1 font-bold"><span>Total</span><span className="tabular-nums">{money(bill.amount)}</span></p>
          <p className="text-xs text-muted">{bill.status === 'Paid' || bill.status === 'Waived' ? `${bill.paidVia ?? ''}${bill.paymentReference ? ` · ref ${bill.paymentReference}` : ''}${bill.paidAt ? ` · ${date(bill.paidAt)}` : ''}` : `Due ${date(bill.dueAt)}`}{bill.adminNote ? ` · ${bill.adminNote}` : ''}</p>
        </div>
        {q.isLoading ? <Spinner /> : q.data && <FeeTable rows={q.data.fees} showBill={false} />}
      </div>
    </Modal>
  )
}

/** The supplier chooses who pays the platform fee: themselves (monthly bill) or the buyer (a separate line in each booking). */
function WhoPays({ d, onChange }: { d: Summary; onChange: () => void }) {
  const save = useMutation({ mutationFn: (fromBuyer: boolean) => api.put<{ message: string }>('/platform-fees/collect-from-buyer', { fromBuyer }), onSuccess: onChange })
  const opt = (fromBuyer: boolean, title: string, text: string) => (
    <label className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3', d.feeFromBuyer === fromBuyer ? 'border-brand bg-brand-light' : 'border-line', !d.allowFromBuyer && fromBuyer && 'cursor-not-allowed opacity-50')}>
      <input type="radio" name="fee-who" className="mt-1 accent-brand" checked={d.feeFromBuyer === fromBuyer} disabled={save.isPending || (!d.allowFromBuyer && fromBuyer)} onChange={() => save.mutate(fromBuyer)} />
      <span><b className="text-sm text-ink">{title}</b><span className="block text-xs text-muted">{text}</span></span>
    </label>
  )
  const extras = (
    <p className="mt-2 text-xs text-muted" data-fee-extras>
      {d.chargeWebsiteSales !== false ? 'Tickets of your own events sold on your website, mini-sites or API are charged too, on what the customer paid. ' : 'Tickets sold on your own website are not charged. '}
      {d.monthlyCap ? `You never pay more than ₹${d.monthlyCap.toLocaleString('en-IN')} in fees a month on your plan (fees buyers pay are not capped).` : ''}
    </p>
  )
  // Admin decides for everyone (phase 4): no choice to show, just what applies.
  if (d.feePayer && d.feePayer !== 'SellerChoice') return (
    <Card className="mt-4" title="Who pays the platform fee?">
      <p className="text-sm" data-fee-payer-fixed={d.feePayer}>{d.feePayer === 'Buyer'
        ? <>Buyers pay it as a <b>booking fee</b>, its own line on each booking and website checkout. You pass it on with your monthly bill.</>
        : <>You pay it on your <b>monthly bill</b>; buyers pay your price only.</>} <span className="text-muted">Set by {brandName()} for every seller.</span></p>
      {extras}
    </Card>
  )
  return (
    <Card className="mt-4" title="Who pays the platform fee?">
      <div className="grid gap-2 sm:grid-cols-2">
        {opt(false, 'I pay it', 'The fee is on your monthly bill; buyers pay your price only.')}
        {opt(true, 'Collect it from the buyer', 'The fee is added to each booking as its own line ("Platform fee"). The buyer pays it with the booking and you pass it on with your monthly bill.')}
      </div>
      <p className="mt-2 text-xs text-muted">
        This is your default for all listings. {d.listingsFromBuyer + d.listingsSupplierPays > 0 ? `${plural(d.listingsFromBuyer, 'listing')} always collect it from the buyer and ${d.listingsSupplierPays} always have you pay it (set on the listing).` : `You can override it on any listing (Edit listing → ${brandName()} platform fee).`}
        {!d.allowFromBuyer && ` ${brandName()} has switched off collecting the fee from buyers for now.`}
      </p>
      {extras}
      {save.data && <p className="mt-1 text-xs font-semibold text-emerald-700">{save.data.message}</p>}
      <ErrorNote error={save.error} />
    </Card>
  )
}
