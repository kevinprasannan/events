import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock } from 'lucide-react'
import { api } from '../lib/api'
import { date, money, plural } from '../lib/format'
import type { BillingCycle, PlanTier } from '../lib/types'
import { Badge, Card } from './ui'

export interface PlanQuote { tier: PlanTier; name: string; isRenewal: boolean; fullPrice: number; credit: number; payNow: number; validFrom: string; validUntil: string; creditLines: { label: string; days: number; amount: number }[]; cycle: BillingCycle; feeCredit: number }
export interface SubItem { kind: string; name: string; status: string; startAt?: string | null; endsAt?: string | null; daysLeft?: number | null; graceEndsAt?: string | null; price?: number | null; priceUnit: string; manageUrl?: string | null }
export interface Period { kind: string; name: string; startAt: string; endAt: string; value: number; paid: number; credit: number; source: string; createdAt: string; cycle: BillingCycle; feeCredit: number }
export interface SubscriptionsData { plan: SubItem; addOns: SubItem[]; quotes: PlanQuote[]; history: Period[]; graceDays: number; cycle: BillingCycle; feeCreditAvailable: number }

export const useSubscriptions = (enabled = true) => useQuery({ queryKey: ['subscriptions'], queryFn: () => api.get<SubscriptionsData>('/subscriptions'), enabled, staleTime: 60_000 })

const TONE: Record<string, 'green' | 'amber' | 'red' | 'gray' | 'brand'> = { Active: 'green', 'Included in plan': 'brand', Grace: 'amber', Expired: 'red', Free: 'gray', 'Not active': 'gray' }

/** Banner across the app when the plan is about to end, in its grace period, or has ended. */
export function PlanExpiryBanner() {
  const q = useSubscriptions()
  const p = q.data?.plan
  if (!p || p.status === 'Free') return null
  if (p.status === 'Active' && (p.daysLeft == null || p.daysLeft > 7)) return null
  const grace = p.status === 'Grace'
  return (
    <div className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-2 text-sm ${grace ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
      <span className="flex items-center gap-2"><AlertTriangle className="size-4" />
        {grace ? `Your ${p.name} plan expired on ${date(p.endsAt)}. Renew by ${date(p.graceEndsAt)} or your listings will be paused.`
          : `Your ${p.name} plan ends on ${date(p.endsAt)} (${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left).`}
      </span>
      <Link to="/app/plans" className="font-semibold underline">Renew now</Link>
    </div>
  )
}

export function SubscriptionsPanel({ data }: { data: SubscriptionsData }) {
  const p = data.plan
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
      <Card title={<span className="flex items-center gap-2"><CalendarClock className="size-4" /> Your plan</span>}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xl font-bold">{p.name}</p>
            {p.status === 'Free' ? <p className="text-sm text-muted">Free plan, no expiry.</p> : <>
              <p className="text-sm text-muted">{p.startAt ? `${date(p.startAt)} – ` : 'Valid until '}{date(p.endsAt)}</p>
              {p.status === 'Active' && p.daysLeft != null && <p className="text-sm">{p.daysLeft} day{p.daysLeft === 1 ? '' : 's'} left</p>}
              {p.status === 'Grace' && <p className="text-sm text-red-700">Expired. Renew by {date(p.graceEndsAt)} ({data.graceDays}-day grace period) to keep your listings live.</p>}
            </>}
          </div>
          <Badge tone={TONE[p.status] ?? 'gray'}>{p.status === 'Grace' ? 'Grace period' : p.status}</Badge>
        </div>
        {p.price != null && p.status !== 'Free' && <p className="mt-2 text-xs text-muted">{money(p.price)} / {p.priceUnit} ({data.cycle === 'Monthly' ? 'monthly' : 'yearly'} plan). When you upgrade, unused days are deducted from the new price.</p>}
        {data.feeCreditAvailable > 0 && <p className="mt-2 rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-800">You have <b>{money(data.feeCreditAvailable)}</b> of paid platform fees that count toward your next plan payment.</p>}
      </Card>
      <Card title="Add-ons" action={<Link to="/app/addons" className="text-sm font-semibold text-brand" data-all-addons>See all add-ons</Link>}>
        {!data.addOns.length ? <p className="text-sm text-muted">No add-ons offered right now.</p> : (
          <div className="divide-y divide-line/70">
            {data.addOns.map((a) => (
              <div key={a.kind} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-semibold">{a.name}</p>
                  <p className="text-xs text-muted">{a.status === 'Included in plan' ? 'Included in your plan' : a.endsAt ? `${a.status === 'Active' ? 'Until' : 'Ended'} ${date(a.endsAt)}${a.daysLeft != null ? ` · ${plural(a.daysLeft, 'day')} left` : ''}` : `${money(a.price)} / ${a.priceUnit}`}</p>
                </div>
                <span className="flex items-center gap-2"><Badge tone={TONE[a.status] ?? 'gray'}>{a.status}</Badge>{a.manageUrl && a.status !== 'Included in plan' && <Link to={a.manageUrl} className="text-xs font-semibold text-brand underline">{a.status === 'Active' ? 'Renew' : 'Get it'}</Link>}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

export function SubscriptionHistory({ data }: { data: SubscriptionsData }) {
  if (!data.history.length) return null
  return (
    <Card title="Subscription history" className="mt-6">
      <div className="-m-5 overflow-x-auto">
        <table className="table">
          <thead><tr><th>What</th><th>Period</th><th className="text-right">Price</th><th className="text-right">Credit deducted</th><th className="text-right">Paid</th><th>How</th></tr></thead>
          <tbody>
            {data.history.map((h, i) => (
              <tr key={i}>
                <td className="font-semibold">{h.name}{h.kind === 'Plan' && <span className="block text-xs font-normal text-muted">{h.cycle === 'Monthly' ? 'Monthly' : 'Yearly'}</span>}</td>
                <td className="whitespace-nowrap text-xs">{date(h.startAt)} – {date(h.endAt)}</td>
                <td className="text-right tabular-nums">{money(h.value)}</td>
                <td className="text-right tabular-nums">{h.credit > 0 ? `− ${money(h.credit)}` : '—'}{h.feeCredit > 0 && <span className="block text-xs text-emerald-700">incl. {money(h.feeCredit)} platform fees</span>}</td>
                <td className="text-right font-semibold tabular-nums">{money(h.paid)}</td>
                <td className="text-xs text-muted">{h.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
