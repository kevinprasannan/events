import { useState } from 'react'
import { useParams } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, ErrorNote, Spinner, cx } from '../../components/ui'
import { useT } from '../../lib/i18n'
import { brandName } from '../../lib/brand'

interface Page { agency: string; logo?: string | null; title: string; travelDate?: string | null; customer: string; done: boolean; stars?: number | null }

/** The private review page a traveller opens from the email / WhatsApp after travel (no login). */
export default function TravellerReview() {
  const { token = '' } = useParams()
  const q = useQuery({ queryKey: ['review', token], queryFn: () => api.get<Page>(`/public/review/${encodeURIComponent(token)}`), retry: false })
  const [n, setN] = useState(0)
  const [hover, setHover] = useState(0)
  const [note, setNote] = useState('')
  const { t, tc } = useT()
  const send = useMutation({ mutationFn: () => api.post(`/public/review/${encodeURIComponent(token)}`, { stars: n, comment: note || null }) })

  return (
    <div className="relative isolate min-h-screen overflow-hidden bg-paper px-4 py-10">
      <div className="absolute inset-x-0 top-0 -z-10 h-64 bg-[linear-gradient(135deg,var(--color-brand-dark),var(--color-brand)_60%,#215378)]" />
      <div className="m4t-blob absolute -top-20 -right-10 -z-10 size-72 rounded-full bg-[#3aa0e0]/30 blur-3xl" />
      <div className="m4t-pop-in mx-auto max-w-md rounded-3xl border border-line bg-white p-6 shadow-float">
        {q.isLoading ? <Spinner /> : !q.data ? <ErrorNote error={q.error} /> : (
          <>
            <div className="mb-4 flex items-center gap-3">
              {q.data.logo && <img src={q.data.logo} alt="" className="size-10 rounded object-contain" />}
              <p className="font-semibold text-ink">{q.data.agency}</p>
            </div>
            {q.data.done || send.isSuccess ? (
              <div className="py-6 text-center">
                <CheckCircle2 className="m4t-pop-in mx-auto mb-2 size-12 text-emerald-600" />
                <p className="text-lg font-semibold text-ink">{q.data.customer ? t('Thank you, {name}!', { name: q.data.customer }) : t('Thank you!')}</p>
                <p className="mt-1 text-sm text-muted">{t('Your review helps {agency} and other travellers.', { agency: q.data.agency })}</p>
              </div>
            ) : (
              <>
                <h1 className="text-xl font-bold text-ink">{q.data.customer ? t('How was your trip, {name}?', { name: q.data.customer }) : t('How was your trip?')}</h1>
                <p className="mt-1 text-sm text-muted">{tc(q.data.title)}{q.data.travelDate ? ` · ${date(q.data.travelDate)}` : ''}</p>
                <div className="my-5 flex justify-center" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label={t('Your rating')}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <button key={i} type="button" role="radio" aria-checked={n === i} aria-label={i > 1 ? t('{n} stars', { n: i }) : t('{n} star', { n: i })} onMouseEnter={() => setHover(i)} onClick={() => setN(i)}
                      className={cx('px-1 text-4xl leading-none transition duration-200 hover:scale-125', (hover || n) >= i ? 'text-amber-500 drop-shadow-[0_4px_8px_rgb(245_158_11/0.5)]' : 'text-line')}>★</button>
                  ))}
                </div>
                <textarea className="input min-h-24" placeholder={n && n <= 3 ? t('What could have been better? (optional)') : t('Tell us about it (optional)')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
                <Button className="mt-3 w-full" disabled={!n} loading={send.isPending} onClick={() => send.mutate()}>{t('Send my review')}</Button>
                <ErrorNote error={send.error} />
              </>
            )}
          </>
        )}
      </div>
      <p className="mt-4 text-center text-[11px] text-muted">{t('Powered by {brand}', { brand: brandName() })}</p>
    </div>
  )
}
