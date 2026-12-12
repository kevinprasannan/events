import { InterestFields, emptyInterest, type InterestValue } from '../../components/SignupInterest'
import { PhoneInput } from '../../components/PhoneInput'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api, ApiError } from '../../lib/api'
import type { User } from '../../lib/types'
import { Button, ErrorNote, Input, Select } from '../../components/ui'
import { flag, useMarkets } from '../../lib/fx'
import { PlaceInput } from '../../components/PlaceInput'
import { HeardFromField } from '../../components/Onboarding'
import { BusinessTypePicker, isOrganiserSide } from '../../components/BusinessType'
import type { BusinessType } from '../../lib/types'
import { useT } from '../../lib/i18n'

/** Sign-up email check (28 Nov 2026): send the confirm link again from the "Check your email" screen. */
function ResendLink({ email }: { email: string }) {
  const { t, tc } = useT()
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="mt-4 text-sm">
      {msg ? <p className="text-emerald-700" data-resent>{tc(msg)}</p> : (
        <button type="button" className="font-semibold text-brand hover:underline disabled:opacity-60" disabled={busy}
          onClick={async () => { setBusy(true); try { setMsg((await api.post<{ message: string }>('/auth/verify-email/resend', { identifier: email })).message) } finally { setBusy(false) } }}>
          {t("Didn't get it? Send the link again")}
        </button>
      )}
    </div>
  )
}

/** The partner sign-up form (used by the CMS "Agent sign-up" block). */
export function AgentSignupForm({ title }: { title?: string }) {
  const { signIn } = useAuth()
  const { t, tc } = useT()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [f, setF] = useState({
    title: 'Mr.', firstName: '', lastName: '', agencyName: '', email: '', phone: '',
    password: '', confirm: '', city: '', country: 'India', gstNumber: '', referralCode: params.get('ref') ?? '', marketCode: 'IN', joinCode: params.get('join') ?? '', heardFrom: '', heardFromText: '',
  })
  const [agree, setAgree] = useState(false)
  const [interest, setInterest] = useState<InterestValue>(emptyInterest)
  const [businessType, setBusinessType] = useState<BusinessType | ''>(params.get('join') ? 'Agency' : '')
  // A seller's join link (/join/CODE): the new agent is connected to that seller when the account is made.
  const joining = useQuery({ queryKey: ['join', f.joinCode], enabled: !!f.joinCode, retry: false, queryFn: () => api.get<{ agencyName: string; open: boolean }>(`/join/${encodeURIComponent(f.joinCode)}`) })
  const markets = useMarkets()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState<string | null>(null)

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (f.password !== f.confirm) { setError(new Error(t('Passwords do not match.'))); return }
    if (!agree) { setError(new Error(t('Please accept the terms and conditions.'))); return }
    if (!businessType) { setError(new Error(t('Choose what kind of business you are.'))); return }
    setBusy(true)
    try {
      const { confirm: _c, joinCode, ...rest } = f
      const body = { ...rest, businessType, joinCode: joinCode || null, interest: interest.wants || interest.plan || interest.products.length || interest.needs.length ? { ...interest, wants: interest.wants || null, plan: interest.plan || null, volume: interest.volume || null, staff: interest.staff || null } : null }
      void _c
      const res = await api.post<{ token: string; user: User }>('/auth/register', body)
      signIn(res.token, res.user)
      nav('/app?welcome=1')
    } catch (err) {
      if (err instanceof ApiError && err.status === 202) setPending(err.message)
      else setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (pending) {
    const emailed = /sent a link/i.test(pending)
    return (
      <div className="card p-8 text-center" data-signup-done={emailed ? 'check-email' : 'pending'}>
        <CheckCircle2 className="mx-auto size-14 text-emerald-600" />
        <h2 className="mt-4 text-2xl font-bold">{emailed ? t('Check your email') : t('Registration received')}</h2>
        <p className="mt-2 text-muted">{tc(pending)}</p>
        {emailed && <ResendLink email={f.email} />}
        <Link to="/" className="mt-6 inline-block font-semibold text-brand hover:underline">{t('Back to home')}</Link>
      </div>
    )
  }

  return (
      <form onSubmit={submit} className="card space-y-4 p-6">
        <h2 className="text-lg font-semibold">{title ?? t('Partner sign up')}</h2>
        {joining.data?.open && <p className="rounded-lg bg-brand-light p-3 text-sm" data-join-banner>{t('You are joining as an agent of')} <b>{joining.data.agencyName}</b>{t(": you'll be connected to them as soon as your account is made.")}</p>}
        <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
          <Select label={t('Title')} value={f.title} onChange={set('title')}>
            {['Mr.', 'Ms.', 'Mrs.', 'Dr.'].map((t) => <option key={t}>{t}</option>)}
          </Select>
          <Input label={t('First name')} value={f.firstName} onChange={set('firstName')} required autoComplete="given-name" />
          <Input label={t('Last name')} value={f.lastName} onChange={set('lastName')} autoComplete="family-name" />
        </div>
        <div>
          <p className="label">{t('What kind of business are you?')}</p>
          <BusinessTypePicker value={businessType} onChange={(b) => { setBusinessType(b); if (isOrganiserSide(b) && !interest.wants) setInterest((x) => ({ ...x, wants: 'sell' })) }} />
        </div>
        <Input label={t('Business / company name')} value={f.agencyName} onChange={set('agencyName')} required autoComplete="organization" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('Email')} type="email" value={f.email} onChange={set('email')} required autoComplete="email" />
          <PhoneInput label={t('Mobile number')} market={f.marketCode} value={f.phone} onChange={(v) => set('phone')({ target: { value: v } })} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label={t('Market')} value={f.marketCode} onChange={(e) => {
            const m = markets.data?.find((x) => x.code === e.target.value)
            setF((s) => ({ ...s, marketCode: e.target.value, country: m?.name ?? s.country }))
          }} hint={t('Your home market and currency')}>
            {(markets.data ?? [{ code: 'IN', name: 'India', currency: 'INR' }]).map((m) => <option key={m.code} value={m.code}>{flag(m.code)} {tc(m.name)} ({m.currency})</option>)}
          </Select>
          <PlaceInput mode="city" label={t('City')} value={f.city} onChange={(v) => set('city')({ target: { value: v } })} onPick={(v, h) => { set('city')({ target: { value: v } }); if (h.country) set('country')({ target: { value: h.country } }) }} required />
          <PlaceInput mode="country" label={t('Country')} value={f.country} onChange={(v) => set('country')({ target: { value: v } })} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('GST number')} value={f.gstNumber} onChange={set('gstNumber')} hint={t('Optional')} />
          <Input label={t('Referral code')} value={f.referralCode} onChange={set('referralCode')} hint={t('Optional')} />
        </div>
        <HeardFromField value={f.heardFrom} text={f.heardFromText} joined={!!(f.joinCode || f.referralCode.trim())}
          onChange={(v, t) => { set('heardFrom')({ target: { value: v } }); set('heardFromText')({ target: { value: t } }) }} />
        <InterestFields value={interest} onChange={setInterest} joined={!!(f.joinCode || f.referralCode.trim())} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('Password')} type="password" minLength={8} value={f.password} onChange={set('password')} required autoComplete="new-password" hint={t('At least 8 characters. Not a common password, your email or your mobile number.')} />
          <Input label={t('Confirm password')} type="password" minLength={8} value={f.confirm} onChange={set('confirm')} required autoComplete="new-password" />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>{t('I agree to the')} <Link to="/terms" className="font-semibold text-brand hover:underline" target="_blank">{t('terms & conditions')}</Link> {t('and')} <Link to="/privacy" className="font-semibold text-brand hover:underline" target="_blank">{t('privacy policy')}</Link>.</span>
        </label>
        <ErrorNote error={error} />
        <Button type="submit" variant="accent" size="lg" className="w-full" loading={busy}>{t('Create my account')}</Button>
      </form>
  )
}
