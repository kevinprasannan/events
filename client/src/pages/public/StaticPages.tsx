import { PhoneInput } from '../../components/PhoneInput'
import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import { Link } from 'react-router-dom'
import { Compass, Home, Search } from 'lucide-react'
import { Button, ErrorNote, Input, Notice, Textarea } from '../../components/ui'
import { useT } from '../../lib/i18n'

/** The contact form (used by the CMS "Contact" block). */
export function ContactForm({ button }: { button?: string }) {
  const { t, tc } = useT()
  const [f, setF] = useState({ name: '', email: '', phone: '', message: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [done, setDone] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const res = await api.post<{ message: string }>('/contact', f)
      setDone(res.message)
      setF({ name: '', email: '', phone: '', message: '' })
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="card space-y-4 p-6">
      {done && <Notice tone="green">{tc(done)}</Notice>}
      <Input label={t('Name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t('Email')} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <PhoneInput label={t('Phone')} value={f.phone} onChange={(v) => setF((s) => ({ ...s, phone: v }))} />
      </div>
      <Textarea label={t('Message')} rows={5} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required />
      <ErrorNote error={error} />
      <Button type="submit" loading={busy}>{button ?? t('Send message')}</Button>
    </form>
  )
}

export function NotFound() {
  const { t } = useT()
  return (
    <div className="relative mx-auto flex max-w-3xl flex-col items-center px-4 py-20 text-center">
      <div className="relative">
        <span className="m4t-ping absolute inset-0 rounded-full bg-brand/20" />
        <span className="m4t-float relative grid size-24 place-items-center rounded-full bg-gradient-to-br from-brand to-brand-dark text-on-brand shadow-lift"><Compass className="m4t-spin-slow size-11" /></span>
      </div>
      <p className="m4t-in mt-8 text-7xl font-black tracking-tight text-brand/15" style={{ '--d': '100ms' } as React.CSSProperties}>404</p>
      <h1 className="m4t-in -mt-4 text-3xl font-extrabold" style={{ '--d': '200ms' } as React.CSSProperties}>{t('Page not found')}</h1>
      <p className="m4t-in mt-3 text-muted" style={{ '--d': '300ms' } as React.CSSProperties}>{t("The page you are looking for doesn't exist. Looks like this route has no flights today.")}</p>
      <div className="m4t-in mt-8 flex flex-wrap justify-center gap-3" style={{ '--d': '400ms' } as React.CSSProperties}>
        <Link to="/" className="inline-flex items-center gap-2 rounded-xl bg-accent-dark px-5 py-2.5 font-semibold text-white shadow-cta transition hover:-translate-y-0.5"><Home className="size-4" /> {t('Go back home')}</Link>
        <Link to="/search" className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-2.5 font-semibold text-brand transition hover:-translate-y-0.5 hover:border-brand"><Search className="size-4" /> {t('Search the network')}</Link>
      </div>
    </div>
  )
}
