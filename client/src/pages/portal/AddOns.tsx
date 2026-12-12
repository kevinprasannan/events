// Money → My add-ons (owner, 29 Nov 2026: "all addons in one page"): every add-on as a card (what it does, in the plan or not, on / off,
// price, this month's use and cost) with the wallet on top; each card links to the add-on's own page, where its switches stay.
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { PageHeader, Spinner } from '../../components/ui'

export interface AddOnCard { key: string; title: string; text: string; group: string; state: 'on' | 'off' | 'not_included' | 'unavailable'; note?: string | null; price: string; usage?: string | null; costThisMonth: number; link: string; action: string }
interface View { wallet: number; costThisMonth: number; month: string; plan: string; items: AddOnCard[] }

export const STATE: Record<AddOnCard['state'], { label: string; cls: string }> = {
  on: { label: 'On', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
  off: { label: 'Off', cls: 'bg-line-soft text-muted' },
  not_included: { label: 'Not in your plan', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  unavailable: { label: 'Not available', cls: 'bg-line-soft text-muted' },
}

export default function AddOnsPage() {
  const q = useQuery({ queryKey: ['addons'], queryFn: () => api.get<View>('/addons') })
  const v = q.data
  const groups = v ? [...new Set(v.items.map((i) => i.group))] : []
  return (
    <div data-addons>
      <PageHeader title="My add-ons" subtitle="Every add-on in one place: what it does, whether your plan includes it, on or off, the price and what you used this month. Open one to change it." />
      {!v ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="card p-4"><p className="text-xs text-muted">Wallet & Services</p><p className="text-2xl font-bold" data-addons-wallet>{money(v.wallet, 'INR')}</p><Link to="/app/price-service" className="text-xs font-semibold text-brand">Top up</Link></div>
            <div className="card p-4"><p className="text-xs text-muted">Add-on cost, {v.month}</p><p className="text-2xl font-bold" data-addons-cost>{money(v.costThisMonth, 'INR')}</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Add-ons on</p><p className="text-2xl font-bold" data-addons-on>{v.items.filter((i) => i.state === 'on').length} <span className="text-sm font-medium text-muted">of {v.items.length}</span></p></div>
            <div className="card p-4"><p className="text-xs text-muted">Your plan</p><p className="text-2xl font-bold">{v.plan}</p><Link to="/app/plans" className="text-xs font-semibold text-brand">Plans & status</Link></div>
          </div>
          {groups.map((g) => (
            <section key={g}>
              <h2 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{g}</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {v.items.filter((i) => i.group === g).map((i) => (
                  <Link key={i.key} to={i.link} className="card hx-lift flex flex-col gap-2 p-4" data-addon={i.key} data-addon-state={i.state}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold">{i.title}</p>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${STATE[i.state].cls}`}>{STATE[i.state].label}</span>
                    </div>
                    <p className="text-sm text-muted">{i.text}</p>
                    {i.note && <p className="text-xs font-medium">{i.note}</p>}
                    <div className="mt-auto space-y-1 border-t border-line-soft pt-2 text-xs">
                      <p><span className="text-muted">Price:</span> {i.price}</p>
                      {i.usage && <p><span className="text-muted">This month:</span> {i.usage}</p>}
                      {i.costThisMonth > 0 && <p className="flex items-center gap-1"><Wallet className="h-3.5 w-3.5 text-muted" /> <b>{money(i.costThisMonth, 'INR')}</b> <span className="text-muted">charged this month</span></p>}
                    </div>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-brand">{i.action} <ArrowRight className="h-4 w-4" /></span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
