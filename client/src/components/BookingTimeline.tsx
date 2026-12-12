// Booking timeline (owner, 2 Dec 2026: "all offline booking can we show some timeline?"): every step of a booking between agencies with its time
// and who did it (server: Infrastructure/BookingTimeline.cs, GET /api/bookings/{id}/timeline), what it waits for now with the SLA time, and how
// fast the seller answered / issued the ticket. Read only.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock, History } from 'lucide-react'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import { cx } from './ui'

interface TimelineEvent { at: string; kind: string; title: string; detail?: string | null; who: string; side: 'me' | 'other' | 'system' | 'mp4'; tone: 'done' | 'info' | 'warn' | 'bad' }
interface TimelineNext { title: string; detail?: string | null; who: string; side: string; dueBy?: string | null; late: boolean }
interface Timeline { mode: string; events: TimelineEvent[]; next: TimelineNext[]; answeredMinutes?: number | null; ticketMinutes?: number | null }

/** "2h 15m", "3 days 4h", "12 min" */
export function span(min: number) {
  const m = Math.round(Math.abs(min))
  if (m < 1) return 'under 1 min'
  if (m < 60) return `${m} min`
  if (m < 48 * 60) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return `${d} days${h ? ` ${h}h` : ''}`
}
const ms = (s: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`).getTime()

const DOT: Record<TimelineEvent['tone'], string> = { done: 'bg-emerald-500', info: 'bg-sky-500', warn: 'bg-amber-500', bad: 'bg-red-500' }
const WHO: Record<string, string> = { me: 'text-brand', other: 'text-ink', system: 'text-muted', mp4: 'text-muted' }

export function BookingTimeline({ bookingId, stamp }: { bookingId: number; stamp?: string }) {
  const q = useQuery({ queryKey: ['booking-timeline', bookingId, stamp], queryFn: () => api.get<Timeline>(`/bookings/${bookingId}/timeline`), refetchInterval: 60_000 })
  const [all, setAll] = useState(false)
  const t = q.data
  if (!t || t.events.length === 0) return null
  const start = ms(t.events[0].at)
  const now = Date.now()
  const LIMIT = 6
  const shown = all || t.events.length <= LIMIT ? t.events : [t.events[0], ...t.events.slice(-(LIMIT - 1))]
  const hidden = t.events.length - shown.length
  return (
    <section className="rounded-xl border border-line p-4" data-booking-timeline>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="label flex items-center gap-1.5"><History className="size-4" /> Timeline</h4>
        <span className="rounded-full bg-paper px-2 py-0.5 text-xs font-semibold text-muted">{t.mode}</span>
        {t.answeredMinutes != null && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800" data-tl-answered>Seller answered in {span(t.answeredMinutes)}</span>}
        {t.ticketMinutes != null && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">Ticket {span(t.ticketMinutes)} after confirming</span>}
      </div>

      {t.next.length > 0 && (
        <div className="mt-3 space-y-2" data-tl-next>
          {t.next.map((n, i) => {
            const due = n.dueBy ? ms(n.dueBy) : null
            return (
              <div key={i} className={cx('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', n.late ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50')}>
                <Clock className={cx('mt-0.5 size-4 shrink-0', n.late ? 'text-red-600' : 'text-amber-600')} />
                <div className="min-w-0">
                  <p className="font-semibold">{n.title} <span className="font-normal text-muted">· {n.who === 'All set' ? 'all set' : n.who.startsWith('You') ? 'your turn' : `${n.who}'s turn`}</span></p>
                  {n.detail && <p className="text-xs text-muted">{n.detail}</p>}
                  {due != null && <p className={cx('text-xs font-semibold', n.late ? 'text-red-700' : 'text-amber-800')}>
                    {n.late ? `Late by ${span((now - due) / 60000)}` : `Due in ${span((due - now) / 60000)}`} · by {dateTime(n.dueBy)}
                  </p>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <ol className="relative mt-4 space-y-3 border-s-2 border-line ps-5" data-tl-steps>
        {shown.map((e, i) => (
          <li key={`${e.kind}-${e.at}-${i}`} className="relative">
            <span className={cx('absolute -start-[1.72rem] top-1.5 size-3 rounded-full ring-4 ring-white', DOT[e.tone])} aria-hidden />
            {hidden > 0 && i === 1 && !all && (
              <button type="button" className="mb-3 text-xs font-semibold text-brand underline" onClick={() => setAll(true)}>Show {hidden} earlier steps</button>
            )}
            <p className="text-sm font-semibold leading-5">{e.title}</p>
            {e.detail && <p className="text-xs text-muted break-words">{e.detail}</p>}
            <p className="text-xs text-muted">
              <span className={cx('font-semibold', WHO[e.side])}>{e.who}</span> · {dateTime(e.at)}
              {i > 0 && ms(e.at) - start >= 60000 && <span> · +{span((ms(e.at) - start) / 60000)} from the {t.mode === 'Instant' ? 'booking' : 'request'}</span>}
            </p>
          </li>
        ))}
      </ol>
    </section>
  )
}
