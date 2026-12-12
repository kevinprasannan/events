// Admin → All settings → Add-ons (owner, 29 Nov 2026: "all addons in one page"): every add-on with its platform switch, plans, price,
// agencies using it and this month's revenue; Settings opens the add-on's own admin page (prices and switches stay there).
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { PageHeader, Spinner } from '../../components/ui'

interface Row { key: string; title: string; group: string; platformOn: boolean; plans?: string | null; price: string; agencies: number; revenueThisMonth: number; settingsLink: string; text: string; amounts?: string[] | null }
interface View { month: string; revenueThisMonth: number; items: Row[] }

export default function AdminAddOns() {
  const q = useQuery({ queryKey: ['admin', 'addons'], queryFn: () => api.get<View>('/admin/addons') })
  const v = q.data
  const on = (b: boolean) => <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${b ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-line-soft text-muted'}`}>{b ? 'On' : 'Off'}</span>
  return (
    <div data-admin-addons>
      <PageHeader title="Add-ons" subtitle="Every add-on agencies can use: what it does, on or off for the platform, which plans, every amount set (prices and free amounts per plan), how many agencies use it and what it earned this month. Change the amounts on each add-on's own page (Settings)." />
      {!v ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="card p-4"><p className="text-xs text-muted">Add-ons on</p><p className="text-2xl font-bold">{v.items.filter((i) => i.platformOn).length} <span className="text-sm font-medium text-muted">of {v.items.length}</span></p></div>
            <div className="card p-4"><p className="text-xs text-muted">Wallet revenue, {v.month}</p><p className="text-2xl font-bold" data-admin-addons-revenue>{money(v.revenueThisMonth, 'INR')}</p></div>
            <Link to="/admin/agency-usage" className="card hx-lift p-4"><p className="text-xs text-muted">Who uses what</p><p className="text-sm font-semibold text-brand">Agency usage →</p></Link>
          </div>
          <div className="card max-md:hidden overflow-x-auto">
            <table className="table w-full text-sm" data-admin-addons-table>
              <thead><tr><th className="text-left">Add-on</th><th>Platform</th><th className="text-left">Plans</th><th className="text-left">Amounts set</th><th className="text-right">Agencies</th><th className="text-right">This month</th><th /></tr></thead>
              <tbody>
                {v.items.map((r) => (
                  <tr key={r.key} data-admin-addon={r.key}>
                    <td className="max-w-80"><p className="font-semibold">{r.title}</p><p className="text-xs text-muted">{r.text}</p></td>
                    <td className="text-center">{on(r.platformOn)}</td>
                    <td className="text-xs">{r.plans ?? '—'}</td>
                    <td className="text-xs" data-admin-addon-amounts><ul className="space-y-0.5">{(r.amounts?.length ? r.amounts : [r.price]).map((a) => <li key={a}>• {a}</li>)}</ul></td>
                    <td className="text-right">{r.agencies}</td>
                    <td className="text-right font-semibold">{r.revenueThisMonth > 0 ? money(r.revenueThisMonth, 'INR') : '—'}</td>
                    <td className="text-right"><Link to={r.settingsLink} className="text-sm font-semibold text-brand">Settings</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-2 md:hidden">
            {v.items.map((r) => (
              <Link key={r.key} to={r.settingsLink} className="card block p-3">
                <div className="flex items-start justify-between gap-2"><p className="font-semibold">{r.title}</p>{on(r.platformOn)}</div>
                <p className="mt-1 text-xs text-muted">{r.text}</p><ul className="mt-1 space-y-0.5 text-xs">{(r.amounts?.length ? r.amounts : [r.price]).map((a) => <li key={a}>• {a}</li>)}</ul>
                <p className="mt-1 text-xs">{r.agencies} agencies{r.revenueThisMonth > 0 ? ` · ${money(r.revenueThisMonth, 'INR')} this month` : ''}</p>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
