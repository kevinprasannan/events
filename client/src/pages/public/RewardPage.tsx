// A booking reward for the traveller (2 Dec 2026): opened from the email / WhatsApp link. No login (the link is the key): the brand voucher code
// (+ PIN), value, valid until, how to use it and the terms, from the agency. A reward that is one of the agency's own coupons links to its card page.
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Copy, Gift, Printer } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { ErrorNote, Spinner } from '../../components/ui'
import { useT } from '../../lib/i18n'

interface Reward {
  what: string; brand?: string | null; value?: number | null; currency?: string | null; code?: string | null; pin?: string | null; validUntil?: string | null; terms?: string | null
  howToUse?: string | null; from: string; toName?: string | null; status: string; couponLink?: string | null; bookingFor?: string | null
}

export default function RewardPage() {
  const { token = '' } = useParams()
  const { t, tc } = useT()
  const q = useQuery({ queryKey: ['reward-public', token], queryFn: () => api.get<Reward>(`/public/reward/${encodeURIComponent(token)}`), retry: false })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><ErrorNote error={q.error} /></div>
  const r = q.data
  return (
    <div className="min-h-screen bg-paper px-4 py-8 print:bg-white print:p-0" data-reward-page>
      <div className="m4t-pop-in mx-auto max-w-lg space-y-5 print:animate-none">
        <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-brand to-brand-dark p-6 text-white shadow-float">
          <p className="flex items-center gap-2 text-sm font-semibold opacity-90"><Gift className="size-4" /> {t('A gift from {name}', { name: r.from })}</p>
          {r.toName && <p className="mt-1 text-sm opacity-90">{t('For {name}', { name: r.toName })}</p>}
          <p className="mt-4 text-2xl font-bold">{tc(r.brand ?? r.what)}</p>
          {r.value != null && r.currency && <p className="mt-1 text-4xl font-black">{money(r.value, r.currency)}</p>}
          {r.bookingFor && <p className="mt-3 text-xs opacity-80">{t('With your booking: {name}', { name: tc(r.bookingFor) })}</p>}
        </div>
        {r.status !== 'Given' ? (
          <p className="rounded-2xl bg-white p-5 text-center shadow-card">{t('Your voucher is on its way. Please check this page again soon.')}</p>
        ) : r.couponLink ? (
          <div className="rounded-2xl bg-white p-5 text-center shadow-card">
            <p className="text-sm">{tc(r.what)}</p>
            <Link to={r.couponLink} className="mt-3 inline-block rounded-lg bg-brand px-4 py-2 font-semibold text-on-brand">{t('Open your coupon')}</Link>
          </div>
        ) : (
          <div className="space-y-4 rounded-2xl bg-white p-5 shadow-card">
            <div>
              <p className="label">{t('Your code')}</p>
              <div className="mt-1 flex items-center gap-2">
                <p className="flex-1 break-all rounded-lg bg-paper px-3 py-2 font-mono text-lg font-bold tracking-wider" data-reward-code>{r.code}</p>
                <button type="button" className="rounded-lg border border-line p-2 print:hidden" aria-label={t('Copy')} onClick={() => void navigator.clipboard?.writeText(r.code ?? '')}><Copy className="size-4" /></button>
              </div>
              {r.pin && <p className="mt-2 font-mono text-sm">PIN: <b>{r.pin}</b></p>}
              {r.validUntil && <p className="mt-1 text-sm text-muted">{t('Valid until')} {date(r.validUntil)}</p>}
            </div>
            {r.howToUse && <div><p className="label">{t('How to use it')}</p><p className="mt-1 whitespace-pre-line text-sm">{tc(r.howToUse)}</p></div>}
            {r.terms && <p className="whitespace-pre-line text-xs text-muted">{tc(r.terms)}</p>}
            <p className="text-xs text-muted">{t('Keep the code safe: anyone with it can use it. Questions about the voucher go to {brand}; about your trip, to {from}.', { brand: r.brand ?? '', from: r.from })}</p>
          </div>
        )}
        <button type="button" onClick={() => window.print()} className="mx-auto flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold print:hidden"><Printer className="size-4" /> {t('Print or save as PDF')}</button>
      </div>
    </div>
  )
}
