import { useState } from 'react'
import { AgencyAdsCard } from '../../components/AgencyAds'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgePercent, CalendarClock, CheckCircle2, CreditCard, Receipt, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import type { BillingMethod, PriceService as PS, UsageKind } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, cx } from '../../components/ui'
import { useCheckout } from '../../components/Checkout'
import { ScannerCard } from '../../components/Ocr'
import { AiBalanceCard } from '../../components/AiAsk'
import { CrmCostCard } from '../../components/CrmUsage'
import { brandName } from '../../lib/brand'

const KIND: Record<UsageKind, string> = {
  AutoCheck: 'Auto check', ManualCheck: 'Check now', Featured: 'Featured', Subscription: 'Subscription', Ocr: 'Document scan', Addon: 'Add-on', RequestFee: 'Request fee', WhatsApp: 'WhatsApp', Ai: 'AI request', Planner: 'AI Travel Planner', Crm: 'CRM usage', Announcement: 'Deal announcement', SiteChat: 'Website chat',
  TopUp: 'Top-up', BillPayment: 'Bill paid', Adjustment: 'Adjustment',
}

/** Seller: pay for the price-check service (Google / market comparison) and featured placement. */
export default function PriceService() {
  const qc = useQueryClient()
  const { data, isLoading, error } = useQuery({ queryKey: ['price-service'], queryFn: () => api.get<PS>('/price-service') })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['price-service'] }); void qc.invalidateQueries({ queryKey: ['market-check'] }) }
  const checkout = useCheckout(() => refresh())
  const [topUp, setTopUp] = useState(false)
  const [amount, setAmount] = useState('500')
  const [subscribe, setSubscribe] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const method = useMutation({
    mutationFn: (m: BillingMethod) => api.put<{ message: string }>('/price-service/method', { method: m }),
    onSuccess: (r) => { setMsg(r.message); refresh() },
  })
  const auto = useMutation({
    mutationFn: (enabled: boolean) => api.put<{ message: string }>('/price-service/auto-checks', { enabled }),
    onSuccess: (r) => { setMsg(r.message); refresh() },
  })
  const sub = useMutation({
    mutationFn: (payWith: BillingMethod) => api.post<{ message: string }>('/price-service/subscribe', { payWith }),
    onSuccess: (r) => { setMsg(r.message); setSubscribe(false); refresh() },
  })

  if (isLoading) return <Spinner />
  if (!data) return <ErrorNote error={error} />
  const r = data.rates
  const subActive = !!data.subscriptionUntil && new Date(data.subscriptionUntil) > new Date()
  const planLeft = Math.max(0, data.planFreeChecks - data.planChecksUsed)

  return (
    <>
      <PageHeader title="Price service" subtitle="Compare your listings with Google Flights, Google Hotels and other market prices, and feature them in the lowest-fare deals." />
      <AgencyAdsCard />
      {!r.enabled && <Notice tone="green">Price checks are <b>free</b> right now. {brandName()} covers the cost.</Notice>}
      {msg && <Notice tone="green">{msg}</Notice>}
      <ScannerCard />
      <AiBalanceCard />
      <CrmCostCard compact />
      <ErrorNote error={method.error || auto.error} />

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile icon={<CheckCircle2 className="size-5" />} label="Free with your plan" value={`${planLeft} of ${data.planFreeChecks}`} hint="checks left this month" />
        <Tile icon={<Wallet className="size-5" />} label="Wallet" value={money(data.walletBalance)} hint={r.prepaidEnabled ? `₹${r.prepaidRate} per check` : 'Not available'}
          action={r.prepaidEnabled && <Button size="sm" variant="outline" onClick={() => setTopUp(true)}>Top up</Button>} />
        <Tile icon={<Receipt className="size-5" />} label="Pay-later bill" value={money(data.outstanding)} hint={r.payLaterEnabled ? `Limit ${money(data.payLaterLimit)} · ₹${r.payLaterRate} per check` : 'Not available'}
          action={data.outstanding > 0 && <Button size="sm" variant="accent" onClick={() => void checkout.start('/payments/bill-checkout', { amount: 0 })} loading={checkout.busy}>Pay bill</Button>} />
        <Tile icon={<CalendarClock className="size-5" />} label="Subscription" value={subActive ? `${Math.max(0, r.subscriptionChecks - data.subscriptionChecksUsed)} left` : 'None'}
          hint={subActive ? `until ${date(data.subscriptionUntil)}` : r.subscriptionEnabled ? `₹${r.subscriptionFee} / 30 days · ${r.subscriptionChecks} checks` : 'Not available'}
          action={r.subscriptionEnabled && <Button size="sm" variant="outline" onClick={() => setSubscribe(true)}>{subActive ? 'Renew' : 'Subscribe'}</Button>} />
      </div>

      {r.enabled && (
        <Card className="mt-5" title="How you pay after your free checks">
          <div className="grid gap-3 md:grid-cols-3">
            <MethodCard active={data.method === 'Prepaid'} disabled={!r.prepaidEnabled} onClick={() => method.mutate('Prepaid')}
              title="Prepaid wallet" price={`₹${r.prepaidRate} / check`} badge="Best rate" text="Top up once, checks are deducted from your balance." />
            <MethodCard active={data.method === 'PayLater'} disabled={!r.payLaterEnabled} onClick={() => method.mutate('PayLater')}
              title="Pay later" price={`₹${r.payLaterRate} / check`} text={`Checks are added to a bill (up to ${money(data.payLaterLimit)}). Pay it online any time.`} />
            <MethodCard active={data.method === 'Subscription'} disabled={!r.subscriptionEnabled || !subActive} onClick={() => method.mutate('Subscription')}
              title="Subscription" price={`₹${r.subscriptionFee} / 30 days`} text={`${r.subscriptionChecks} checks included. Extra checks come from your wallet.${subActive ? '' : ' Subscribe first.'}`} />
          </div>
          <p className="mt-3 text-xs text-muted">
            Order used for each check: your plan's free checks → your subscription (if active) → {data.method === 'PayLater' ? 'pay-later bill' : 'wallet'}.
            {r.chargeFeatured && <> Featuring a listing in the lowest-fare deals costs {r.prepaidEnabled && <>₹{r.featuredPrepaid} from the wallet</>}{r.prepaidEnabled && r.payLaterEnabled && ' or '}{r.payLaterEnabled && <>₹{r.featuredPayLater} on the bill</>} for {r.featuredDays} days.</>}
          </p>
        </Card>
      )}

      <Card className="mt-5" title="Automatic checks">
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 size-4 accent-brand" checked={data.autoChecks} onChange={(e) => auto.mutate(e.target.checked)} />
          <span><b>Check my advertised listings automatically</b><br />
            <span className="text-xs text-muted">Each listing that's advertised in deals is re-checked every few hours{r.enabled && r.chargeAutoChecks ? ', and each check counts as one (free checks first)' : ' at no cost'}. Without a current check, your listing compares with the market price you entered.</span></span>
        </label>
        <p className="mt-2 text-xs text-muted">This month: {data.checksThisMonth} checks · {money(data.spentThisMonth)} spent.</p>
      </Card>

      <Card className="mt-5 overflow-hidden" title="Statement">
        {!data.recent.length ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Date</th><th>Item</th><th>Paid by</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {data.recent.map((u) => (
                  <tr key={u.id}>
                    <td className="text-xs whitespace-nowrap text-muted">{date(u.createdAt)}</td>
                    <td className="text-sm"><Badge tone={u.amount < 0 ? 'green' : 'gray'} className="mr-1.5">{KIND[u.kind]}</Badge>{u.description}</td>
                    <td className="text-xs">{u.coveredBy === 'plan' ? 'Plan (free)' : u.coveredBy === 'subscription' ? 'Subscription' : u.method === 'PayLater' ? (u.settled ? 'Bill · paid' : 'Bill · due') : u.method === 'Prepaid' ? 'Wallet' : '—'}</td>
                    <td className={cx('text-right font-semibold tabular-nums', u.amount < 0 && 'text-emerald-700')}>{u.amount === 0 ? 'Free' : u.amount < 0 ? `+${money(-u.amount)}` : money(u.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={topUp} onClose={() => setTopUp(false)} title="Top up wallet" size="sm">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setTopUp(false); void checkout.start('/payments/wallet-checkout', { amount: Number(amount) }) }}>
          <div className="flex flex-wrap gap-2">
            {[500, 1000, 2500, 5000].filter((v) => v >= r.minTopUp).map((v) => (
              <button type="button" key={v} onClick={() => setAmount(String(v))} className={cx('rounded-full border px-3 py-1 text-sm font-semibold', amount === String(v) ? 'border-brand bg-brand text-on-brand' : 'border-line')}>₹{v.toLocaleString('en-IN')}</button>
            ))}
          </div>
          <Input label="Amount (₹)" type="number" min={r.minTopUp} value={amount} onChange={(e) => setAmount(e.target.value)} hint={`Minimum ₹${r.minTopUp}. About ${Math.floor(Number(amount || 0) / Math.max(0.01, r.prepaidRate))} checks at ₹${r.prepaidRate}.`} required />
          <Button type="submit" variant="accent" className="w-full"><CreditCard className="size-4" /> Pay ₹{Number(amount || 0).toLocaleString('en-IN')}</Button>
        </form>
      </Modal>

      <Modal open={subscribe} onClose={() => setSubscribe(false)} title="Price Insights subscription" size="sm">
        <p className="text-sm">₹{r.subscriptionFee} for 30 days, including <b>{r.subscriptionChecks} price checks</b>. {subActive && 'Renewing starts a fresh 30 days now.'}</p>
        <ErrorNote error={sub.error} />
        <div className="mt-4 grid gap-2">
          <Button onClick={() => sub.mutate('Prepaid')} loading={sub.isPending && sub.variables === 'Prepaid'} disabled={data.walletBalance < r.subscriptionFee}>
            <Wallet className="size-4" /> Pay from wallet ({money(data.walletBalance)})
          </Button>
          {r.payLaterEnabled && <Button variant="outline" onClick={() => sub.mutate('PayLater')} loading={sub.isPending && sub.variables === 'PayLater'}><Receipt className="size-4" /> Add to my bill</Button>}
          {data.walletBalance < r.subscriptionFee && r.prepaidEnabled && <Button variant="ghost" onClick={() => { setSubscribe(false); setAmount(String(Math.max(r.minTopUp, r.subscriptionFee))); setTopUp(true) }}>Top up the wallet first</Button>}
        </div>
      </Modal>
      {checkout.element}
    </>
  )
}

function Tile({ icon, label, value, hint, action }: { icon: React.ReactNode; label: string; value: React.ReactNode; hint?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="card flex flex-col p-4">
      <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted uppercase"><span className="text-brand">{icon}</span>{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {action && <div className="mt-auto pt-3">{action}</div>}
    </div>
  )
}

function MethodCard({ active, disabled, onClick, title, price, text, badge }: { active: boolean; disabled: boolean; onClick: () => void; title: string; price: string; text: string; badge?: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={cx('rounded-xl border p-4 text-left transition', active ? 'border-brand bg-brand-light ring-1 ring-brand' : 'border-line hover:border-brand', disabled && 'cursor-not-allowed opacity-50')}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{title}</span>
        {active ? <Badge tone="brand">Current</Badge> : badge ? <Badge tone="green"><BadgePercent className="size-3" /> {badge}</Badge> : null}
      </div>
      <p className="mt-1 text-lg font-bold text-brand">{price}</p>
      <p className="mt-1 text-xs text-muted">{text}</p>
    </button>
  )
}
