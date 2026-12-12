// Agents page (owner, 11 Dec 2026: "show it in the agency detail on Agents page ... when I click the agent on admin need to show these: what's he
// interested and what he now"): a short "Wants: …" line per agency and, on click, a right panel with what it said at sign-up next to what it is
// and uses today. Server: SignupInterestService.BriefAsync / AgencyAsync (GET /api/admin/signup-interest/brief, /agency/{id}).
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, Crown, Minus, Sparkles, Target, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { date, dateTime } from '../lib/format'
import { Badge, Modal, Spinner } from './ui'

export interface InterestBrief { wants: string; text: string; ready: boolean; suggestedName?: string | null; trialActive: boolean }
interface InterestRecord { wants: string; products: string[]; plan?: string | null; volume?: string | null; staff?: string | null; needs: string[]; at: string; trialTier?: string | null; trialUntil?: string | null }
interface NeedNow { key: string; label: string; wanted: boolean; using?: boolean | null; now: string }
interface ProductNow { key: string; label: string; wanted: boolean; listings: number; bought: number; sold: number }
interface AgencyNow {
  planName: string; plan: string; planExpiresAt?: string | null; status: string; emailUnconfirmed: boolean; joined: string; manager?: string | null; heardFrom?: string | null
  lastLogin?: string | null; listings: number; bought: number; sold: number; bought30: number; sold30: number; suppliers: number; buyers: number; crmLeads: number; staffLogins: number
}
interface AgencyView {
  id: number; agencyName: string; name: string; city: string; country: string; email: string; phone: string
  interest?: InterestRecord | null; wantsLabel?: string | null; planLabel?: string | null; volumeLabel?: string | null; staffLabel?: string | null
  suggested?: string | null; suggestedName?: string | null; why?: string | null; ready: boolean; trialActive: boolean; trialUntil?: string | null
  now: AgencyNow; needs: NeedNow[]; products: ProductNow[]
}

/** Sign-up answers in one short line per agency id (the ids on the page). */
export function useInterestBriefs(ids: number[]) {
  const key = [...ids].sort((a, b) => a - b).join(',')
  return useQuery({
    queryKey: ['admin', 'interest-brief', key], enabled: key.length > 0, staleTime: 60_000,
    queryFn: () => api.get<Record<string, InterestBrief>>(`/admin/signup-interest/brief?ids=${key}`),
  })
}

export function InterestLine({ b }: { b?: InterestBrief }) {
  if (!b) return <p className="mt-1 text-xs text-muted" data-interest-line="none">Wants: not asked</p>
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1 text-xs" data-interest-line>
      <Target className="size-3 shrink-0 text-brand" /><span className="text-muted">Wants:</span> <span>{b.text}</span>
      {b.trialActive && <Badge tone="blue">Free trial</Badge>}
      {b.ready && b.suggestedName && <Badge tone="accent"><Sparkles className="size-3" />Ready → {b.suggestedName}</Badge>}
    </p>
  )
}

const WANTS_TONE: Record<string, 'blue' | 'green' | 'brand'> = { buy: 'blue', sell: 'green', both: 'brand' }

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg border border-line-soft p-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  )
}

/** The right panel: "What they wanted at sign-up" next to "What they are now". */
export function AgencyInterestPanel({ id, onClose, onChangePlan }: { id: number; onClose: () => void; onChangePlan?: () => void }) {
  const q = useQuery({ queryKey: ['admin', 'interest-agency', id], queryFn: () => api.get<AgencyView>(`/admin/signup-interest/agency/${id}`) })
  const v = q.data
  const r = v?.interest
  return (
    <Modal open onClose={onClose} title={v ? v.agencyName : 'Agency'} size="lg">
      {q.isLoading || !v ? <Spinner /> : (
        <div className="space-y-5" data-agency-interest={id}>
          <p className="text-sm text-muted">{v.name} · {v.city}, {v.country} · <a className="text-brand" href={`mailto:${v.email}`}>{v.email}</a> · <a className="text-brand" href={`tel:${v.phone}`}>{v.phone}</a></p>

          {v.ready && v.suggestedName && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent-light p-3 text-sm" data-ready>
              <Sparkles className="size-5 shrink-0 text-accent" />
              {v.trialActive
                ? <span><b>In a free {v.now.planName} trial until {date(v.trialUntil)}</b>: call them to make it a paid plan{v.why ? ` (${v.why})` : ''}; otherwise they go back to Basic.</span>
                : <span><b>Ready to upgrade → {v.suggestedName}</b>{v.why ? `: ${v.why}` : ''}. Now on {v.now.planName}.</span>}
              {onChangePlan && <button type="button" className="ml-auto text-sm font-semibold text-brand hover:underline" onClick={onChangePlan}>Change plan</button>}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-line-soft p-4" data-interest-wanted>
              <h3 className="mb-3 flex items-center gap-2 font-semibold"><Target className="size-4 text-brand" /> What they wanted at sign-up</h3>
              {!r ? <p className="text-sm text-muted">Not asked: they joined by a join link / referral code, before 30 Nov 2026, or the question was off.</p> : (
                <dl className="space-y-2 text-sm">
                  <div><dt className="text-xs text-muted">Wants to</dt><dd><Badge tone={WANTS_TONE[r.wants] ?? 'gray'}>{v.wantsLabel}</Badge></dd></div>
                  <div><dt className="text-xs text-muted">Products</dt><dd>{r.products.length ? v.products.filter((p) => p.wanted).map((p) => p.label).join(', ') : '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Plan interested in</dt><dd>{v.planLabel ?? '—'}</dd></div>
                  <div className="flex gap-6">
                    <div><dt className="text-xs text-muted">Bookings a month</dt><dd>{v.volumeLabel ?? '—'}</dd></div>
                    <div><dt className="text-xs text-muted">Team</dt><dd>{v.staffLabel ?? '—'}</dd></div>
                  </div>
                  <div><dt className="text-xs text-muted">Needs</dt><dd>{r.needs.length ? v.needs.filter((n) => n.wanted).map((n) => n.label).join(', ') : '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Answered</dt><dd>{dateTime(r.at)}{r.trialTier && r.trialUntil ? ` · free trial until ${date(r.trialUntil)}` : ''}</dd></div>
                </dl>
              )}
            </section>

            <section className="rounded-xl border border-line-soft p-4" data-interest-now>
              <h3 className="mb-3 flex items-center gap-2 font-semibold"><Crown className="size-4 text-brand" /> What they are now</h3>
              <dl className="space-y-2 text-sm">
                <div><dt className="text-xs text-muted">Plan</dt><dd className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="brand">{v.now.planName}</Badge>
                  {v.trialActive && <Badge tone="blue">Free trial</Badge>}
                  {v.now.planExpiresAt && <span className="text-xs text-muted">until {date(v.now.planExpiresAt)}</span>}
                </dd></div>
                <div><dt className="text-xs text-muted">Status</dt><dd>{v.now.status}{v.now.emailUnconfirmed ? ' · email not confirmed' : ''}</dd></div>
                <div className="flex gap-6">
                  <div><dt className="text-xs text-muted">Joined</dt><dd>{date(v.now.joined)}</dd></div>
                  <div><dt className="text-xs text-muted">Last login</dt><dd>{v.now.lastLogin ? dateTime(v.now.lastLogin) : 'Never'}</dd></div>
                </div>
                <div><dt className="text-xs text-muted">Account manager</dt><dd>{v.now.manager ?? <span className="text-amber-700">No manager</span>}</dd></div>
                <div><dt className="text-xs text-muted">Came to know us by</dt><dd>{v.now.heardFrom ?? 'Not asked'}</dd></div>
              </dl>
            </section>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-interest-stats>
            <Stat label="Bookings bought" value={v.now.bought} sub={`${v.now.bought30} in 30 days`} />
            <Stat label="Bookings sold" value={v.now.sold} sub={`${v.now.sold30} in 30 days`} />
            <Stat label="Active listings" value={v.now.listings} />
            <Stat label="Handshakes" value={v.now.suppliers + v.now.buyers} sub={`${v.now.suppliers} suppliers · ${v.now.buyers} buyers`} />
          </div>

          {v.products.length > 0 && (
            <section data-interest-products>
              <h3 className="mb-2 font-semibold">Products: wanted vs now</h3>
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Product</th><th>Wanted</th><th className="text-right">Listings</th><th className="text-right">Bought</th><th className="text-right">Sold</th></tr></thead>
                <tbody>{v.products.map((p) => (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <td>{p.wanted ? <Check className="size-4 text-emerald-600" aria-label="Yes" /> : <Minus className="size-4 text-muted" aria-label="No" />}</td>
                    <td className="text-right">{p.listings}</td><td className="text-right">{p.bought}</td><td className="text-right">{p.sold}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </section>
          )}

          <section data-interest-needs>
            <h3 className="mb-2 font-semibold">Needs: wanted vs using now</h3>
            <ul className="divide-y divide-line rounded-xl border border-line-soft">
              {v.needs.map((n) => (
                <li key={n.key} className="flex items-center gap-3 px-3 py-2 text-sm" data-need={n.key} data-using={n.using === true ? 'yes' : n.using === false ? 'no' : 'unknown'}>
                  {n.using ? <Check className="size-4 shrink-0 text-emerald-600" /> : n.wanted ? <X className="size-4 shrink-0 text-amber-600" /> : <Minus className="size-4 shrink-0 text-muted" />}
                  <span className="min-w-0 flex-1"><span className={n.wanted ? 'font-semibold' : ''}>{n.label}</span>{n.wanted && <Badge tone="brand" className="ml-2">Wanted</Badge>}
                    <span className="block text-xs text-muted">{n.now}</span></span>
                  {n.wanted && !n.using && <span className="text-xs text-amber-700">Not using yet</span>}
                </li>
              ))}
            </ul>
          </section>

          <div className="flex flex-wrap gap-3 text-sm">
            <Link className="inline-flex items-center gap-1 font-semibold text-brand hover:underline" to={`/admin/signup-interest?q=${encodeURIComponent(v.agencyName)}`}>Sign-up interest <ArrowRight className="size-3.5" /></Link>
            <Link className="inline-flex items-center gap-1 font-semibold text-brand hover:underline" to={`/admin/agency-usage?q=${encodeURIComponent(v.agencyName)}`}>Everything they use (Agency usage) <ArrowRight className="size-3.5" /></Link>
          </div>
        </div>
      )}
    </Modal>
  )
}
