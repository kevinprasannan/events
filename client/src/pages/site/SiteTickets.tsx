import { PhoneInput } from '../../components/PhoneInput'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Clapperboard, Download, MapPin, Music, ShieldCheck } from 'lucide-react'
import { dateTime, money } from '../../lib/format'
import { openGateway } from '../../components/Checkout'
import type { Checkout, TicketListing, TicketSale } from '../../lib/types'
import { Badge, Empty, ErrorNote, Input, Modal, Notice, Spinner, Textarea, cx } from '../../components/ui'
import { TICKET_STATUS, TicketInvoice } from '../../components/TicketInvoice'
import { PlaceInput } from '../../components/PlaceInput'
import { ReportTicketButton } from '../../components/TicketReport'
import { useT } from '../../lib/i18n'

type Req = <T>(method: string, url: string, body?: unknown) => Promise<T>
interface Site { brandName: string; primaryColor: string }
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
/** Opens the payment window (Razorpay / Paytm) or returns a simulated payment in test mode. */
const pay = (c: Checkout, site: Site) => openGateway(c, { name: site.brandName, color: site.primaryColor })

export function SiteTicketList({ slug, base, req, site }: { slug: string; base: string; req: Req; site: Site }) {
  const nav = useNavigate()
  const [city, setCity] = useState('')
  const { data, isLoading, error } = useQuery({ queryKey: ['site', slug, 'tickets', city], queryFn: () => req<TicketListing[]>('GET', `/tickets${city ? `?city=${encodeURIComponent(city)}` : ''}`) })
  const [buying, setBuying] = useState<TicketListing | null>(null)
  const [f, setF] = useState({ name: '', email: '', phone: '' })
  const [sim, setSim] = useState<{ ref: string; c: Checkout } | null>(null)
  const { t, tc } = useT()
  const verify = async (ref: string, c: Checkout, paymentId: string, signature: string) => {
    await req('POST', `/tickets/sales/${ref}/verify?email=${encodeURIComponent(f.email)}`, { paymentId: c.paymentId, orderId: c.orderId, gatewayPaymentId: paymentId, signature })
    nav(`${base}/tickets/${ref}?email=${encodeURIComponent(f.email)}`)
  }
  const buy = useMutation({
    mutationFn: async () => {
      const r = await req<{ reference: string; checkout: Checkout }>('POST', `/tickets/${buying!.id}/buy`, f)
      const res = await pay(r.checkout, site)
      if (res === 'simulated') { setSim({ ref: r.reference, c: r.checkout }); return }
      await verify(r.reference, r.checkout, res.paymentId, res.signature)
    },
  })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-bold">{t('Movie & event tickets')}</h1><p className="text-sm text-muted">{t("Tickets other people can't use, at or below the printed price.")}</p></div>
        <PlaceInput mode="city" className="w-48" placeholder={t('City')} value={city} onChange={setCity} />
      </div>
      <Notice><span className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0" /> {t("Never above the printed price. Your money is held until the show, and refunded if the ticket doesn't work.")}</span></Notice>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.length ? <Empty title={t('No tickets right now')} /> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((l) => (
            <div key={l.id} className="flex flex-col rounded-xl border border-line bg-white p-4">
              <span className="flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--ac)' }}>{l.kind === 'Movie' ? <Clapperboard className="size-3.5" /> : <Music className="size-3.5" />} {tc(l.kind)}</span>
              <h3 className="mt-1 font-semibold">{tc(l.title)}</h3>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted"><MapPin className="size-3.5" /> {l.venue}, {l.city}</p>
              <p className="text-xs font-semibold">{dateTime(l.showAt)}</p>
              <p className="text-xs text-muted">{l.quantity > 1 ? t('{n} tickets', { n: l.quantity }) : t('{n} ticket', { n: l.quantity })}{l.seatInfo ? ` · ${l.seatInfo}` : ''}</p>
              <div className="mt-auto flex items-end justify-between pt-3">
                <div><p className="text-[11px] text-muted line-through">{money(l.facePrice, l.currency)}</p><b className="text-lg" style={{ color: 'var(--pc)' }}>{money(l.buyerTotal, l.currency)}</b><br /><ReportTicketButton listingId={l.id} eventName={l.title} /></div>
                <button className={btn} style={{ background: 'var(--ac)' }} onClick={() => setBuying(l)}>{t('Buy')}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!buying} onClose={() => { setBuying(null); setSim(null) }} title={tc(buying?.title)} size="sm">
        {buying && (sim ? (
          <div className="space-y-3">
            <Notice tone="amber">{t('Test mode: no real money is taken.')}</Notice>
            <button className={cx(btn, 'w-full')} style={{ background: 'var(--ac)' }} onClick={() => void verify(sim.ref, sim.c, `pay_sim_${sim.c.paymentId}`, 'simulated-success')}>{t('Pay {amount} (test)', { amount: money(buying.buyerTotal, buying.currency) })}</button>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); buy.mutate() }}>
            <p className="text-sm">{buying.quantity === 1 ? t('{n} ticket', { n: buying.quantity }) : t('{n} tickets', { n: buying.quantity })} · {dateTime(buying.showAt)} · <b>{money(buying.buyerTotal, buying.currency)}</b></p>
            <Input label={t('Your name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
            <Input label={t('Email')} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required hint={t("We show your ticket here and you'll need it to find the booking")} />
            <PhoneInput label={t('Mobile')} value={f.phone} onChange={(v) => setF((s) => ({ ...s, phone: v }))} required />
            <ErrorNote error={buy.error} />
            <button className={cx(btn, 'w-full py-3')} style={{ background: 'var(--ac)' }} disabled={buy.isPending}>{buy.isPending ? t('Opening payment…') : t('Pay {amount}', { amount: money(buying.buyerTotal, buying.currency) })}</button>
          </form>
        ))}
      </Modal>
    </div>
  )
}

export function SiteTicketPurchase({ slug, req }: { slug: string; req: Req }) {
  const { reference } = useParams()
  const [params] = useSearchParams()
  const email = params.get('email') ?? ''
  const qc = useQueryClient()
  const key = ['site', slug, 'ticket-sale', reference, email]
  const { data: x, error, isLoading } = useQuery({ queryKey: key, queryFn: () => req<TicketSale>('GET', `/tickets/sales/${reference}?email=${encodeURIComponent(email)}`) })
  const [reason, setReason] = useState('')
  const [reporting, setReporting] = useState(false)
  const { t, tc } = useT()
  const refresh = () => void qc.invalidateQueries({ queryKey: key })
  const confirm = useMutation({ mutationFn: () => req('POST', `/tickets/sales/${reference}/confirm`, { email }), onSuccess: refresh })
  const dispute = useMutation({ mutationFn: () => req('POST', `/tickets/sales/${reference}/dispute`, { email, reason }), onSuccess: () => { setReporting(false); refresh() } })
  if (isLoading) return <Spinner />
  if (!x) return <div className="mx-auto max-w-md"><ErrorNote error={error} /></div>
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white p-5 print:hidden">
        <div>
          <p className="flex items-center gap-2 font-semibold">{x.status !== 'Refunded' && <CheckCircle2 className="size-5 text-emerald-600" />} {tc(x.title)}</p>
          <p className="text-xs text-muted">{x.venue}, {x.city} · {dateTime(x.showAt)}</p>
        </div>
        <Badge tone={TICKET_STATUS[x.status].tone}>{tc(TICKET_STATUS[x.status].label)}</Badge>
        <div className="flex w-full flex-wrap gap-2">
          {x.canDownload && <a className={btn} style={{ background: 'var(--ac)' }} href={`/api/sites/${slug}/tickets/sales/${x.reference}/file?email=${encodeURIComponent(email)}`} target="_blank" rel="noreferrer"><Download className="size-4" /> {t('Download ticket')}</a>}
          {x.status === 'Paid' && <>
            <button className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-2 text-sm font-semibold" onClick={() => confirm.mutate()}><CheckCircle2 className="size-4" /> {t('Ticket worked')}</button>
            <button className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-2 text-sm font-semibold" onClick={() => setReporting(true)}><AlertTriangle className="size-4" /> {t('Problem with ticket')}</button>
          </>}
          <button className="ml-auto text-sm font-semibold underline" onClick={() => window.print()}>{t('Print invoice')}</button>
        </div>
        <ErrorNote error={confirm.error} />
      </div>
      <TicketInvoice sale={x} />
      <Modal open={reporting} onClose={() => setReporting(false)} title={t('Problem with the ticket')} size="sm">
        <Textarea label={t('What happened?')} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        <ErrorNote error={dispute.error} />
        <button className={cx(btn, 'mt-3 w-full bg-red-600')} onClick={() => dispute.mutate()} disabled={dispute.isPending}>{t('Report problem')}</button>
      </Modal>
      <p className="text-center text-xs text-muted print:hidden"><Link to="..">{t('Back')}</Link></p>
    </div>
  )
}
