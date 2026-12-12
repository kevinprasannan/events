import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { KeyRound, Smartphone } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api, ApiError } from '../lib/api'
import type { User } from '../lib/types'
import { Button, ErrorNote, Input, Modal, Notice, cx } from './ui'

type Mode = 'password' | 'otp' | 'forgot'
interface AuthResponse { token: string; user: User }
interface OtpSent { message: string; maskedTarget: string; devCode?: string | null }
/** Admins with two-step login (25 Nov 2026): the password was right, now the code sent by SMS and email. */
interface TwoStep { otpRequired: true; challenge: string; sentTo: string; devCode?: string | null }

export function LoginModal() {
  const { loginOpen, closeLogin, signIn, loginPrefill } = useAuth()
  const nav = useNavigate()
  const [mode, setMode] = useState<Mode>('password')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [otpSent, setOtpSent] = useState<OtpSent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [twoStep, setTwoStep] = useState<TwoStep | null>(null)

  useEffect(() => { if (loginOpen && loginPrefill) setIdentifier(loginPrefill) }, [loginOpen, loginPrefill])
  // Sign-up email check (28 Nov 2026): a login refused because the email isn't confirmed yet offers the link again.
  const needsConfirm = error instanceof ApiError && error.status === 403 && /confirm your email/i.test(error.message)
  const resend = () => run(async () => {
    const r = await api.post<{ message: string }>('/auth/verify-email/resend', { identifier })
    setError(null); setInfo(r.message)
  })

  const switchMode = (m: Mode) => { setMode(m); setOtpSent(null); setCode(''); setError(null); setInfo(null); setTwoStep(null) }

  const finish = (res: AuthResponse) => {
    signIn(res.token, res.user)
    setPassword(''); setCode(''); setOtpSent(null); setTwoStep(null)
    let next: string | null = null
    try { next = sessionStorage.getItem('m4t.afterLogin'); sessionStorage.removeItem('m4t.afterLogin') } catch { /* ignore */ }
    nav(res.user.role === 'Admin' ? '/admin' : res.user.role === 'Advertiser' ? '/ads' : next?.startsWith('/app/') ? next : '/app')
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null)
    try { await fn() } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const onPassword = (e: FormEvent) => {
    e.preventDefault()
    if (twoStep) { void run(async () => finish(await api.post<AuthResponse>('/auth/login/2fa', { challenge: twoStep.challenge, code }))); return }
    void run(async () => {
      const res = await api.post<AuthResponse | TwoStep>('/auth/login', { identifier, password })
      if ('otpRequired' in res && res.otpRequired) { setTwoStep(res); setCode('') } else finish(res as AuthResponse)
    })
  }

  const sendOtp = (purpose: 'Login' | 'ResetPassword') =>
    run(async () => {
      const res = await api.post<OtpSent>('/auth/otp/send', { identifier, purpose })
      setOtpSent(res)
    })

  const onOtp = (e: FormEvent) => {
    e.preventDefault()
    if (!otpSent) { void sendOtp('Login'); return }
    void run(async () => finish(await api.post<AuthResponse>('/auth/otp/login', { identifier, code })))
  }

  const onReset = (e: FormEvent) => {
    e.preventDefault()
    if (!otpSent) { void sendOtp('ResetPassword'); return }
    void run(async () => {
      await api.post('/auth/password/reset', { identifier, code, newPassword })
      switchMode('password')
      setInfo('Password reset. Log in with your new password.')
    })
  }

  const otpBlock = otpSent && (
    <>
      <Notice tone="green">
        {otpSent.message} {otpSent.maskedTarget && <span className="font-mono">({otpSent.maskedTarget})</span>}
        {otpSent.devCode && <span className="mt-1 block text-xs">Development mode. Your OTP is <b className="font-mono">{otpSent.devCode}</b></span>}
      </Notice>
      <Input label="Enter OTP" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
      <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => void sendOtp(mode === 'forgot' ? 'ResetPassword' : 'Login')} disabled={busy}>
        Resend OTP
      </button>
    </>
  )

  return (
    <Modal open={loginOpen} onClose={closeLogin} title={mode === 'forgot' ? 'Reset password' : 'Sign in'} size="sm" center>
      <div className="relative -mx-5 -mt-5 mb-5 overflow-hidden bg-deep px-6 py-6 text-white" data-login-hero>
        <svg aria-hidden viewBox="0 0 200 120" className="pointer-events-none absolute -right-4 -bottom-8 h-36 text-accent/15"><path d="M10 110 C 60 20, 140 20, 190 110" fill="none" stroke="currentColor" strokeWidth="14" /><path d="M40 110 C 75 50, 125 50, 160 110" fill="none" stroke="currentColor" strokeWidth="10" /></svg>
        <p className="text-[11px] font-bold tracking-[.16em] text-accent uppercase">{mode === 'forgot' ? 'Forgot your password?' : 'Welcome back'}</p>
        <p className="mt-1 text-xl font-extrabold">{mode === 'forgot' ? 'We will send you a code' : 'Sign in to your agency'}</p>
        <p className="mt-1 text-sm text-white/65">{mode === 'forgot' ? 'Enter your email or mobile number.' : 'Buy, sell and manage every trip in one place.'}</p>
      </div>
      {mode !== 'forgot' && (
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-paper p-1">
          {([['password', 'Password', KeyRound], ['otp', 'OTP', Smartphone]] as const).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              onClick={() => switchMode(m)}
              className={cx('flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors', mode === m ? 'bg-deep text-white shadow-sm' : 'text-muted hover:text-ink')}
            >
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      )}

      {info && <div className="mb-3"><Notice tone="green">{info}</Notice></div>}

      <form className="space-y-3" onSubmit={mode === 'password' ? onPassword : mode === 'otp' ? onOtp : onReset}>
        <Input
          label="Email or mobile number"
          autoComplete="username"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          disabled={!!otpSent || !!twoStep}
          required
          autoFocus
        />

        {mode === 'password' && twoStep && (
          <div className="space-y-3" data-two-step>
            <Notice tone="green">Password correct. We sent a login code to <span className="font-mono">{twoStep.sentTo}</span>.
              {twoStep.devCode && <span className="mt-1 block text-xs">Development mode. Your code is <b className="font-mono">{twoStep.devCode}</b></span>}</Notice>
            <Input label="Login code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
            <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => { setTwoStep(null); setCode('') }}>Start again</button>
          </div>
        )}
        {mode === 'password' && !twoStep && (
          <>
            <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <div className="text-right">
              <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => switchMode('forgot')}>Forgot password?</button>
            </div>
          </>
        )}

        {mode === 'otp' && otpBlock}

        {mode === 'forgot' && (
          <>
            {otpBlock}
            {otpSent && <Input label="New password" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required hint="At least 8 characters" />}
          </>
        )}

        <ErrorNote error={error} />
        {needsConfirm && (
          <Button type="button" variant="outline" className="w-full" onClick={() => void resend()} loading={busy} data-resend-confirm>Send the link again</Button>
        )}

        <Button type="submit" variant="accent" size="lg" className="w-full" loading={busy}>
          {mode === 'password' && (twoStep ? 'Verify & Login' : 'Login')}
          {mode === 'otp' && (otpSent ? 'Verify & Login' : 'Generate OTP')}
          {mode === 'forgot' && (otpSent ? 'Reset password' : 'Generate OTP')}
        </Button>

        {mode === 'forgot' && (
          <button type="button" className="w-full text-center text-sm text-muted hover:text-ink" onClick={() => switchMode('password')}>Back to login</button>
        )}
      </form>

      <p className="mt-5 border-t border-line pt-4 text-center text-sm text-muted">
        New here?{' '}
        <Link to="/become-an-agent" onClick={closeLogin} className="font-semibold text-brand hover:underline">Join free as a partner agency</Link>
      </p>
    </Modal>
  )
}
