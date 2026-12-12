// The customer's gift card / voucher (2 Dec 2026): opened from the email or WhatsApp the agency sends. No login (the code is the key):
// the designed card, what is left, valid until, the issuer, the message and the terms. Printable.
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { ErrorNote, Spinner } from '../../components/ui'
import { GiftCardVisual, KIND_LABEL, amountOf, type GiftKind } from '../../components/GiftCards'
import { useT } from '../../lib/i18n'

interface PublicCard {
  code: string; title: string; kind: GiftKind; unit: string; value: number; balance: number; currency: string; state: string; expiresAt?: string | null; issuer: string
  issuerLogo?: string | null; holderName?: string | null; message?: string | null; terms?: string | null; color: string; image?: string | null; description?: string | null; giverName?: string | null
}

export default function GiftCardPage() {
  const { code = '' } = useParams()
  const { t, tc } = useT()
  const q = useQuery({ queryKey: ['gift-public', code], queryFn: () => api.get<PublicCard>(`/public/gift/${encodeURIComponent(code)}`), retry: false })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><ErrorNote error={q.error} /></div>
  const c = q.data
  const usable = c.state === 'Active' || c.state === 'Part used'
  return (
    <div className="min-h-screen bg-paper px-4 py-8 print:bg-white print:p-0" data-gift-page>
      <div className="m4t-pop-in mx-auto max-w-lg space-y-5 print:animate-none">
        <div className="flex items-center gap-3">
          {c.issuerLogo && <img src={c.issuerLogo} alt="" className="h-10 max-w-32 object-contain" />}
          <p className="text-sm font-semibold text-muted">{tc(c.issuer)}</p>
        </div>
        <GiftCardVisual title={tc(c.title)} kind={c.kind} color={c.color} issuer={c.issuer} value={c.value} balance={c.balance} unit={c.unit} currency={c.currency} code={c.code} expiresAt={c.expiresAt} holder={c.holderName} image={c.image} from={c.giverName} />
        {(c.message || c.giverName) && (
          <div className="rounded-xl bg-white p-4 text-center shadow-card" data-gift-from>
            {c.giverName && <p className="text-sm font-semibold text-muted">{t('A gift from {name}', { name: c.giverName })}</p>}
            {c.message && <p className="mt-1 text-lg italic">"{c.message}"</p>}
          </div>
        )}
        <div className="rounded-2xl bg-white p-5 shadow-card">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="label">{t('Left on the card')}</dt><dd className="text-lg font-bold">{amountOf(c, c.balance)}</dd></div>
            <div><dt className="label">{t('Status')}</dt><dd className={usable ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>{c.state}</dd></div>
            <div><dt className="label">{t('Type')}</dt><dd>{tc(KIND_LABEL[c.kind] ?? 'Gift card')}</dd></div>
            <div><dt className="label">{t('Valid until')}</dt><dd>{c.expiresAt ? date(c.expiresAt) : t('No end date')}</dd></div>
          </dl>
          {c.description && <p className="mt-3 text-sm">{tc(c.description)}</p>}
          <p className="mt-3 text-sm text-muted">{t('Show this code to {issuer} to use it. Keep it safe: anyone with the code can use it.', { issuer: c.issuer })}</p>
          {c.terms && <p className="mt-3 whitespace-pre-line text-xs text-muted">{tc(c.terms)}</p>}
        </div>
        <button type="button" onClick={() => window.print()} className="mx-auto flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold print:hidden"><Printer className="size-4" /> {t('Print or save as PDF')}</button>
      </div>
    </div>
  )
}
