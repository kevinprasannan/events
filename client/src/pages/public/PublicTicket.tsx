import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, MapPin, Printer } from 'lucide-react'
import { api } from '../../lib/api'
import { ErrorNote, Spinner } from '../../components/ui'
import { TicketQr, ticketLink, type EventTicket } from '../../components/Event'
import { AdBanner } from '../../components/Ads'
import { useT } from '../../lib/i18n'

/** The e-ticket a QR code links to: event, show, seat and whether it is still valid. Printable. */
export default function PublicTicket() {
  const { code = '' } = useParams()
  const { t, tc } = useT()
  const tq = useQuery({ queryKey: ['public-ticket', code], queryFn: () => api.get<EventTicket>(`/public/tickets/${encodeURIComponent(code)}`) })
  if (tq.isLoading) return <Spinner />
  if (!tq.data) return <div className="mx-auto max-w-md p-6"><ErrorNote error={tq.error} /></div>
  const x = tq.data
  const tone = x.status === 'Valid' ? 'bg-emerald-600' : x.status === 'Used' ? 'bg-zinc-500' : 'bg-red-600'
  return (
    <div className="min-h-screen bg-paper px-4 py-8 print:bg-white print:p-0">
      <div className="m4t-pop-in mx-auto max-w-md overflow-hidden rounded-3xl bg-white shadow-float print:animate-none print:shadow-none">
        {x.banner && <img src={x.banner} alt="" className="h-36 w-full object-cover" />}
        <div className="p-6">
          <p className="text-xs font-bold tracking-wider text-accent-ink uppercase">{t('E-ticket')} {x.number}</p>
          <h1 className="text-xl font-bold">{tc(x.event)}</h1>
          <p className="mt-2 flex items-center gap-1.5 text-sm"><CalendarDays className="size-4 text-brand" /> {new Date(x.show).toLocaleString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}{x.gatesOpen ? ` · ${t('gates {time}', { time: x.gatesOpen })}` : ''}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted"><MapPin className="size-4 text-brand" /> {[x.venue, x.address, x.city].filter(Boolean).join(', ')}</p>
          <div className="my-5 border-t-2 border-dashed border-line" />
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-muted">{t('Seat')}</p>
              <p className="text-2xl font-bold text-brand">{x.seatLabel}</p>
              {x.holder && <p className="mt-2 text-sm"><span className="text-xs text-muted">{t('Name')}</span><br />{x.holder}</p>}
              <p className="mt-2 font-mono text-xs text-muted">{x.code} · {x.reference}</p>
            </div>
            <TicketQr value={ticketLink(x.code)} size={150} />
          </div>
          <p className={`mt-5 rounded-xl py-2 text-center text-sm font-bold text-white ${tone}`}>{x.status === 'Valid' ? t('VALID: show this QR at the gate') : x.status === 'Used' ? t('ALREADY USED') : t('CANCELLED: not valid')}</p>
          <AdBanner placement="Ticket" ticket={x.code} className="mt-4" />
          <button type="button" onClick={() => window.print()} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-line py-2 text-sm font-semibold print:hidden"><Printer className="size-4" /> {t('Print ticket')}</button>
        </div>
      </div>
    </div>
  )
}
