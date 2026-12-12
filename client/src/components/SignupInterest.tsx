// What a new agency wants (owner, 30 Nov 2026: "in registration can we get some interest"): buy / sell / both (required), products, the plan
// they're interested in (a free trial when MP4 offers one), business size and needs. The sign-up form uses InterestFields (texts translated,
// t() / tc()); the dashboard shows InterestNudge ("You said you want to sell hotels: upgrade to Basic Plus").
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Rocket, X } from 'lucide-react'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import { date, planName } from '../lib/format'
import { Card } from './ui'
import { brandName } from '../lib/brand'

export interface InterestChoice { value: string; label: string; hint?: string | null }
export interface InterestOptions { enabled: boolean; wantsRequired: boolean; wants: InterestChoice[]; products: InterestChoice[]; plans: InterestChoice[]; volumes: InterestChoice[]; staff: InterestChoice[]; needs: InterestChoice[]; trialDays: number; trialPlans: string[] }
export interface InterestValue { wants: string; products: string[]; plan: string; volume: string; staff: string; needs: string[] }
export const emptyInterest: InterestValue = { wants: '', products: [], plan: '', volume: '', staff: '', needs: [] }

export function useInterestOptions() {
  return useQuery({ queryKey: ['signup-interest-options'], queryFn: () => api.get<InterestOptions>('/public/signup-interest'), staleTime: 300_000 })
}

const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm transition ${on ? 'border-brand bg-brand text-on-brand' : 'border-line hover:border-brand'}`

/** The interest questions on the sign-up form. `joined` = came by a join link / referral code (buy / sell not required then). */
export function InterestFields({ value, onChange, joined }: { value: InterestValue; onChange: (v: InterestValue) => void; joined?: boolean }) {
  const { t, tc } = useT()
  const o = useInterestOptions().data
  const [more, setMore] = useState(false)
  if (!o?.enabled) return null
  const toggle = (k: 'products' | 'needs', v: string) => onChange({ ...value, [k]: value[k].includes(v) ? value[k].filter((x) => x !== v) : [...value[k], v] })
  const trial = o.trialDays > 0 && o.trialPlans.includes(value.plan)
  return (
    <fieldset className="space-y-3 rounded-xl border border-line-soft p-4" data-signup-interest>
      <legend className="px-1 text-sm font-semibold">{t('What do you want to do on {brand}?', { brand: brandName() })}{o.wantsRequired && !joined && <span className="text-red-600"> *</span>}</legend>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
        {o.wants.map((w) => (
          <label key={w.value} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm ${value.wants === w.value ? 'border-brand bg-brand-light font-semibold' : 'border-line hover:border-brand'}`} data-interest-wants={w.value}>
            <input type="radio" name="interest-wants" className="accent-brand" checked={value.wants === w.value} onChange={() => onChange({ ...value, wants: w.value })} required={o.wantsRequired && !joined} />
            {tc(w.label)}
          </label>
        ))}
      </div>
      <button type="button" onClick={() => setMore((m) => !m)} className="text-sm font-semibold text-brand hover:underline" data-interest-more>
        {more ? t('Hide the extra questions') : t('Tell us more (optional): products, plan, size')}
      </button>
      {more && (
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('Products you deal in')}</p>
            <div className="flex flex-wrap gap-1.5">{o.products.map((p) => <button key={p.value} type="button" className={chip(value.products.includes(p.value))} onClick={() => toggle('products', p.value)} data-interest-product={p.value}>{tc(p.label)}</button>)}</div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('Plan you are interested in')}</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {o.plans.map((p) => (
                <label key={p.value} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ${value.plan === p.value ? 'border-brand bg-brand-light' : 'border-line hover:border-brand'}`}>
                  <input type="radio" name="interest-plan" className="mt-0.5 accent-brand" checked={value.plan === p.value} onChange={() => onChange({ ...value, plan: p.value })} data-interest-plan={p.value} />
                  <span><span className="font-semibold">{tc(p.label)}</span>{p.hint && <span className="block text-xs text-muted">{tc(p.hint)}</span>}</span>
                </label>
              ))}
            </div>
            {trial && <p className="mt-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-interest-trial>{t('Free trial: you get this plan free for {n} days after signing up.', { n: o.trialDays })}</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm"><span className="mb-1 block font-medium">{t('Bookings a month')}</span>
              <select className="input" value={value.volume} onChange={(e) => onChange({ ...value, volume: e.target.value })}><option value="">{t('Choose…')}</option>{o.volumes.map((v) => <option key={v.value} value={v.value}>{tc(v.label)}</option>)}</select>
            </label>
            <label className="block text-sm"><span className="mb-1 block font-medium">{t('People in your team')}</span>
              <select className="input" value={value.staff} onChange={(e) => onChange({ ...value, staff: e.target.value })}><option value="">{t('Choose…')}</option>{o.staff.map((v) => <option key={v.value} value={v.value}>{tc(v.label)}</option>)}</select>
            </label>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('You would also like')}</p>
            <div className="flex flex-wrap gap-1.5">{o.needs.map((p) => <button key={p.value} type="button" className={chip(value.needs.includes(p.value))} onClick={() => toggle('needs', p.value)} data-interest-need={p.value}>{tc(p.label)}</button>)}</div>
          </div>
        </div>
      )}
    </fieldset>
  )
}

interface Mine { interest: { wants: string; products: string[] } | null; currentPlan: string; suggested?: string | null; suggestedName?: string | null; why?: string | null; showNudge: boolean; trialActive: boolean; trialUntil?: string | null }

/** Dashboard card: the plan that fits what the agency said at sign-up, or the days left of its free trial. */
export function InterestNudge() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['account-interest'], queryFn: () => api.get<Mine>('/account/interest'), staleTime: 300_000 })
  const hide = useMutation({ mutationFn: () => api.post('/account/interest/hide'), onSuccess: () => void qc.invalidateQueries({ queryKey: ['account-interest'] }) })
  const d = q.data
  if (!d?.showNudge) return null
  const days = d.trialUntil ? Math.max(0, Math.ceil((new Date(d.trialUntil).getTime() - Date.now()) / 86_400_000)) : 0
  return (
    <Card className="mb-6 border-brand/30 bg-brand-light/40">
      <div className="flex items-start gap-3" data-interest-nudge={d.trialActive ? 'trial' : 'upgrade'}>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-on-brand"><Rocket className="size-5" /></span>
        <div className="min-w-0 flex-1">
          {d.trialActive ? (
            <>
              <p className="font-semibold">Your free {d.suggestedName ?? 'plan'} trial: {days} day{days === 1 ? '' : 's'} left</p>
              <p className="text-sm text-muted">It ends on {date(d.trialUntil!)}. Upgrade before then to keep selling; otherwise you move back to {planName('Basic')} and your listings are paused, not deleted.</p>
            </>
          ) : (
            <>
              <p className="font-semibold">{d.suggestedName} fits what you told us</p>
              <p className="text-sm text-muted">Because {d.why}. You're on {d.currentPlan === 'Basic' ? 'Basic (buy only)' : d.currentPlan} now.</p>
            </>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Link to="/app/plans" className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-on-brand" data-interest-nudge-go>{d.trialActive ? 'Keep this plan' : `See ${d.suggestedName}`}</Link>
          </div>
        </div>
        {!d.trialActive && <button type="button" aria-label="Hide" onClick={() => hide.mutate()} className="rounded p-1 text-muted hover:bg-black/5"><X className="size-4" /></button>}
      </div>
    </Card>
  )
}
