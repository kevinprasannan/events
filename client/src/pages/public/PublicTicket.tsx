import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, MapPin, Printer } from 'lucide-react'
import { api } from '../../lib/api'
import { ErrorNote, Spinner } from '../../components/ui'
import { TicketQr, childLabel, ticketLink, type EventGroup, type EventTicket } from '../../components/Event'
import { AdBanner } from '../../components/Ads'
import { useT } from '../../lib/i18n'

/** The e-ticket a QR code links to: event, show, seat and whether it is still valid. Printable. */
export default function PublicTicket() {
  const { code = '' } = useParams()
  if (/^g-/i.test(code)) return <GroupTicket code={code} />
  return <OneTicket code={code} />
}

function OneTicket({ code }: { code: string }) {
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
              {x.child && <p className="mt-1 inline-block rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 uppercase">{t(childLabel(x.childAge))}</p>}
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

/** The group QR (13 Dec 2026): one code for everyone on a booking; the gate admits who is there, the others later with the same code. */
function GroupTicket({ code }: { code: string }) {
  const { t, tc } = useT()
  const q = useQuery({ queryKey: ['public-ticket-group', code], queryFn: () => api.get<EventGroup>(`/public/ticket-groups/${encodeURIComponent(code)}`) })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><ErrorNote error={q.error} /></div>
  const g = q.data
  const left = g.total - g.used
  const tone = g.status === 'Cancelled' ? 'bg-red-600' : left === 0 ? 'bg-zinc-500' : 'bg-emerald-600'
  const banner = g.tickets[0]?.banner
  return (
    <div className="min-h-screen bg-paper px-4 py-8 print:bg-white print:p-0">
      <div className="m4t-pop-in mx-auto max-w-md overflow-hidden rounded-3xl bg-white shadow-float print:animate-none print:shadow-none" data-group-ticket-page>
        {banner && <img src={banner} alt="" className="h-36 w-full object-cover" />}
        <div className="p-6">
          <p className="text-xs font-bold tracking-wider text-accent-ink uppercase">{t('Group ticket · {n} people', { n: g.total })}</p>
          <h1 className="text-xl font-bold">{tc(g.event)}</h1>
          <p className="mt-2 flex items-center gap-1.5 text-sm"><CalendarDays className="size-4 text-brand" /> {new Date(g.show).toLocaleString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}{g.gatesOpen ? ` · ${t('gates {time}', { time: g.gatesOpen })}` : ''}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted"><MapPin className="size-4 text-brand" /> {[g.venue, g.city].filter(Boolean).join(', ')}</p>
          <div className="my-5 border-t-2 border-dashed border-line" />
          <div className="flex justify-center"><TicketQr value={ticketLink(g.code)} size={190} /></div>
          <p className="mt-2 text-center font-mono text-xs text-muted">{g.code} · {g.reference}</p>
          <ul className="mt-4 divide-y divide-line rounded-xl border border-line text-sm">
            {g.tickets.map((x) => (
              <li key={x.code} className="flex items-center justify-between gap-2 px-3 py-2">
                <span><b>{x.seatLabel}</b>{x.holder ? <span className="text-muted"> · {x.holder}</span> : null}{x.child && <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 text-[11px] font-bold text-sky-800 uppercase">{t(childLabel(x.childAge))}</span>}</span>
                <span className={x.status === 'Used' ? 'text-xs text-muted' : 'text-xs font-semibold text-emerald-700'}>{x.status === 'Used' ? t('In') : x.status === 'Valid' ? t('Not in yet') : t('Cancelled')}</span>
              </li>
            ))}
          </ul>
          <p className={`mt-5 rounded-xl py-2 text-center text-sm font-bold text-white ${tone}`}>
            {g.status === 'Cancelled' ? t('CANCELLED: not valid') : left === 0 ? t('EVERYONE IS IN') : g.used ? t('{n} STILL TO COME: show this QR at the gate', { n: left }) : t('VALID: show this QR at the gate')}
          </p>
          <p className="mt-2 text-center text-xs text-muted">{t('Arriving separately? Show this same QR: the gate admits only who is there.')}</p>
          <AdBanner placement="Ticket" ticket={g.tickets[0]?.code} className="mt-4" />
          <button type="button" onClick={() => window.print()} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-line py-2 text-sm font-semibold print:hidden"><Printer className="size-4" /> {t('Print ticket')}</button>
        </div>
      </div>
    </div>
  )
}
