import { PhoneInput } from '../../components/PhoneInput'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Crown, Mail, MessageCircle, Share2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ChatPanel } from '../../components/ChatPanel'
import { useAuth } from '../../auth/AuthContext'
import { api, setToken } from '../../lib/api'
import type { ZoneInfo } from '../../lib/zone'
import { PLAN_NAMES, date, money } from '../../lib/format'
import { openMandate, useCheckout, type AutoRenewStart, type PaymentConfig } from '../../components/Checkout'
import { SubscriptionHistory, SubscriptionsPanel, useSubscriptions, type PlanQuote } from '../../components/Subscriptions'
import { ALL_CURRENCIES, flag, useCurrencySettings, useMarkets, type CurrencySettings } from '../../lib/fx'
import { Coins, Plus, Trash2 } from 'lucide-react'
import { planRank, type AgentSummary, type BillingCycle, type Payment, type PaymentMode, type Plan, type PlanRequest, type PlanTier, type Ticket, type User } from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Textarea, cx } from '../../components/ui'
import { PlaceInput } from '../../components/PlaceInput'
import { confirmBox } from '../../components/Dialogs'
import { AccountManagerCard } from '../../components/Onboarding'
import { brandName } from '../../lib/brand'
import { BusinessTypePicker } from '../../components/BusinessType'

// ---------------- Plans ----------------
export function Plans() {
  const { user } = useAuth()
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get<Plan[]>('/plans') })
  const requests = useQuery({ queryKey: ['plan-requests'], queryFn: () => api.get<PlanRequest[]>('/account/plan-requests') })
  const payments = useQuery({ queryKey: ['payments', 'mine'], queryFn: () => api.get<Payment[]>('/payments/mine') })
  const payCfg = useQuery({ queryKey: ['payments', 'config'], queryFn: () => api.get<PaymentConfig>('/payments/config') })
  const subs = useSubscriptions()
  const [choose, setChoose] = useState<Plan | null>(null)
  const [cycleChoice, setCycle] = useState<BillingCycle | null>(null)
  if (!user) return null
  const cycle: BillingCycle = cycleChoice ?? subs.data?.cycle ?? 'Yearly'
  const anyMonthly = !!plans.data?.some((p) => p.pricePerMonth > 0)
  const priceOf = (p: Plan) => (cycle === 'Monthly' ? p.pricePerMonth : p.pricePerYear)
  const quoteFor = (t: PlanTier) => subs.data?.quotes.find((q) => q.tier === t && q.cycle === cycle)
  const pending = requests.data?.find((r) => r.status === 'Pending')

  return (
    <>
      <PageHeader title="Plans & Status" subtitle="Five levels. Each plan includes everything in the plan below it." />
      {pending && <div className="mb-5"><Notice tone="amber">Your request to move to <b>{PLAN_NAMES[pending.requestedPlan]}</b> ({pending.cycle === 'Monthly' ? 'monthly' : 'yearly'}, {pending.paymentMode.toLowerCase()} payment) is waiting for approval.</Notice></div>}

      {subs.data && <div className="mb-6"><SubscriptionsPanel data={subs.data} /></div>}
      {payCfg.data?.autoRenew && user.plan !== 'Basic' && <div className="mb-6"><AutoRenewCard /></div>}

      {anyMonthly && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-full border border-line bg-white p-1" role="group" aria-label="Billing">
            {(['Monthly', 'Yearly'] as const).map((c) => (
              <button key={c} type="button" onClick={() => setCycle(c)} className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', cycle === c ? 'bg-brand text-white' : 'text-muted')}>{c}</button>
            ))}
          </div>
          <span className="text-xs text-muted">{cycle === 'Monthly' ? 'Pay month by month. Platform fees you paid count toward the next month.' : 'Pay once a year and save.'}</span>
        </div>
      )}
      {plans.isLoading ? <Spinner /> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {plans.data?.map((p, idx) => {
            const current = p.tier === user.plan
            const higher = planRank(p.tier) > planRank(user.plan)
            return (
              <div key={p.tier} className={cx('card flex flex-col p-5', current && 'border-2 border-brand shadow-lg')}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-accent">Level {idx + 1}</span>
                  {current && <Badge tone="brand"><Crown className="size-3" /> Current</Badge>}
                </div>
                <h3 className="mt-1 text-lg font-bold">{p.name}</h3>
                <p className="mt-1 text-sm text-muted">{p.summary}</p>
                <p className="mt-3 text-2xl font-bold text-brand">
                  {priceOf(p) > 0 ? <>{money(priceOf(p))}<span className="text-xs font-normal text-muted"> / {cycle === 'Monthly' ? 'month' : 'year'}</span></> : p.tier === 'Basic' ? 'Free' : <span className="text-sm font-semibold text-muted">{cycle === 'Monthly' && p.pricePerYear > 0 ? 'Yearly only' : 'Price on request'}</span>}
                </p>
                {cycle === 'Yearly' && p.pricePerMonth > 0 && p.pricePerYear > 0 && p.pricePerMonth * 12 > p.pricePerYear && <p className="text-xs font-semibold text-emerald-700">Save {money(p.pricePerMonth * 12 - p.pricePerYear)} vs monthly</p>}
                {(() => { const q = quoteFor(p.tier); return q && q.credit > 0 ? <p className="mt-1 text-xs text-emerald-700">Pay {money(q.payNow)} now ({money(q.credit)} credit)</p> : null })()}
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {p.features.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {f}</li>)}
                </ul>
                {!current && (
                  <Button className="mt-5" variant={higher ? 'accent' : 'outline'} disabled={!!pending} onClick={() => setChoose(p)}>
                    {higher ? 'Upgrade' : 'Switch'}
                  </Button>
                )}
                {current && quoteFor(p.tier)?.isRenewal && (
                  <Button className="mt-5" variant="outline" disabled={!!pending} onClick={() => setChoose(p)}>Renew for 1 {cycle === 'Monthly' ? 'month' : 'year'}</Button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {subs.data && <SubscriptionHistory data={subs.data} />}

      {!!requests.data?.length && (
        <Card title="Request history" className="mt-8">
          <div className="-m-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Date</th><th>From</th><th>To</th><th>Billing</th><th>Payment</th><th>Status</th><th>Note</th></tr></thead>
              <tbody>
                {requests.data.map((r) => (
                  <tr key={r.id}>
                    <td>{date(r.createdAt)}</td><td>{PLAN_NAMES[r.currentPlan]}</td><td className="font-semibold">{PLAN_NAMES[r.requestedPlan]}</td>
                    <td>{r.cycle === 'Monthly' ? 'Monthly' : 'Yearly'}</td>
                    <td>{r.paymentMode}{r.paymentReference && <span className="block font-mono text-xs text-muted">{r.paymentReference}</span>}</td>
                    <td><StatusBadge status={r.status} /></td><td className="text-xs text-muted">{r.adminNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {!!payments.data?.length && (
        <Card title="Online payments" className="mt-6">
          <div className="-m-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Date</th><th>For</th><th className="text-right">Amount</th><th>Payment ID</th><th>Status</th></tr></thead>
              <tbody>
                {payments.data.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap">{date(p.createdAt, true)}</td>
                    <td>{p.purpose === 'PlanUpgrade' ? `${PLAN_NAMES[p.planTier!]} plan` : p.purpose === 'PlatformBill' ? 'Platform fee bill' : p.purpose === 'WalletTopUp' ? 'Price-service wallet top-up' : p.purpose === 'ServiceBill' ? 'Price-service bill' : p.purpose === 'BookingPayment' ? `Booking ${p.bookingReference} · ${p.payee?.agencyName}` : `Payment to ${p.payee?.agencyName}`}</td>
                    <td className="text-right font-semibold tabular-nums">{money(p.amount, p.currency)}</td>
                    <td className="font-mono text-xs">{p.gatewayPaymentId ?? '—'}</td>
                    <td><StatusBadge status={p.status === 'Paid' ? 'Confirmed' : p.status === 'Failed' ? 'Rejected' : 'Pending'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {choose && <PlanRequestModal plan={choose} cycle={cycle} current={user.plan} quote={quoteFor(choose.tier)} onlineEnabled={!!payCfg.data?.enabled} onlineOnly={!!payCfg.data?.plansOnlineOnly} onClose={() => setChoose(null)} />}
    </>
  )
}

function PlanRequestModal({ plan, cycle, current, quote, onlineEnabled, onlineOnly, onClose }: { plan: Plan; cycle: BillingCycle; current: PlanTier; quote?: PlanQuote; onlineEnabled: boolean; onlineOnly?: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const tier = plan.tier
  const listPrice = cycle === 'Monthly' ? plan.pricePerMonth : plan.pricePerYear
  const term = cycle === 'Monthly' ? '1 month' : '1 year'
  const canPayOnline = onlineEnabled && listPrice > 0 && planRank(tier) >= planRank(current)
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(canPayOnline ? 'Online' : 'Offline')
  const checkout = useCheckout(() => onClose())
  const [paymentReference, setPaymentReference] = useState('')
  const [note, setNote] = useState('')
  const renewal = !!quote?.isRenewal
  const upgrade = planRank(tier) > planRank(current) || renewal
  const payNow = quote?.payNow ?? listPrice
  const withCredit = useMutation({ mutationFn: () => api.post('/subscriptions/upgrade-with-credit', { plan: tier, cycle }), onSuccess: () => { void qc.invalidateQueries(); onClose() } })
  const m = useMutation({
    mutationFn: () => api.post('/account/plan-requests', { requestedPlan: tier, paymentMode, paymentReference, note, cycle }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['plan-requests'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`${renewal ? `Renew ${PLAN_NAMES[tier]}` : `${upgrade ? 'Upgrade' : 'Switch'} to ${PLAN_NAMES[tier]}`}${tier !== 'Basic' ? ` (${cycle.toLowerCase()})` : ''}`} size="sm">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault()
        if (upgrade && quote && quote.payNow <= 0) withCredit.mutate()
        else if (upgrade && paymentMode === 'Online') void checkout.start('/payments/plan-checkout', { plan: tier, cycle })
        else m.mutate()
      }}>
        {quote ? (
          <div className="rounded-lg bg-paper p-3 text-sm">
            <p className="flex justify-between"><span>{PLAN_NAMES[tier]} · {term}</span><span>{money(quote.fullPrice)}</span></p>
            {quote.creditLines.map((l) => <p key={l.label} className="flex justify-between gap-2 text-emerald-700"><span>{l.days > 0 ? `${l.days} unused day(s): ` : ''}{l.label}</span><span className="whitespace-nowrap">− {money(l.amount)}</span></p>)}
            <p className="mt-1 flex justify-between border-t border-line pt-1 text-lg font-bold text-brand"><span>Pay now</span><span>{money(quote.payNow)}</span></p>
            <p className="text-xs text-muted">Valid {date(quote.validFrom)} – {date(quote.validUntil)}{renewal ? ' (starts when your current plan ends)' : ''}</p>
          </div>
        ) : listPrice > 0 && <p className="text-center text-2xl font-bold text-brand">{money(listPrice)} <span className="text-sm font-normal text-muted">/ {cycle === 'Monthly' ? 'month' : 'year'}</span></p>}
        {upgrade && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {(onlineOnly && canPayOnline ? ['Online'] as const : ['Online', 'Offline'] as const).map((p) => (
                <button type="button" key={p} disabled={p === 'Online' && !canPayOnline} onClick={() => setPaymentMode(p)} className={cx('rounded-lg border p-3 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50', paymentMode === p ? 'border-brand bg-brand-light' : 'border-line')}>
                  <p className="font-semibold">{p === 'Online' ? 'Pay online' : 'Offline payment'}</p>
                  <p className="text-xs text-muted">{p === 'Online' ? (canPayOnline ? 'UPI, card, net banking. Active instantly' : 'Not available for this plan') : 'Bank transfer / UPI / cheque. Approved by our team'}</p>
                </button>
              ))}
            </div>
            {paymentMode === 'Offline' && <Input label="Payment reference" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder="UTR / UPI ref / cheque no." required />}
          </>
        )}
        {(paymentMode === 'Offline' || !upgrade) && <Textarea label="Note (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        <p className="text-xs text-muted">{upgrade && paymentMode === 'Online' ? 'Your plan is activated as soon as the payment succeeds.' : 'Your plan changes once our team approves the request.'}</p>
        <ErrorNote error={m.error || withCredit.error} />
        <Button type="submit" className="w-full" variant={upgrade && paymentMode === 'Online' ? 'accent' : 'primary'} loading={m.isPending || checkout.busy || withCredit.isPending}>
          {upgrade && quote && quote.payNow <= 0 ? 'Upgrade with credit' : upgrade && paymentMode === 'Online' ? `Pay ${money(payNow)}` : 'Submit request'}
        </Button>
      </form>
      {checkout.element}
    </Modal>
  )
}

// ---------------- Profile ----------------
export function Profile() {
  const { user, setUser } = useAuth()
  const [f, setF] = useState(() => ({
    title: user?.title ?? 'Mr.', firstName: user?.firstName ?? '', lastName: user?.lastName ?? '', agencyName: user?.agencyName ?? '',
    phone: user?.phone ?? '', city: user?.city ?? '', country: user?.country ?? '', gstNumber: user?.gstNumber ?? '', about: user?.about ?? '',
    address: user?.address ?? '', businessType: user?.businessType ?? null,
  }))
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' })
  const [saved, setSaved] = useState(false)
  const [pwSaved, setPwSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const referrals = useQuery({ queryKey: ['referrals'], queryFn: () => api.get<AgentSummary[]>('/account/referrals') })

  const save = useMutation({ mutationFn: () => api.put<User>('/account/profile', f), onSuccess: (u) => { setUser(u); setSaved(true) } })
  const changePw = useMutation({ mutationFn: () => api.put<{ token?: string }>('/account/password', pw), onSuccess: (r) => { if (r?.token) setToken(r.token); setPw({ currentPassword: '', newPassword: '' }); setPwSaved(true) } })
  if (!user) return null

  const link = `${window.location.origin}/become-an-agent?ref=${user.referralCode}`
  const shareText = `Join me on ${brandName()}, the B2B marketplace for travel agents. Register with my referral code ${user.referralCode}: ${link}`
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((s) => ({ ...s, [k]: e.target.value })); setSaved(false) }

  return (
    <>
      <PageHeader title="My Profile" subtitle={user.email} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card title="Agency details">
          <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate() }}>
            <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
              <Select label="Title" value={f.title} onChange={set('title')}>{['Mr.', 'Ms.', 'Mrs.', 'Dr.'].map((t) => <option key={t}>{t}</option>)}</Select>
              <Input label="First name" value={f.firstName} onChange={set('firstName')} required />
              <Input label="Last name" value={f.lastName} onChange={set('lastName')} />
            </div>
            <div>
              <p className="label">What kind of business are you?</p>
              <BusinessTypePicker compact value={f.businessType} onChange={(b) => { setF((s) => ({ ...s, businessType: b })); setSaved(false) }} />
              <p className="mt-1 text-xs text-muted">Sets your menus and home screen; what you can do still depends on your plan.</p>
            </div>
            <Input label="Business name" value={f.agencyName} onChange={set('agencyName')} required />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Email" value={user.email} disabled hint="Contact support to change your email" />
              <PhoneInput label="Mobile" value={f.phone} onChange={(v) => set('phone')({ target: { value: v } })} required />
              <PlaceInput mode="city" label="City" value={f.city} onChange={(v) => set('city')({ target: { value: v } })} onPick={(v, h) => { set('city')({ target: { value: v } }); if (h.country) set('country')({ target: { value: h.country } }) }} />
              <PlaceInput mode="country" label="Country" value={f.country} onChange={(v) => set('country')({ target: { value: v } })} />
              <Input label="GST number" value={f.gstNumber} onChange={set('gstNumber')} hint="Printed on your invoices" />
            </div>
            <Textarea label="Billing address" rows={2} value={f.address} onChange={set('address')} hint="Printed on invoices and vouchers" />
            <Textarea label="About your agency" rows={4} value={f.about} onChange={set('about')} hint="Shown to other agents on the Suppliers page." />
            <ErrorNote error={save.error} />
            <div className="flex items-center gap-3">
              <Button type="submit" loading={save.isPending}>Save profile</Button>
              {saved && <span className="text-sm text-emerald-700">Saved.</span>}
            </div>
          </form>
        </Card>

        <div className="space-y-6">
          <Card title={<span className="flex items-center gap-2"><Share2 className="size-4" /> Refer an agent</span>}>
            <p className="text-sm text-muted">Your referral code</p>
            <p className="mt-1 font-mono text-2xl font-bold tracking-wider text-brand">{user.referralCode}</p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <a className="flex flex-col items-center gap-1 rounded-lg border border-line p-2 text-xs font-semibold hover:border-brand" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer"><MessageCircle className="size-5 text-[#25D366]" /> WhatsApp</a>
              <a className="flex flex-col items-center gap-1 rounded-lg border border-line p-2 text-xs font-semibold hover:border-brand" href={`mailto:?subject=${encodeURIComponent(`Join ${brandName()}`)}&body=${encodeURIComponent(shareText)}`}><Mail className="size-5 text-brand" /> E-mail</a>
              <button className="flex flex-col items-center gap-1 rounded-lg border border-line p-2 text-xs font-semibold hover:border-brand" onClick={() => { void navigator.clipboard.writeText(link); setCopied(true) }}>{copied ? <Check className="size-5 text-emerald-600" /> : <Copy className="size-5" />} Copy link</button>
            </div>
            {!!referrals.data?.length && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="label">Agents you referred ({referrals.data.length})</p>
                <ul className="space-y-1 text-sm">{referrals.data.map((r) => <li key={r.id}>{r.agencyName} <span className="text-xs text-muted">· {r.city}</span></li>)}</ul>
              </div>
            )}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Coins className="size-4" /> Market & currency</span>}>
            <p className="text-sm text-muted">The currencies you sell in, the currency prices are shown in and the exchange rates (ROE) are now under Settings.</p>
            <Link to="/app/currency" className="mt-2 inline-block text-sm font-semibold text-brand" data-currency-moved>Open currency & exchange rates →</Link>
          </Card>
          <AccountManagerCard />
          <TimeZoneCard />

          <Card title="Change password">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setPwSaved(false); changePw.mutate() }}>
              <Input label="Current password" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required />
              <Input label="New password" type="password" autoComplete="new-password" minLength={8} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required />
              <ErrorNote error={changePw.error} />
              {pwSaved && <Notice tone="green">Password changed.</Notice>}
              <Button type="submit" variant="outline" loading={changePw.isPending}>Change password</Button>
            </form>
          </Card>
        </div>
      </div>
    </>
  )
}

// ---------------- Support ----------------
export function Support() {
  const qc = useQueryClient()
  const tickets = useQuery({ queryKey: ['tickets'], queryFn: () => api.get<Ticket[]>('/support/tickets') })
  const [f, setF] = useState({ subject: '', message: '', bookingReference: '' })
  const m = useMutation({
    mutationFn: () => api.post('/support/tickets', f),
    onSuccess: () => { setF({ subject: '', message: '', bookingReference: '' }); void qc.invalidateQueries({ queryKey: ['tickets'] }) },
  })
  return (
    <>
      <PageHeader title="Support" subtitle="Raise a ticket and our desk will get back to you. For urgent help call 9047177477 or WhatsApp us." />
      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <Card title="New ticket">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
            <Input label="Subject" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required />
            <Input label="Booking reference" value={f.bookingReference} onChange={(e) => setF({ ...f, bookingReference: e.target.value })} hint="Optional" />
            <Textarea label="Message" rows={5} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required />
            <ErrorNote error={m.error} />
            <Button type="submit" loading={m.isPending}>Submit ticket</Button>
          </form>
        </Card>
        <Card title={`${brandName()} technical support`} className="lg:col-span-2 lg:order-first">
          <p className="mb-2 text-sm text-muted">Questions about using the platform (logins, screens, settings, errors) go here. Problems with a booking, PNR, ticket or delay are handled with the other agency: use the chat on the booking, or send a <Link to="/app/supplier-requests" className="text-brand underline">request to the supplier</Link>. <Link to="/app/complaints" className="text-brand underline">Complaints</Link> are only for technical problems.</p>
          <ChatPanel kind="Support" id={0} height="h-64" />
        </Card>
        <div className="space-y-3">
          {tickets.isLoading ? <Spinner /> : !tickets.data?.length ? <Empty title="No tickets yet" /> : tickets.data.map((t) => (
            <div key={t.id} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-semibold">{t.subject}</p><p className="text-xs text-muted">#{t.id} · {date(t.createdAt, true)}{t.bookingReference && ` · ${t.bookingReference}`}</p></div>
                <StatusBadge status={t.status === 'Approved' ? 'Closed' : t.status === 'Pending' ? 'Open' : t.status} />
              </div>
              <p className="mt-2 text-sm whitespace-pre-line">{t.message}</p>
              {t.reply && <div className="mt-3 rounded-lg bg-brand-light p-3 text-sm"><p className="label text-brand">Reply from support</p><p className="whitespace-pre-line">{t.reply}</p></div>}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}



// ---------------- Market & currency ----------------
// Currency & exchange rates (owner, 26 Nov 2026: "currency why it's in profile, it's not the correct place"): its own page under Settings
// (gear menu, All settings); My Profile keeps a link to it.
export function CurrencyPage() {
  return (
    <>
      <PageHeader title="Currency & exchange rates" subtitle="The currencies you sell in, the currency prices are shown in, and the exchange rates (ROE) used to show them." />
      <div className="max-w-3xl" data-currency-page><CurrencyCard /></div>
    </>
  )
}

/** The agency's time zone for alert / email / WhatsApp texts and its "today" (payment reminders). Screens always show the viewer's own clock. */
function TimeZoneCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['timezone'], queryFn: () => api.get<ZoneInfo>('/account/timezone') })
  const save = useMutation({ mutationFn: (tz: string) => api.put('/account/timezone', { timeZone: tz }), onSuccess: () => qc.invalidateQueries({ queryKey: ['timezone'] }) })
  if (!q.data) return null
  // A staff login sets its own clock (e.g. India staff of a Dubai agency); the owner sets the agency's.
  if (q.data.staff) return (
    <Card title="My time zone (staff login)">
      <Select label="Your clock for CRM follow-ups and the to-do" value={q.data.staffZone ?? ''} onChange={(e) => save.mutate(e.target.value)} disabled={save.isPending}
        hint="Only for your login. Alerts to the agency keep the agency's time zone.">
        <option value="">Same as the agency ({q.data.options.find((o) => o.id === q.data!.timeZone)?.label ?? q.data.timeZone})</option>
        {q.data.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </Select>
      <ErrorNote error={save.error} />
    </Card>
  )
  return (
    <Card title="Time zone">
      <Select label="Times in alerts, emails and WhatsApp" value={q.data.isDefault ? '' : q.data.timeZone} onChange={(e) => save.mutate(e.target.value)} disabled={save.isPending}
        hint="Also the clock for CRM follow-ups and the to-do ('today', due times), and your 'today' for payment reminders. Staff in another country can set their own.">
        <option value="">Default for your market ({q.data.options.find((o) => o.id === q.data!.timeZone)?.label ?? q.data.timeZone})</option>
        {q.data.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </Select>
      <ErrorNote error={save.error} />
    </Card>
  )
}

function CurrencyCard() {
  const qc = useQueryClient()
  const { refresh } = useAuth()
  const markets = useMarkets()
  const { data, isLoading } = useCurrencySettings()
  const [form, setForm] = useState<CurrencySettings | null>(null)
  const [saved, setSaved] = useState(false)
  const f = form ?? data
  const save = useMutation({
    mutationFn: () => api.put<CurrencySettings>('/account/currency', { tradeCurrencies: f!.tradeCurrencies, displayCurrency: f!.displayCurrency || null, rates: f!.ownRates ?? [], useOwnRoe: !!f!.useOwnRoe }),
    onSuccess: (r) => { setForm(r); setSaved(true); void qc.invalidateQueries({ queryKey: ['currency'] }); void refresh() },
  })
  if (isLoading || !f) return null
  const market = markets.data?.find((m) => m.code === f.marketCode)
  const upd = (patch: Partial<CurrencySettings>) => { setSaved(false); setForm({ ...f, ...patch }) }
  const disp = f.displayCurrency || f.effectiveDisplay || ''
  const own = f.ownRates ?? []
  const others = Array.from(new Set(['INR', 'AED', 'USD'].filter((c) => c !== disp)))

  return (
    <Card title="Market & currency">
      <div className="space-y-4">
        <p className="text-sm">Home market: <b>{flag(f.marketCode)} {market?.name ?? f.marketCode}</b> <span className="text-xs text-muted">(contact support to change)</span></p>

        <div>
          <span className="label">I sell in</span>
          <div className="flex flex-wrap gap-1">
            {ALL_CURRENCIES.map((c) => (
              <button type="button" key={c} onClick={() => upd({ tradeCurrencies: f.tradeCurrencies.includes(c) ? f.tradeCurrencies.filter((x) => x !== c) : [...f.tradeCurrencies, c] })}
                className={cx('rounded-md border px-2 py-1 text-xs font-semibold', f.tradeCurrencies.includes(c) ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{c}</button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">Your listings are priced in these currencies.</p>
        </div>

        <div className="border-t border-line pt-3">
          <Select label="Show prices converted to" value={f.displayCurrency ?? ''} onChange={(e) => upd({ displayCurrency: e.target.value || null })}>
            <option value="">My market's currency{f.effectiveDisplay && !f.displayCurrency ? ` (${f.effectiveDisplay})` : ''}</option>
            {ALL_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </Select>
          {disp && (
            <div className="mt-3 space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {([[false, 'Platform ROE', `Updated every day from market rates (or the rate ${brandName()} set for your agency).`], [true, 'My own ROE', 'Enter your own rates; only you see prices with them.']] as const).map(([v, t, d]) => (
                  <button type="button" key={t} onClick={() => upd({ useOwnRoe: v })} className={cx('rounded-lg border p-2.5 text-left text-sm', !!f.useOwnRoe === v ? 'border-brand ring-1 ring-brand' : 'border-line')}>
                    <b className="block">{t}</b><span className="text-xs text-muted">{d}</span>
                  </button>
                ))}
              </div>
              {!f.useOwnRoe ? (
                <div>
                  <span className="label">Platform rates into {disp}{f.asOf ? ` · ${new Date(f.asOf).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}</span>
                  {!(f.platformRates ?? []).length ? <p className="text-xs text-muted">No platform rates yet.</p> : (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                      {(f.platformRates ?? []).filter((r) => ['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR'].includes(r.currency)).map((r) => (
                        <span key={r.currency} className="tabular-nums">1 {r.currency} = <b>{r.rate.toLocaleString('en-IN', { maximumFractionDigits: 4 })}</b> {disp}{r.source === 'agency' && <span className="ml-1 text-[10px] text-brand">your rate</span>}</span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <span className="label">My exchange rates (ROE)</span>
                  {own.map((r, i) => (
                    <div key={i} className="flex items-center gap-2 text-sm">
                      <span className="w-6">1</span>
                      <select className="input w-24" value={r.currency} onChange={(e) => upd({ ownRates: own.map((x, j) => (j === i ? { ...x, currency: e.target.value } : x)) })} aria-label="Currency">
                        {ALL_CURRENCIES.filter((c) => c !== disp).map((c) => <option key={c}>{c}</option>)}
                      </select>
                      <span>=</span>
                      <input className="input" type="number" min={0} step="0.000001" value={r.rate} onChange={(e) => upd({ ownRates: own.map((x, j) => (j === i ? { ...x, rate: Number(e.target.value) } : x)) })} aria-label="Rate" />
                      <span className="text-xs font-semibold">{disp}</span>
                      <button type="button" className="p-1 text-muted hover:text-red-600" onClick={() => upd({ ownRates: own.filter((_, j) => j !== i) })} aria-label="Remove rate"><Trash2 className="size-4" /></button>
                    </div>
                  ))}
                  <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => {
                    const cur = others.find((c) => !own.some((r) => r.currency === c)) ?? 'USD'
                    upd({ ownRates: [...own, { currency: cur, rate: (f.platformRates ?? []).find((p) => p.currency === cur)?.rate ?? 1 }] })
                  }}>
                    <Plus className="size-3.5" /> Add rate
                  </button>
                </div>
              )}
              <p className="text-xs text-muted">Used only to show other sellers' prices in {disp}. You always pay in the seller's currency. {f.disclaimer}</p>
            </div>
          )}
        </div>
        <ErrorNote error={save.error} />
        {saved && <Notice tone="green">Saved.</Notice>}
        <Button variant="outline" onClick={() => save.mutate()} loading={save.isPending}>Save currency settings</Button>
      </div>
    </Card>
  )
}

interface AutoRenewInfo { id: number; plan: string; cycle: string; amount: number; status: 'Created' | 'Active' | 'Halted' | 'Cancelled' | 'Completed'; provider: string; startsAt: string; lastChargedAt?: string | null; charges: number }

/** Plans page: renew automatically through MP4's gateway (card / UPI AutoPay mandate). */
function AutoRenewCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['autorenew'], queryFn: () => api.get<{ current: AutoRenewInfo | null }>('/payments/autorenew') })
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const cancel = useMutation({ mutationFn: () => api.post('/payments/autorenew/cancel'), onSuccess: () => void qc.invalidateQueries({ queryKey: ['autorenew'] }) })
  const start = async () => {
    setErr(null); setBusy(true)
    try {
      const s = await api.post<AutoRenewStart>('/payments/autorenew/start')
      const r = await openMandate(s)
      await api.post('/payments/autorenew/confirm', r === 'simulated' ? { subscriptionId: s.subscriptionId, paymentId: null, signature: 'simulated-success' } : { subscriptionId: s.subscriptionId, paymentId: r.paymentId, signature: r.signature })
      void qc.invalidateQueries({ queryKey: ['autorenew'] })
    } catch (e) { setErr(e); void qc.invalidateQueries({ queryKey: ['autorenew'] }) } finally { setBusy(false) }
  }
  const a = q.data?.current
  const on = a && (a.status === 'Active' || a.status === 'Halted')
  return (
    <Card title="Auto-renew">
      {on ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p><b>{a.plan}</b> renews automatically {a.cycle === 'Monthly' ? 'every month' : 'every year'} for <b>{money(a.amount)}</b>.</p>
            <p className="text-muted">{a.charges > 0 && a.lastChargedAt ? `Last renewed ${date(a.lastChargedAt)}.` : `First renewal on ${date(a.startsAt)}.`}</p>
            {a.status === 'Halted' && <p className="font-semibold text-red-700">The last renewal payment failed. Update your card / UPI mandate, or renew manually.</p>}
          </div>
          <Button variant="outline" size="sm" loading={cancel.isPending} onClick={async () => { if (await confirmBox('Turn off auto-renew? Your plan stays active until it expires.')) cancel.mutate() }}>Turn off</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">Never let your plan lapse: renew automatically by card or UPI AutoPay through {brandName()}'s payment gateway. You can turn it off any time.</p>
          <Button size="sm" loading={busy} onClick={() => void start()}>Turn on auto-renew</Button>
        </div>
      )}
      <ErrorNote error={err ?? cancel.error} />
    </Card>
  )
}
