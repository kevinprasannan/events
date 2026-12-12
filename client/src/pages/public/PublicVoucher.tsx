// The traveller's voucher (27 Nov 2026): opened from the WhatsApp "ticket / voucher copy" or "travel reminder" the agency's customer gets.
// No login (the link is the key), no prices: what was booked, when, for whom, the PNR / ticket details and the agency to contact. Printable.
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, CheckCircle2, Clock, MapPin, Phone, Mail, Printer, Ticket, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { ErrorNote, Spinner } from '../../components/ui'
import { useT } from '../../lib/i18n'

type Voucher = {
  reference: string; status: string; title: string; category: string; from: string | null; to: string | null; travelDate: string | null; nights: number; quantity: number; unit: string
  timeSlot: string | null; leadName: string | null; travellers: string[]; pnr: string | null; ticketDetails: string | null; details: string | null; inclusions: string | null; journey: string | null
  eventTickets: string[]; agency: string; agencyPhone: string | null; agencyEmail: string | null; agencyCity: string | null; confirmedAt: string | null; image: string | null
}

const day = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
const PER_NIGHT = ['Hotel', 'Car']

export default function PublicVoucher() {
  const { token = '' } = useParams()
  const { t, tc } = useT()
  const q = useQuery({ queryKey: ['voucher', token], queryFn: () => api.get<Voucher>(`/public/voucher/${encodeURIComponent(token)}`), retry: false })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><ErrorNote error={q.error} /></div>
  const v = q.data
  const ok = v.status === 'Confirmed'
  const tel = v.agencyPhone?.replace(/[^\d+]/g, '')
  return (
    <div className="min-h-screen bg-paper px-4 py-8 print:bg-white print:p-0" data-voucher>
      <div className="m4t-pop-in mx-auto max-w-lg overflow-hidden rounded-3xl bg-white shadow-float print:animate-none print:shadow-none">
        <div className="bg-brand px-6 py-5 text-white">
          <p className="text-xs font-semibold tracking-wider uppercase opacity-80">{t('Travel voucher')} · {v.reference}</p>
          <h1 className="mt-1 text-xl font-bold leading-snug">{tc(v.title)}</h1>
          {(v.from || v.to) && <p className="mt-1 flex items-center gap-1.5 text-sm opacity-90"><MapPin className="size-4" /> {[v.from, v.to].filter(Boolean).join(' → ')}</p>}
        </div>
        {v.image && <img src={v.image} alt="" className="h-36 w-full object-cover print:hidden" />}
        <div className="space-y-4 p-6">
          <p className={`flex items-center justify-center gap-2 rounded-xl py-2 text-sm font-bold text-white ${ok ? 'bg-emerald-600' : v.status === 'Cancelled' || v.status === 'Not confirmed' ? 'bg-red-600' : 'bg-amber-600'}`} data-voucher-status>
            {ok ? <CheckCircle2 className="size-4" /> : <Clock className="size-4" />} {tc(v.status).toUpperCase()}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {v.travelDate && <Fact icon={<CalendarDays className="size-4" />} label={v.category === 'Hotel' ? t('Check-in') : t('Travel date')} value={day(v.travelDate) + (v.timeSlot ? `, ${v.timeSlot}` : '')} />}
            <Fact icon={<Users className="size-4" />} label={t('Booked')} value={`${v.quantity} ${tc(v.quantity === 1 ? v.unit : `${v.unit}s`)}${PER_NIGHT.includes(v.category) && v.nights > 1 ? ` · ${v.category === 'Car' ? t('{n} days', { n: v.nights }) : t('{n} nights', { n: v.nights })}` : ''}`} />
            {v.pnr && <Fact icon={<Ticket className="size-4" />} label={t('PNR / confirmation no.')} value={v.pnr} mono />}
            {v.leadName && <Fact icon={<Users className="size-4" />} label={t('Lead traveller')} value={v.leadName} />}
          </div>
          {v.travellers.length > 0 && (
            <div><p className="text-xs font-semibold text-muted uppercase">{t('Travellers')}</p>
              <ol className="mt-1 list-decimal pl-5 text-sm">{v.travellers.map((x, i) => <li key={i}>{x}</li>)}</ol></div>
          )}
          {v.journey && <Block label={t('Flights')} text={v.journey} />}
          {v.ticketDetails && <Block label={t('Ticket details')} text={v.ticketDetails} />}
          {v.details && <Block label={t('Booking details')} text={v.details} />}
          {v.inclusions && <Block label={t('Included')} text={tc(v.inclusions)} />}
          {v.eventTickets.length > 0 && (
            <div><p className="text-xs font-semibold text-muted uppercase">{t('E-tickets')}</p>
              <div className="mt-1 flex flex-wrap gap-2">{v.eventTickets.map((c) => <a key={c} href={`/ticket/${c}`} className="rounded-lg border border-line px-2 py-1 font-mono text-xs text-brand">{c}</a>)}</div></div>
          )}
          <div className="rounded-2xl bg-paper p-4" data-voucher-agency>
            <p className="text-xs font-semibold text-muted uppercase">{t('Your travel agency')}</p>
            <p className="mt-0.5 font-bold">{v.agency}{v.agencyCity ? <span className="font-normal text-muted"> · {v.agencyCity}</span> : null}</p>
            <div className="mt-2 flex flex-wrap gap-2 text-sm print:hidden">
              {tel && <a href={`tel:${tel}`} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 font-semibold shadow-card"><Phone className="size-4 text-brand" /> {t('Call')}</a>}
              {tel && <a href={`https://wa.me/${tel.replace('+', '')}`} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 font-semibold shadow-card">WhatsApp</a>}
              {v.agencyEmail && <a href={`mailto:${v.agencyEmail}`} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 font-semibold shadow-card"><Mail className="size-4 text-brand" /> {t('Email')}</a>}
            </div>
            <p className="mt-2 hidden text-sm print:block">{[v.agencyPhone, v.agencyEmail].filter(Boolean).join(' · ')}</p>
            <p className="mt-2 text-xs text-muted">{t('For any change, cancellation or question, contact your agency.')}</p>
          </div>
          <button type="button" onClick={() => window.print()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-line py-2 text-sm font-semibold print:hidden"><Printer className="size-4" /> {t('Print / save as PDF')}</button>
          <p className="text-center text-[11px] text-muted">{t('Powered by Marketplace4Travel')}</p>
        </div>
      </div>
    </div>
  )
}

function Fact({ icon, label, value, mono }: { icon: React.ReactNode; label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-xl border border-line p-3">
      <p className="flex items-center gap-1.5 text-xs text-muted"><span className="text-brand">{icon}</span>{label}</p>
      <p className={`mt-0.5 text-sm font-semibold ${mono ? 'font-mono' : ''}`}>{value}</p>
    </div>
  )
}

function Block({ label, text }: { label: string; text: string }) {
  return <div><p className="text-xs font-semibold text-muted uppercase">{label}</p><p className="mt-1 text-sm whitespace-pre-line">{text}</p></div>
}
