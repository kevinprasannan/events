// Sign-up emails (owner, 28 Nov 2026: "when register need to send mail then only I will login ... when they approved some notification"):
// /verify-email/:token = the link in the sign-up email, /set-password/:token = the link in the approval email, /login?u= = the approval
// email's Log in button (opens the login box with the email filled in).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, MailCheck, XCircle } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { Button, ErrorNote, Input, Spinner } from '../../components/ui'
import { useT } from '../../lib/i18n'

function Shell({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="bg-paper px-4 py-12 sm:py-16">
      <div className="card mx-auto max-w-md p-6 text-center sm:p-8">
        <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-brand-light text-brand">{icon}</div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {children}
      </div>
    </section>
  )
}

/** Opens the login box (email filled in from ?u=), then shows the home page behind it. */
export function LoginRoute() {
  const { openLogin, user } = useAuth()
  const [p] = useSearchParams()
  const done = useRef(false)
  useEffect(() => { if (!done.current && !user) { done.current = true; openLogin(p.get('u') ?? undefined) } }, [openLogin, p, user])
  return <Navigate to={user ? (user.role === 'Admin' ? '/admin' : '/app') : '/'} replace />
}

export function VerifyEmailPage() {
  const { token = '' } = useParams()
  const { openLogin } = useAuth()
  const { t, tc } = useT()
  const once = useRef(false)
  const m = useMutation({ mutationFn: () => api.post<{ message: string; status: string; email: string }>('/auth/verify-email', { token }) })
  useEffect(() => { if (!once.current) { once.current = true; m.mutate() } }, [m])
  if (m.isPending || m.isIdle) return <Shell icon={<MailCheck className="size-7" />} title={t('Confirming your email')}><div className="mt-4"><Spinner /></div></Shell>
  if (m.isError) return (
    <Shell icon={<XCircle className="size-7" />} title={t("This link doesn't work")}>
      <div className="mt-3 text-left"><ErrorNote error={m.error} /></div>
      <p className="mt-3 text-sm text-muted">{t("Open the login and enter your email: you'll get the option to send a new link.")}</p>
      <Button className="mt-5 w-full" onClick={() => openLogin()}>{t('Open the login')}</Button>
    </Shell>
  )
  const r = m.data!
  return (
    <Shell icon={<CheckCircle2 className="size-7 text-emerald-600" />} title={t('Email confirmed')}>
      <p className="mt-3 text-muted" data-verify-result={r.status}>{tc(r.message)}</p>
      {r.status === 'Active'
        ? <Button className="mt-6 w-full" onClick={() => openLogin(r.email)} data-verify-login>{t('Log in')}</Button>
        : <Link to="/" className="mt-6 inline-block font-semibold text-brand hover:underline">{t('Back to home')}</Link>}
    </Shell>
  )
}

export function SetPasswordPage() {
  const { token = '' } = useParams()
  const { openLogin } = useAuth()
  const { t, tc } = useT()
  const info = useQuery({ queryKey: ['set-password', token], retry: false, queryFn: () => api.get<{ firstName: string; agencyName: string; email: string }>(`/auth/set-password/${encodeURIComponent(token)}`) })
  const [pw, setPw] = useState(''), [again, setAgain] = useState(''), [mismatch, setMismatch] = useState(false)
  const save = useMutation({ mutationFn: () => api.post<{ message: string; email: string }>('/auth/set-password', { token, newPassword: pw }) })
  const submit = (e: FormEvent) => { e.preventDefault(); setMismatch(pw !== again); if (pw === again) save.mutate() }

  if (info.isLoading) return <Shell icon={<KeyRound className="size-7" />} title={t('Set your password')}><div className="mt-4"><Spinner /></div></Shell>
  if (info.isError) return (
    <Shell icon={<XCircle className="size-7" />} title={t("This link doesn't work")}>
      <div className="mt-3 text-left"><ErrorNote error={info.error} /></div>
      <Button className="mt-5 w-full" onClick={() => openLogin()}>{t('Open the login')}</Button>
    </Shell>
  )
  if (save.isSuccess) return (
    <Shell icon={<CheckCircle2 className="size-7 text-emerald-600" />} title={t('Password set')}>
      <p className="mt-3 text-muted" data-setpw-done>{tc(save.data.message)}</p>
      <Button className="mt-6 w-full" onClick={() => openLogin(save.data.email)}>{t('Log in')}</Button>
    </Shell>
  )
  const d = info.data!
  return (
    <Shell icon={<KeyRound className="size-7" />} title={t('Set your password')}>
      <p className="mt-2 text-sm text-muted">{t('Hello {name}, choose a password for', { name: d.firstName })} <b>{d.agencyName}</b>. {t('You log in with')} <b className="break-all">{d.email}</b> {t('or your mobile number.')}</p>
      <form className="mt-5 space-y-3 text-left" onSubmit={submit} data-setpw-form>
        <Input label={t('New password')} type="password" autoComplete="new-password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} required
          hint={t('At least 8 characters. Not a common password, your email or your mobile number.')} />
        <Input label={t('Confirm the password')} type="password" autoComplete="new-password" minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} required />
        {mismatch && <p className="text-sm text-red-700">{t("The two passwords don't match.")}</p>}
        <ErrorNote error={save.error} />
        <Button type="submit" className="w-full" loading={save.isPending}>{t('Set password')}</Button>
      </form>
    </Shell>
  )
}
